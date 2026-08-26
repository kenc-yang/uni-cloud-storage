package uts.sdk.modules.uniCloudStorageCore

import java.io.ByteArrayOutputStream
import java.io.OutputStream
import java.nio.charset.StandardCharsets
import java.util.UUID

class MultipartFormWriter(
    private val fields: Map<String, String>,
    fileFieldName: String,
    private val fileBody: StreamingRequestBody,
    private val fileContentType: String
) {
    companion object {
        private const val MAX_FIELD_COUNT = 64
        private const val MAX_FIELD_NAME_BYTES = 128
        private const val MAX_FIELD_VALUE_BYTES = 4096
        private const val MAX_FORM_BYTES = 64 * 1024
    }

    val boundary: String = "ucsp-${UUID.randomUUID()}"
    private val preamble: ByteArray
    private val epilogue: ByteArray
    val contentLength: Long

    init {
        require(fields.size <= MAX_FIELD_COUNT) { "Too many multipart form fields" }
        require(safeName(fileFieldName)) { "Invalid multipart file field name" }
        require(fileContentType.isNotBlank() && !containsLineBreak(fileContentType)) {
            "Invalid multipart file content type"
        }

        val prefix = ByteArrayOutputStream()
        for ((name, value) in fields.toSortedMap()) {
            require(safeName(name)) { "Invalid multipart form field name" }
            val nameBytes = name.toByteArray(StandardCharsets.UTF_8)
            val valueBytes = value.toByteArray(StandardCharsets.UTF_8)
            require(nameBytes.size <= MAX_FIELD_NAME_BYTES) {
                "Multipart form field name is too large"
            }
            require(valueBytes.size <= MAX_FIELD_VALUE_BYTES && !containsLineBreak(value)) {
                "Multipart form field value is too large or unsafe"
            }
            writeUtf8(prefix, "--$boundary\r\n")
            writeUtf8(prefix, "Content-Disposition: form-data; name=\"$name\"\r\n\r\n")
            prefix.write(valueBytes)
            writeUtf8(prefix, "\r\n")
            require(prefix.size() <= MAX_FORM_BYTES) { "Multipart form metadata is too large" }
        }
        writeUtf8(prefix, "--$boundary\r\n")
        writeUtf8(
            prefix,
            "Content-Disposition: form-data; name=\"$fileFieldName\"; filename=\"blob\"\r\n"
        )
        writeUtf8(prefix, "Content-Type: $fileContentType\r\n\r\n")
        require(prefix.size() <= MAX_FORM_BYTES) { "Multipart form metadata is too large" }
        preamble = prefix.toByteArray()
        epilogue = "\r\n--$boundary--\r\n".toByteArray(StandardCharsets.UTF_8)
        contentLength = Math.addExact(
            Math.addExact(preamble.size.toLong(), fileBody.contentLength),
            epilogue.size.toLong()
        )
    }

    fun writeTo(output: OutputStream) {
        output.write(preamble)
        fileBody.writeTo(output)
        output.write(epilogue)
    }

    private fun safeName(value: String): Boolean {
        return value.isNotBlank() &&
            value.length <= MAX_FIELD_NAME_BYTES &&
            value.all { character ->
                character.isLetterOrDigit() ||
                    character == '_' ||
                    character == '-' ||
                    character == '.' ||
                    character == ':'
            }
    }

    private fun containsLineBreak(value: String): Boolean {
        return value.indexOf('\r') >= 0 || value.indexOf('\n') >= 0
    }

    private fun writeUtf8(output: ByteArrayOutputStream, value: String) {
        output.write(value.toByteArray(StandardCharsets.UTF_8))
    }
}
