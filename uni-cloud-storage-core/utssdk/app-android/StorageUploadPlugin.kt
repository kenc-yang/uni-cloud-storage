package uts.sdk.modules.uniCloudStorageCore

import android.content.Context
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

data class NativeUploadRequest(
    val requestId: String,
    val partNumber: Int?,
    val offset: Long,
    val length: Long,
    val method: String,
    val url: String,
    val headers: Map<String, String>,
    val bodyMode: String,
    val formFields: Map<String, String>,
    val fileFieldName: String?,
    val expiresAt: Long
)

data class NativeTransferBatchInput(
    val taskId: String,
    val source: String,
    val networkPolicy: String,
    val requests: List<NativeUploadRequest>,
    val maxConcurrency: Int,
    val expectedSize: Long,
    val expectedLastModified: Long,
    val expectedSampleFingerprint: String
)

data class NativeTransferResult(
    val requestId: String,
    val partNumber: Int?,
    val success: Boolean,
    val safeErrorCode: String?
)

data class NativeBridgeEvent(
    val taskId: String,
    val requestId: String?,
    val partNumber: Int?,
    val uploadedBytes: Long,
    val totalBytes: Long,
    val speedBps: Long,
    val status: String,
    val safeErrorCode: String?
)

class StorageUploadPlugin(context: Context) {
    private val applicationContext = context.applicationContext
    private val executor: ExecutorService = Executors.newSingleThreadExecutor()
    // 长传输与文件 IO 独立线程池:整批上传(可达数小时,wifi-only 还会等网)期间,
    // 任务库操作与暂停/取消的状态落库不得在单线程 executor 后面排队。
    private val transferExecutor: ExecutorService = Executors.newCachedThreadPool()
    private val source = LocalFileSource(applicationContext)
    private val database = UploadTaskDatabase(applicationContext)
    private val events = ConcurrentHashMap<String, ConcurrentLinkedQueue<NativeBridgeEvent>>()
    private val transferCompletions = ConcurrentHashMap<String, String>()
    private val uploader = HttpPartUploader(source)
    private val network = NetworkPolicyMonitor(applicationContext)
    private val coordinator = UploadCoordinator(
        uploader,
        network,
        database,
        this::publishEvent
    )

    fun inspectSource(sourceUri: String): CompletableFuture<NativeSourceInfo> {
        return backgroundTransfer { source.inspect(sourceUri) }
    }

    fun transferBatch(
        input: NativeTransferBatchInput
    ): CompletableFuture<Array<NativeTransferResult>> {
        return backgroundTransfer<Array<NativeTransferResult>> {
            val inspected = if (input.expectedSampleFingerprint.isNotEmpty()) {
                source.verify(
                    input.source,
                    input.expectedSize,
                    input.expectedLastModified,
                    input.expectedSampleFingerprint
                )
            } else {
                source.inspect(input.source)
            }
            persistActiveTask(input, inspected)
            coordinator.transferBatch(input)
        }
    }

    // CompletableFuture 的完成回调无法可靠跨过 Kotlin -> UTS 边界。原生层只在
    // Kotlin 内消费 Future，把脱敏 JSON 放入一次性邮箱，UTS 与事件泵一起轮询取走。
    fun startTransferBatchJson(input: NativeTransferBatchInput) {
        transferCompletions.remove(input.taskId)
        transferBatch(input).whenComplete { results, error ->
            transferCompletions[input.taskId] = if (error != null) {
                transferFailureToJson(error)
            } else {
                transferSuccessToJson(results)
            }
        }
    }

    fun takeTransferBatchJson(taskId: String): String? {
        return transferCompletions.remove(taskId)
    }

    private fun transferSuccessToJson(results: Array<NativeTransferResult>): String {
        return "{\"success\":true,\"results\":" + transferResultsToJson(results) +
            ",\"safeErrorCode\":null}"
    }

    private fun transferFailureToJson(error: Throwable): String {
        return "{\"success\":false,\"results\":[],\"safeErrorCode\":" +
            jsonString(safeTransferErrorCode(error)) + "}"
    }

    private fun safeTransferErrorCode(error: Throwable): String {
        var current: Throwable? = error
        var depth = 0
        while (current != null && depth < 8) {
            if (current is NativeStorageException) return current.safeErrorCode
            current = current.cause
            depth += 1
        }
        return SAFE_STORAGE_UNAVAILABLE
    }

    private fun transferResultsToJson(results: Array<NativeTransferResult>): String {
        val builder = StringBuilder("[")
        results.forEachIndexed { index, result ->
            if (index > 0) builder.append(',')
            builder.append("{\"requestId\":").append(jsonString(result.requestId))
            builder.append(",\"partNumber\":").append(result.partNumber?.toString() ?: "null")
            builder.append(",\"success\":").append(if (result.success) "true" else "false")
            builder.append(",\"safeErrorCode\":")
                .append(result.safeErrorCode?.let { code -> jsonString(code) } ?: "null")
            builder.append('}')
        }
        builder.append(']')
        return builder.toString()
    }

    private fun jsonString(value: String): String {
        val escaped = value
            .replace("\\", "\\\\")
            .replace("\"", "\\\"")
            .replace("\n", "\\n")
            .replace("\r", "\\r")
            .replace("\t", "\\t")
        return "\"" + escaped + "\""
    }

    private fun persistActiveTask(
        input: NativeTransferBatchInput,
        inspected: NativeSourceInfo
    ) {
        val existing = database.listTasks().firstOrNull { record ->
            record.taskId == input.taskId
        }
        if (existing != null &&
            existing.sampleFingerprint.isNotEmpty() &&
            (existing.size != inspected.size ||
                existing.lastModified != inspected.lastModified ||
                existing.sampleFingerprint != inspected.sampleFingerprint)) {
            throw NativeStorageException(
                SAFE_LOCAL_FILE_CHANGED,
                "The selected local file changed before upload resumed"
            )
        }
        val parts = linkedMapOf<Int, NativePartRecord>()
        existing?.parts?.forEach { part -> parts[part.partNumber] = part }
        input.requests.forEach { request ->
            request.partNumber?.let { partNumber ->
                parts[partNumber] = NativePartRecord(
                    partNumber,
                    request.length,
                    "pending"
                )
            }
        }
        database.updateTask(
            NativeTaskRecord(
                taskId = input.taskId,
                sourceUri = input.source,
                size = inspected.size,
                lastModified = inspected.lastModified,
                sampleFingerprint = inspected.sampleFingerprint,
                networkPolicy = input.networkPolicy,
                state = "uploading",
                updatedAt = System.currentTimeMillis(),
                parts = parts.values.toList()
            )
        )
    }

    fun pause(taskId: String): CompletableFuture<Unit> {
        coordinator.pause(taskId)
        return background {
            database.updateState(taskId, "paused", System.currentTimeMillis())
        }
    }

    fun cancel(taskId: String): CompletableFuture<Unit> {
        coordinator.cancel(taskId)
        return background {
            database.updateState(taskId, "cancelled", System.currentTimeMillis())
        }
    }

    fun listTasks(): CompletableFuture<Array<NativeTaskRecord>> {
        return background { database.listTasks().toTypedArray() }
    }

    fun updateTask(record: NativeTaskRecord): CompletableFuture<Unit> {
        return background { database.updateTask(record) }
    }

    fun deleteTask(taskId: String): CompletableFuture<Unit> {
        return background { database.deleteTask(taskId) }
    }

    fun readRange(sourceUri: String, offset: Long, length: Int): CompletableFuture<ByteArray> {
        return backgroundTransfer { source.readRange(sourceUri, offset, length) }
    }

    fun drainEvents(taskId: String): Array<NativeBridgeEvent> {
        val queue = events[taskId] ?: return emptyArray()
        val drained = mutableListOf<NativeBridgeEvent>()
        while (true) {
            val event = queue.poll() ?: break
            drained.add(event)
        }
        if (queue.isEmpty()) events.remove(taskId, queue)
        return drained.toTypedArray()
    }

    internal fun publishEvent(event: NativeBridgeEvent) {
        events.computeIfAbsent(event.taskId) { ConcurrentLinkedQueue() }.add(event)
    }

    private fun <T> background(operation: () -> T): CompletableFuture<T> {
        return CompletableFuture.supplyAsync({ operation() }, executor)
    }

    private fun <T> backgroundTransfer(operation: () -> T): CompletableFuture<T> {
        return CompletableFuture.supplyAsync({ operation() }, transferExecutor)
    }
}
