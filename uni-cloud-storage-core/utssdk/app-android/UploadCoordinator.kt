package uts.sdk.modules.uniCloudStorageCore

import java.net.HttpURLConnection
import java.util.concurrent.CancellationException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.ThreadLocalRandom
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import kotlin.math.min

class UploadCoordinator(
    private val uploader: HttpPartUploader,
    private val network: NetworkPolicyMonitor,
    private val database: UploadTaskDatabase,
    private val publish: (NativeBridgeEvent) -> Unit
) {
    companion object {
        private const val MAX_ATTEMPTS = 5
        private const val PROGRESS_INTERVAL_MS = 250L
        private const val MAX_DEVICE_CONCURRENCY = 4
    }

    private class TaskControl {
        val paused = AtomicBoolean(false)
        val cancelled = AtomicBoolean(false)
        val connections = ConcurrentHashMap.newKeySet<HttpURLConnection>()

        fun stopped(): Boolean = paused.get() || cancelled.get()

        fun disconnect() {
            for (connection in connections) connection.disconnect()
            connections.clear()
        }
    }

    private class ProgressState(
        private val input: NativeTransferBatchInput,
        private val publish: (NativeBridgeEvent) -> Unit
    ) {
        private val startedAt = System.currentTimeMillis()
        private val lastPublishedAt = AtomicLong(0L)
        private val uploaded = ConcurrentHashMap<String, AtomicLong>()
        private val totalBytes = input.requests.fold(0L) { total, request ->
            Math.addExact(total, request.length)
        }

        fun update(request: NativeUploadRequest, requestBytes: Long) {
            uploaded.computeIfAbsent(request.requestId) { AtomicLong() }
                .updateAndGet { previous -> maxOf(previous, requestBytes) }
            val now = System.currentTimeMillis()
            val previous = lastPublishedAt.get()
            if (now - previous < PROGRESS_INTERVAL_MS ||
                !lastPublishedAt.compareAndSet(previous, now)) {
                return
            }
            val uploadedBytes = uploaded.values.fold(0L) { total, value ->
                Math.addExact(total, value.get())
            }
            val elapsed = (now - startedAt).coerceAtLeast(1L)
            publish(
                NativeBridgeEvent(
                    taskId = input.taskId,
                    requestId = request.requestId,
                    partNumber = request.partNumber,
                    uploadedBytes = uploadedBytes,
                    totalBytes = totalBytes,
                    speedBps = uploadedBytes * 1000L / elapsed,
                    status = "uploading",
                    safeErrorCode = null
                )
            )
        }
    }

    private val deviceConcurrency = Runtime.getRuntime().availableProcessors()
        .coerceIn(1, MAX_DEVICE_CONCURRENCY)
    private val executor: ExecutorService = Executors.newFixedThreadPool(deviceConcurrency)
    private val active = ConcurrentHashMap<String, TaskControl>()

    fun transferBatch(input: NativeTransferBatchInput): Array<NativeTransferResult> {
        require(input.taskId.isNotBlank())
        val control = TaskControl()
        val previous = active.putIfAbsent(input.taskId, control)
        if (previous != null) {
            throw NativeStorageException(
                SAFE_TASK_STATE_INVALID,
                "An Android upload batch is already active for this task"
            )
        }
        val concurrency = min(
            input.maxConcurrency.coerceAtLeast(1),
            deviceConcurrency
        )
        val progress = ProgressState(input, publish)
        return try {
            database.updateState(input.taskId, "uploading", System.currentTimeMillis())
            val nextIndex = AtomicInteger(0)
            val results = arrayOfNulls<NativeTransferResult>(input.requests.size)
            val workers = (0 until min(concurrency, input.requests.size)).map {
                executor.submit {
                    while (!control.stopped()) {
                        val index = nextIndex.getAndIncrement()
                        if (index >= input.requests.size) break
                        results[index] = runRequest(
                            input,
                            input.requests[index],
                            control,
                            progress
                        )
                    }
                }
            }
            for (worker in workers) {
                try {
                    worker.get()
                } catch (_: Exception) {
                    // Missing results are normalized below without exposing worker details.
                }
            }
            results.mapIndexed { index, result ->
                result ?: if (control.stopped()) {
                    stoppedResult(input.requests[index])
                } else {
                    failure(input, input.requests[index], SAFE_STORAGE_UNAVAILABLE)
                }
            }.toTypedArray()
        } finally {
            active.remove(input.taskId, control)
            control.disconnect()
        }
    }

    fun pause(taskId: String) {
        val control = active[taskId] ?: return
        control.paused.set(true)
        control.disconnect()
        SafeLog.state(taskId, null, null, "paused")
    }

    fun cancel(taskId: String) {
        val control = active.remove(taskId) ?: return
        control.cancelled.set(true)
        control.disconnect()
        SafeLog.state(taskId, null, null, "cancelled")
    }

    private fun runRequest(
        input: NativeTransferBatchInput,
        request: NativeUploadRequest,
        control: TaskControl,
        progress: ProgressState
    ): NativeTransferResult {
        return try {
            if (control.stopped()) return stoppedResult(request)
            database.updatePartStatus(
                input.taskId,
                request.partNumber,
                request.length,
                "uploading"
            )
            val result = uploadWithRetry(input, request, control, progress)
            database.updatePartStatus(
                input.taskId,
                request.partNumber,
                request.length,
                when {
                    result.success -> "completed"
                    control.paused.get() -> "pending"
                    control.cancelled.get() -> "cancelled"
                    else -> "failed"
                }
            )
            result
        } catch (error: Exception) {
            val safeCode = when (error) {
                is NativeStorageException -> error.safeErrorCode
                else -> SAFE_STORAGE_UNAVAILABLE
            }
            failure(input, request, safeCode)
        }
    }

    private fun uploadWithRetry(
        input: NativeTransferBatchInput,
        request: NativeUploadRequest,
        control: TaskControl,
        progress: ProgressState
    ): NativeTransferResult {
        for (attempt in 1..MAX_ATTEMPTS) {
            if (control.stopped()) return stoppedResult(request)
            val available = network.awaitSatisfied(
                input.networkPolicy,
                control::stopped
            ) {
                database.updateState(
                    input.taskId,
                    "waiting_network",
                    System.currentTimeMillis()
                )
                publish(
                    NativeBridgeEvent(
                        input.taskId,
                        request.requestId,
                        request.partNumber,
                        0L,
                        input.requests.sumOf { it.length },
                        0L,
                        "waiting_network",
                        null
                    )
                )
            }
            if (!available) return stoppedResult(request)
            database.updateState(input.taskId, "uploading", System.currentTimeMillis())

            var currentConnection: HttpURLConnection? = null
            try {
                val response = uploader.upload(
                    sourceUri = input.source,
                    request = request,
                    isCancelled = control::stopped,
                    onProgress = { bytes -> progress.update(request, bytes) },
                    onConnection = { connection ->
                        if (connection != null) {
                            currentConnection = connection
                            control.connections.add(connection)
                        } else {
                            currentConnection?.let { control.connections.remove(it) }
                            currentConnection = null
                        }
                    }
                )
                if (response.statusCode in 200..299) {
                    SafeLog.state(
                        input.taskId,
                        request.requestId,
                        request.partNumber,
                        "completed",
                        targetHost = SafeLog.host(request.url)
                    )
                    return NativeTransferResult(
                        request.requestId,
                        request.partNumber,
                        true,
                        null
                    )
                }
                if (response.statusCode == 403) {
                    return failure(input, request, SAFE_PERMISSION_DENIED)
                }
                val retryable = response.statusCode == 429 || response.statusCode >= 500
                if (!retryable || attempt == MAX_ATTEMPTS) {
                    return failure(input, request, SAFE_STORAGE_UNAVAILABLE)
                }
            } catch (_: CancellationException) {
                return stoppedResult(request)
            } catch (error: NativeStorageException) {
                if (error.safeErrorCode != SAFE_NETWORK_ERROR || attempt == MAX_ATTEMPTS) {
                    return failure(input, request, error.safeErrorCode)
                }
            }
            if (!backoff(attempt, control)) return stoppedResult(request)
        }
        return failure(input, request, SAFE_STORAGE_UNAVAILABLE)
    }

    private fun failure(
        input: NativeTransferBatchInput,
        request: NativeUploadRequest,
        safeErrorCode: String
    ): NativeTransferResult {
        database.updateState(input.taskId, "failed", System.currentTimeMillis())
        SafeLog.state(
            input.taskId,
            request.requestId,
            request.partNumber,
            "failed",
            safeErrorCode,
            SafeLog.host(request.url)
        )
        publish(
            NativeBridgeEvent(
                input.taskId,
                request.requestId,
                request.partNumber,
                0L,
                input.requests.sumOf { it.length },
                0L,
                "failed",
                safeErrorCode
            )
        )
        return NativeTransferResult(
            request.requestId,
            request.partNumber,
            false,
            safeErrorCode
        )
    }

    private fun stoppedResult(request: NativeUploadRequest): NativeTransferResult {
        return NativeTransferResult(
            request.requestId,
            request.partNumber,
            false,
            SAFE_TASK_STATE_INVALID
        )
    }

    private fun backoff(attempt: Int, control: TaskControl): Boolean {
        val base = min(8_000L, 500L * (1L shl (attempt - 1)))
        val delay = base + ThreadLocalRandom.current().nextLong(base / 2L + 1L)
        val deadline = System.currentTimeMillis() + delay
        while (!control.stopped()) {
            val remaining = deadline - System.currentTimeMillis()
            if (remaining <= 0L) return true
            try {
                Thread.sleep(min(remaining, 100L))
            } catch (_: InterruptedException) {
                Thread.currentThread().interrupt()
                return false
            }
        }
        return false
    }
}
