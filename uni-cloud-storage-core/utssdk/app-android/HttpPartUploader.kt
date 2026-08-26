package uts.sdk.modules.uniCloudStorageCore

import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import java.util.concurrent.CancellationException
import javax.net.ssl.HttpsURLConnection

internal const val SAFE_NETWORK_ERROR = "NETWORK_ERROR"
internal const val SAFE_STORAGE_UNAVAILABLE = "STORAGE_UNAVAILABLE"
internal const val SAFE_PERMISSION_DENIED = "PERMISSION_DENIED"
internal const val SAFE_TASK_EXPIRED = "TASK_EXPIRED"
internal const val SAFE_TASK_STATE_INVALID = "TASK_STATE_INVALID"

data class SafeHttpResponse(
    val statusCode: Int,
    val headers: Map<String, String>
)

class HttpPartUploader(
    private val source: LocalFileSource,
    private val connectTimeoutMs: Int = 15_000,
    private val readTimeoutMs: Int = 60_000
) {
    companion object {
        private const val MAX_REQUEST_HEADER_COUNT = 128
        private const val MAX_REQUEST_HEADER_VALUE_BYTES = 8 * 1024
        private const val MAX_REQUEST_HEADERS_BYTES = 64 * 1024
        private val SAFE_RESPONSE_HEADERS = linkedMapOf(
            "etag" to "ETag",
            "content-md5" to "Content-MD5",
            "x-oss-request-id" to "x-oss-request-id",
            "x-cos-request-id" to "x-cos-request-id",
            "x-reqid" to "X-Reqid"
        )
        private val BLOCKED_REQUEST_HEADERS = setOf(
            "connection",
            "content-length",
            "host",
            "proxy-authorization",
            "transfer-encoding"
        )
    }

    init {
        require(connectTimeoutMs in 1..120_000)
        require(readTimeoutMs in 1..300_000)
    }

    fun upload(
        sourceUri: String,
        request: NativeUploadRequest,
        isCancelled: () -> Boolean,
        onProgress: (Long) -> Unit,
        onConnection: (HttpURLConnection?) -> Unit
    ): SafeHttpResponse {
        if (request.expiresAt <= System.currentTimeMillis()) {
            throw NativeStorageException(
                SAFE_TASK_EXPIRED,
                "The upload request signature expired before transfer"
            )
        }
        if (request.method != "PUT" && request.method != "POST") {
            throw NativeStorageException(
                SAFE_PLATFORM_CAPABILITY,
                "Android upload supports only PUT and POST"
            )
        }
        val target = validateTarget(request.url)
        val connection = try {
            target.openConnection() as HttpsURLConnection
        } catch (_: Exception) {
            throw NativeStorageException(
                SAFE_NETWORK_ERROR,
                "The HTTPS upload connection could not be opened"
            )
        }

        try {
            configure(connection, request)
            val rawBody = StreamingRequestBody(
                source = source,
                sourceUri = sourceUri,
                offset = request.offset,
                contentLength = request.length,
                isCancelled = isCancelled,
                onProgress = onProgress
            )
            val multipart = if (request.bodyMode == "multipart-form") {
                val fileFieldName = request.fileFieldName ?: throw NativeStorageException(
                    SAFE_PLATFORM_CAPABILITY,
                    "Multipart upload requires a file field name"
                )
                MultipartFormWriter(
                    fields = request.formFields,
                    fileFieldName = fileFieldName,
                    fileBody = rawBody,
                    fileContentType = header(request.headers, "content-type")
                        ?: "application/octet-stream"
                )
            } else {
                if (request.bodyMode != "raw-file" && request.bodyMode != "raw-slice") {
                    throw NativeStorageException(
                        SAFE_PLATFORM_CAPABILITY,
                        "The Android upload body mode is unsupported"
                    )
                }
                null
            }

            val bodyLength = multipart?.contentLength ?: rawBody.contentLength
            if (multipart != null) {
                connection.setRequestProperty(
                    "Content-Type",
                    "multipart/form-data; boundary=${multipart.boundary}"
                )
            }
            connection.setFixedLengthStreamingMode(bodyLength)
            onConnection(connection)
            if (isCancelled()) throw CancellationException("Upload request was cancelled")
            connection.outputStream.use { output ->
                if (multipart != null) multipart.writeTo(output)
                else rawBody.writeTo(output)
                output.flush()
            }
            val statusCode = connection.responseCode
            closeResponse(connection, statusCode)
            return SafeHttpResponse(
                statusCode = statusCode,
                headers = safeResponseHeaders(connection)
            )
        } catch (error: NativeStorageException) {
            throw error
        } catch (error: CancellationException) {
            throw error
        } catch (_: IOException) {
            throw NativeStorageException(
                SAFE_NETWORK_ERROR,
                "The HTTPS upload request failed"
            )
        } finally {
            onConnection(null)
            connection.disconnect()
        }
    }

    private fun configure(connection: HttpsURLConnection, request: NativeUploadRequest) {
        connection.requestMethod = request.method
        connection.instanceFollowRedirects = false
        connection.connectTimeout = connectTimeoutMs
        connection.readTimeout = readTimeoutMs
        connection.useCaches = false
        connection.doInput = true
        connection.doOutput = true
        if (request.headers.size > MAX_REQUEST_HEADER_COUNT) {
            throw NativeStorageException(
                SAFE_PLATFORM_CAPABILITY,
                "The upload request contains too many headers"
            )
        }
        var headerBytes = 0
        for ((name, value) in request.headers) {
            val lowerName = name.lowercase(Locale.US)
            if (BLOCKED_REQUEST_HEADERS.contains(lowerName)) continue
            if (!validHeaderName(name) || value.indexOf('\r') >= 0 || value.indexOf('\n') >= 0) {
                throw NativeStorageException(
                    SAFE_PLATFORM_CAPABILITY,
                    "The upload request contains an invalid header"
                )
            }
            val valueBytes = value.toByteArray(Charsets.UTF_8).size
            headerBytes = Math.addExact(headerBytes, name.length + valueBytes)
            if (valueBytes > MAX_REQUEST_HEADER_VALUE_BYTES ||
                headerBytes > MAX_REQUEST_HEADERS_BYTES) {
                throw NativeStorageException(
                    SAFE_PLATFORM_CAPABILITY,
                    "The upload request headers are too large"
                )
            }
            connection.setRequestProperty(name, value)
        }
    }

    private fun validateTarget(value: String): URL {
        val target = try {
            URL(value)
        } catch (_: Exception) {
            throw NativeStorageException(
                SAFE_PLATFORM_CAPABILITY,
                "The upload target is invalid"
            )
        }
        if (target.protocol.lowercase(Locale.US) != "https" ||
            target.host.isNullOrBlank() ||
            !target.userInfo.isNullOrBlank()) {
            throw NativeStorageException(
                SAFE_PLATFORM_CAPABILITY,
                "The upload target must be HTTPS without credentials"
            )
        }
        return target
    }

    private fun validHeaderName(value: String): Boolean {
        return value.isNotBlank() && value.all { character ->
            character.isLetterOrDigit() || character in "!#$%&'*+-.^_`|~"
        }
    }

    private fun header(headers: Map<String, String>, wanted: String): String? {
        return headers.entries.firstOrNull { entry ->
            entry.key.equals(wanted, ignoreCase = true)
        }?.value
    }

    private fun safeResponseHeaders(connection: HttpURLConnection): Map<String, String> {
        val values = linkedMapOf<String, String>()
        for ((lookup, output) in SAFE_RESPONSE_HEADERS) {
            val value = connection.getHeaderField(lookup)
            if (!value.isNullOrBlank()) values[output] = value.take(1024)
        }
        return values
    }

    private fun closeResponse(connection: HttpURLConnection, statusCode: Int) {
        try {
            if (statusCode in 200..299) connection.inputStream?.close()
            else connection.errorStream?.close()
        } catch (_: IOException) {
            // Response payloads are intentionally discarded and never logged.
        }
    }
}
