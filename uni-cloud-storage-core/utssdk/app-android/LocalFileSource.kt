package uts.sdk.modules.uniCloudStorageCore

import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.database.Cursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import java.io.File
import java.io.FileInputStream
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.security.MessageDigest
import kotlin.math.max
import kotlin.math.min

internal const val SAFE_LOCAL_FILE_MISSING = "LOCAL_FILE_MISSING"
internal const val SAFE_LOCAL_FILE_CHANGED = "LOCAL_FILE_CHANGED"
internal const val SAFE_PLATFORM_CAPABILITY = "PLATFORM_CAPABILITY_UNAVAILABLE"

class NativeStorageException(
    val safeErrorCode: String,
    message: String
) : Exception(message)

data class NativeSourceInfo(
    val source: String,
    val fileName: String,
    val mimeType: String,
    val extension: String,
    val size: Long,
    val lastModified: Long,
    val sampleFingerprint: String
)

private data class SourceMetadata(
    val displayName: String,
    val mimeType: String,
    val size: Long,
    val lastModified: Long
)

private data class ByteRange(
    val offset: Long,
    val length: Int
)

class LocalFileSource(private val context: Context) {
    companion object {
        private const val SAMPLE_BYTES = 64 * 1024
        private const val MAX_DIRECT_READ_BYTES = 64 * 1024
    }

    fun inspect(source: String): NativeSourceInfo {
        val uri = parseSource(source)
        persistReadPermission(uri)
        val metadata = readMetadata(uri)
        val fingerprint = fingerprint(uri, metadata.size, metadata.lastModified)
        val extension = metadata.displayName.substringAfterLast('.', "")
        return NativeSourceInfo(
            source = source,
            fileName = metadata.displayName,
            mimeType = metadata.mimeType,
            extension = extension,
            size = metadata.size,
            lastModified = metadata.lastModified,
            sampleFingerprint = fingerprint
        )
    }

    fun verify(
        source: String,
        expectedSize: Long,
        expectedLastModified: Long,
        expectedFingerprint: String
    ): NativeSourceInfo {
        val current = inspect(source)
        if (current.size != expectedSize ||
            current.lastModified != expectedLastModified ||
            current.sampleFingerprint != expectedFingerprint) {
            throw NativeStorageException(
                SAFE_LOCAL_FILE_CHANGED,
                "The selected local file changed after the upload task was created"
            )
        }
        return current
    }

    fun readRange(source: String, offset: Long, length: Int): ByteArray {
        if (offset < 0L || length < 0 || length > MAX_DIRECT_READ_BYTES) {
            throw NativeStorageException(
                SAFE_PLATFORM_CAPABILITY,
                "Direct reads are limited to a small verification range"
            )
        }
        return withReadableChannel(source) { channel ->
            readExactly(channel, offset, length)
        }
    }

    internal fun <T> withReadableChannel(source: String, block: (FileChannel) -> T): T {
        val uri = parseSource(source)
        return openDescriptor(uri).useAutoCloseInputStream(block)
    }

    private fun parseSource(source: String): Uri {
        if (source.startsWith("/")) {
            val file = File(source)
            if (!file.isAbsolute) {
                throw NativeStorageException(
                    SAFE_LOCAL_FILE_MISSING,
                    "The Android local file path is not absolute"
                )
            }
            return Uri.fromFile(file)
        }
        val uri = try {
            Uri.parse(source)
        } catch (_: Exception) {
            throw NativeStorageException(
                SAFE_LOCAL_FILE_MISSING,
                "The Android local file source is invalid"
            )
        }
        if (uri.scheme != ContentResolver.SCHEME_CONTENT &&
            uri.scheme != ContentResolver.SCHEME_FILE) {
            throw NativeStorageException(
                SAFE_LOCAL_FILE_MISSING,
                "Only content, file, and absolute Android sources are supported"
            )
        }
        return uri
    }

    private fun persistReadPermission(uri: Uri) {
        if (uri.scheme != ContentResolver.SCHEME_CONTENT) return
        try {
            context.contentResolver.takePersistableUriPermission(
                uri,
                Intent.FLAG_GRANT_READ_URI_PERMISSION
            )
        } catch (_: SecurityException) {
            // Some providers expose read-only handles without persistable grants.
        } catch (_: UnsupportedOperationException) {
            // A non-persistable provider remains usable for the current process only.
        }
    }

    private fun readMetadata(uri: Uri): SourceMetadata {
        if (uri.scheme == ContentResolver.SCHEME_FILE) {
            val file = File(uri.path ?: "")
            if (!file.isFile) {
                throw NativeStorageException(
                    SAFE_LOCAL_FILE_MISSING,
                    "The Android local file is missing"
                )
            }
            return SourceMetadata(
                displayName = file.name,
                mimeType = context.contentResolver.getType(uri) ?: "application/octet-stream",
                size = file.length(),
                lastModified = file.lastModified()
            )
        }

        var cursor: Cursor? = null
        try {
            cursor = context.contentResolver.query(
                uri,
                null,
                null,
                null,
                null
            )
            var name = "file"
            var size = -1L
            var lastModified = 0L
            var mimeType = context.contentResolver.getType(uri) ?: "application/octet-stream"
            if (cursor != null && cursor.moveToFirst()) {
                name = cursor.stringOrNull(OpenableColumns.DISPLAY_NAME) ?: name
                size = cursor.longOrNull(OpenableColumns.SIZE) ?: size
                lastModified = cursor.longOrNull(
                    DocumentsContract.Document.COLUMN_LAST_MODIFIED
                ) ?: lastModified
                mimeType = cursor.stringOrNull(
                    DocumentsContract.Document.COLUMN_MIME_TYPE
                ) ?: mimeType
            }
            if (size < 0L) {
                size = openDescriptor(uri).use { descriptor -> descriptor.statSize }
            }
            if (size < 0L) {
                throw NativeStorageException(
                    SAFE_PLATFORM_CAPABILITY,
                    "The content provider does not expose a stable file size"
                )
            }
            return SourceMetadata(name, mimeType, size, lastModified)
        } catch (error: NativeStorageException) {
            throw error
        } catch (_: Exception) {
            throw NativeStorageException(
                SAFE_LOCAL_FILE_MISSING,
                "The Android local file metadata is unavailable"
            )
        } finally {
            cursor?.close()
        }
    }

    private fun fingerprint(uri: Uri, size: Long, lastModified: Long): String {
        val digest = MessageDigest.getInstance("SHA-256")
        digest.update(ByteBuffer.allocate(java.lang.Long.BYTES).putLong(size).array())
        digest.update(ByteBuffer.allocate(java.lang.Long.BYTES).putLong(lastModified).array())
        val ranges = nonOverlappingSampleRanges(size)
        openDescriptor(uri).useAutoCloseInputStream { channel ->
            for (range in ranges) {
                digest.update(readExactly(channel, range.offset, range.length))
            }
        }
        return digest.digest().joinToString("") { byte -> "%02x".format(byte) }
    }

    private fun nonOverlappingSampleRanges(size: Long): List<ByteRange> {
        if (size <= 0L) return emptyList()
        val sample = SAMPLE_BYTES.toLong()
        val candidates = listOf(
            0L,
            max(0L, (size - sample) / 2L),
            max(0L, size - sample)
        )
        val covered = mutableListOf<LongRange>()
        val result = mutableListOf<ByteRange>()
        for (start in candidates) {
            var pending = mutableListOf(start until min(size, start + sample))
            for (existing in covered) {
                pending = pending.flatMap { subtract(it, existing) }.toMutableList()
            }
            for (range in pending) {
                if (!range.isEmpty()) {
                    result.add(ByteRange(range.first, (range.last - range.first + 1L).toInt()))
                    covered.add(range)
                }
            }
        }
        return result
    }

    private fun subtract(candidate: LongRange, covered: LongRange): List<LongRange> {
        if (candidate.last < covered.first || candidate.first > covered.last) {
            return listOf(candidate)
        }
        val values = mutableListOf<LongRange>()
        if (candidate.first < covered.first) {
            values.add(candidate.first until covered.first)
        }
        if (candidate.last > covered.last) {
            values.add((covered.last + 1L)..candidate.last)
        }
        return values
    }

    private fun openDescriptor(uri: Uri): ParcelFileDescriptor {
        val descriptor = try {
            if (uri.scheme == ContentResolver.SCHEME_FILE) {
                ParcelFileDescriptor.open(
                    File(uri.path ?: ""),
                    ParcelFileDescriptor.MODE_READ_ONLY
                )
            } else {
                context.contentResolver.openFileDescriptor(uri, "r")
            }
        } catch (_: Exception) {
            null
        }
        return descriptor ?: throw NativeStorageException(
            SAFE_LOCAL_FILE_MISSING,
            "The Android local file cannot be opened"
        )
    }

    private fun <T> ParcelFileDescriptor.useAutoCloseInputStream(
        block: (FileChannel) -> T
    ): T {
        return try {
            ParcelFileDescriptor.AutoCloseInputStream(this).use { input ->
                val channel = input.channel
                channel.position(0L)
                block(channel)
            }
        } catch (error: NativeStorageException) {
            throw error
        } catch (_: Exception) {
            throw NativeStorageException(
                SAFE_PLATFORM_CAPABILITY,
                "The Android content provider does not support positioned reads"
            )
        }
    }

    private fun readExactly(channel: FileChannel, offset: Long, length: Int): ByteArray {
        if (length == 0) return ByteArray(0)
        return try {
            channel.position(offset)
            val output = ByteArray(length)
            val buffer = ByteBuffer.wrap(output)
            while (buffer.hasRemaining()) {
                if (channel.read(buffer) < 0) {
                    throw NativeStorageException(
                        SAFE_LOCAL_FILE_CHANGED,
                        "The Android local file ended before the requested range"
                    )
                }
            }
            output
        } catch (error: NativeStorageException) {
            throw error
        } catch (_: Exception) {
            throw NativeStorageException(
                SAFE_PLATFORM_CAPABILITY,
                "The Android content provider cannot seek to the requested range"
            )
        }
    }

    private fun Cursor.columnIndex(name: String): Int {
        return getColumnIndex(name)
    }

    private fun Cursor.stringOrNull(name: String): String? {
        val index = columnIndex(name)
        return if (index >= 0 && !isNull(index)) getString(index) else null
    }

    private fun Cursor.longOrNull(name: String): Long? {
        val index = columnIndex(name)
        return if (index >= 0 && !isNull(index)) getLong(index) else null
    }
}
