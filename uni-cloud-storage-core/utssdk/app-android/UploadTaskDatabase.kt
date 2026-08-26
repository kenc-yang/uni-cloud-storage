package uts.sdk.modules.uniCloudStorageCore

import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper

data class NativePartRecord(
    val partNumber: Int,
    val length: Long,
    val status: String
)

data class NativeTaskRecord(
    val taskId: String,
    val sourceUri: String,
    val size: Long,
    val lastModified: Long,
    val sampleFingerprint: String,
    val networkPolicy: String,
    val state: String,
    val updatedAt: Long,
    val parts: List<NativePartRecord>
) {
    fun partsArray(): Array<NativePartRecord> = parts.toTypedArray()
}

class UploadTaskDatabase(context: Context) : SQLiteOpenHelper(
    context,
    DATABASE_NAME,
    null,
    DATABASE_VERSION
) {
    companion object {
        const val DATABASE_NAME = "uni_cloud_storage_tasks.db"
        const val DATABASE_VERSION = 1
        private const val TASKS = "upload_tasks"
        private const val PARTS = "upload_parts"
    }

    override fun onCreate(database: SQLiteDatabase) {
        database.execSQL(
            """
            CREATE TABLE $TASKS (
              task_id TEXT PRIMARY KEY NOT NULL,
              source_uri TEXT NOT NULL,
              size INTEGER NOT NULL,
              last_modified INTEGER NOT NULL,
              sample_fingerprint TEXT NOT NULL,
              network_policy TEXT NOT NULL,
              state TEXT NOT NULL,
              updated_at INTEGER NOT NULL
            )
            """.trimIndent()
        )
        database.execSQL(
            """
            CREATE TABLE $PARTS (
              task_id TEXT NOT NULL,
              part_number INTEGER NOT NULL,
              length INTEGER NOT NULL,
              status TEXT NOT NULL,
              PRIMARY KEY (task_id, part_number),
              FOREIGN KEY (task_id) REFERENCES $TASKS(task_id) ON DELETE CASCADE
            )
            """.trimIndent()
        )
        database.execSQL("CREATE INDEX upload_parts_task_idx ON $PARTS(task_id)")
    }

    override fun onConfigure(database: SQLiteDatabase) {
        super.onConfigure(database)
        database.setForeignKeyConstraintsEnabled(true)
    }

    override fun onUpgrade(database: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        if (oldVersion != newVersion) {
            throw IllegalStateException("Unsupported upload task database migration")
        }
    }

    fun updateTask(record: NativeTaskRecord) {
        writableDatabase.beginTransaction()
        try {
            val taskValues = ContentValues().apply {
                put("task_id", record.taskId)
                put("source_uri", record.sourceUri)
                put("size", record.size)
                put("last_modified", record.lastModified)
                put("sample_fingerprint", record.sampleFingerprint)
                put("network_policy", record.networkPolicy)
                put("state", record.state)
                put("updated_at", record.updatedAt)
            }
            writableDatabase.insertWithOnConflict(
                TASKS,
                null,
                taskValues,
                SQLiteDatabase.CONFLICT_REPLACE
            )
            writableDatabase.delete(PARTS, "task_id = ?", arrayOf(record.taskId))
            for (part in record.parts) {
                val partValues = ContentValues().apply {
                    put("task_id", record.taskId)
                    put("part_number", part.partNumber)
                    put("length", part.length)
                    put("status", part.status)
                }
                writableDatabase.insertOrThrow(PARTS, null, partValues)
            }
            writableDatabase.setTransactionSuccessful()
        } finally {
            writableDatabase.endTransaction()
        }
    }

    fun updateState(taskId: String, state: String, updatedAt: Long) {
        val values = ContentValues().apply {
            put("state", state)
            put("updated_at", updatedAt)
        }
        writableDatabase.update(TASKS, values, "task_id = ?", arrayOf(taskId))
    }

    fun updatePartStatus(
        taskId: String,
        partNumber: Int?,
        length: Long,
        status: String
    ) {
        if (partNumber == null) return
        val values = ContentValues().apply {
            put("task_id", taskId)
            put("part_number", partNumber)
            put("length", length)
            put("status", status)
        }
        writableDatabase.insertWithOnConflict(
            PARTS,
            null,
            values,
            SQLiteDatabase.CONFLICT_REPLACE
        )
    }

    fun listTasks(): List<NativeTaskRecord> {
        val records = mutableListOf<NativeTaskRecord>()
        readableDatabase.query(
            TASKS,
            arrayOf(
                "task_id",
                "source_uri",
                "size",
                "last_modified",
                "sample_fingerprint",
                "network_policy",
                "state",
                "updated_at"
            ),
            null,
            null,
            null,
            null,
            "updated_at DESC"
        ).use { cursor ->
            while (cursor.moveToNext()) {
                val taskId = cursor.text("task_id")
                records.add(
                    NativeTaskRecord(
                        taskId = taskId,
                        sourceUri = cursor.text("source_uri"),
                        size = cursor.number("size"),
                        lastModified = cursor.number("last_modified"),
                        sampleFingerprint = cursor.text("sample_fingerprint"),
                        networkPolicy = cursor.text("network_policy"),
                        state = cursor.text("state"),
                        updatedAt = cursor.number("updated_at"),
                        parts = listParts(taskId)
                    )
                )
            }
        }
        return records
    }

    fun deleteTask(taskId: String) {
        writableDatabase.delete(TASKS, "task_id = ?", arrayOf(taskId))
    }

    private fun listParts(taskId: String): List<NativePartRecord> {
        val records = mutableListOf<NativePartRecord>()
        readableDatabase.query(
            PARTS,
            arrayOf("part_number", "length", "status"),
            "task_id = ?",
            arrayOf(taskId),
            null,
            null,
            "part_number ASC"
        ).use { cursor ->
            while (cursor.moveToNext()) {
                records.add(
                    NativePartRecord(
                        partNumber = cursor.number("part_number").toInt(),
                        length = cursor.number("length"),
                        status = cursor.text("status")
                    )
                )
            }
        }
        return records
    }

    private fun Cursor.index(name: String): Int = getColumnIndexOrThrow(name)
    private fun Cursor.text(name: String): String = getString(index(name))
    private fun Cursor.number(name: String): Long = getLong(index(name))
}
