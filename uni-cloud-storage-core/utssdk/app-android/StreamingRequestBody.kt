package uts.sdk.modules.uniCloudStorageCore

import java.io.OutputStream
import java.nio.ByteBuffer
import java.util.concurrent.CancellationException
import kotlin.math.min

class StreamingRequestBody(
    private val source: LocalFileSource,
    private val sourceUri: String,
    private val offset: Long,
    val contentLength: Long,
    private val isCancelled: () -> Boolean,
    private val onProgress: (Long) -> Unit
) {
    companion object {
        const val BUFFER_SIZE = 256 * 1024
    }

    init {
        require(offset >= 0L) { "Stream offset must be non-negative" }
        require(contentLength >= 0L) { "Stream length must be non-negative" }
    }

    fun writeTo(output: OutputStream) {
        source.withReadableChannel(sourceUri) { channel ->
            channel.position(offset)
            val bytes = ByteArray(BUFFER_SIZE)
            val buffer = ByteBuffer.wrap(bytes)
            var remaining = contentLength
            var written = 0L
            while (remaining > 0L) {
                if (isCancelled() || Thread.currentThread().isInterrupted) {
                    throw CancellationException("Upload request was cancelled")
                }
                val wanted = min(BUFFER_SIZE.toLong(), remaining).toInt()
                buffer.clear()
                buffer.limit(wanted)
                val count = channel.read(buffer)
                if (count < 0) {
                    throw NativeStorageException(
                        SAFE_LOCAL_FILE_CHANGED,
                        "The Android local file ended before the upload range"
                    )
                }
                if (count == 0) {
                    Thread.yield()
                    continue
                }
                output.write(bytes, 0, count)
                written += count.toLong()
                remaining -= count.toLong()
                onProgress(written)
            }
        }
    }
}
