package io.github.trisadox.jaskier.downloads

import io.github.trisadox.jaskier.util.rounded
import org.json.JSONObject

/** `NativeDownload` in src/player/native.ts. */
data class Download(
    val id: String,
    val status: Status,
    val bytes: Long = 0,
    val total: Long = 0,
    val reason: String? = null,
) {
    enum class Status { QUEUED, RUNNING, PAUSED, DONE, FAILED, REMOVED }

    private val progress: Double
        get() = when {
            status == Status.DONE -> 1.0
            total > 0 -> (bytes.toDouble() / total).coerceIn(0.0, 1.0)
            else -> 0.0
        }

    fun toJson(): JSONObject = JSONObject()
        .put("id", id)
        .put("status", status.name.lowercase())
        .put("progress", progress.rounded())
        .put("bytes", bytes)
        .put("total", total)
        .putOpt("reason", reason)
}
