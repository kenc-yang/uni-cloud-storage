package uts.sdk.modules.uniCloudStorageCore

import android.util.Log
import java.net.URL

object SafeLog {
    private const val TAG = "UCStorage"

    fun state(
        taskId: String,
        requestId: String?,
        partNumber: Int?,
        status: String,
        safeErrorCode: String? = null,
        targetHost: String? = null
    ) {
        val fields = listOfNotNull(
            "task=${label(taskId).take(8)}",
            requestId?.let { "request=${label(it)}" },
            partNumber?.let { "part=$it" },
            "state=${label(status)}",
            safeErrorCode?.let { "error=${label(it)}" },
            targetHost?.let { "host=${label(it)}" }
        )
        Log.i(TAG, fields.joinToString(" "))
    }

    fun host(value: String): String? {
        return try {
            URL(value).host.takeIf { it.isNotBlank() }
        } catch (_: Exception) {
            null
        }
    }

    private fun label(value: String): String {
        val safe = value.isNotBlank() && value.length <= 128 && value.all { character ->
            character.isLetterOrDigit() ||
                character == '_' ||
                character == '-' ||
                character == '.'
        }
        return if (safe) value else "redacted"
    }
}
