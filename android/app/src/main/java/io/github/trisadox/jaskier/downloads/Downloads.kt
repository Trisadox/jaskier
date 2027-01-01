package io.github.trisadox.jaskier.downloads

import android.app.DownloadManager
import android.app.DownloadManager.Request
import android.content.Context
import android.net.ConnectivityManager
import android.util.Log
import androidx.core.net.toUri
import io.github.trisadox.jaskier.Hub
import io.github.trisadox.jaskier.USER_AGENT
import io.github.trisadox.jaskier.util.AtomicText
import io.github.trisadox.jaskier.util.Http
import io.github.trisadox.jaskier.util.list
import io.github.trisadox.jaskier.util.parseJson
import io.github.trisadox.jaskier.util.text
import io.github.trisadox.jaskier.util.toJsonArray
import java.io.File
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import org.json.JSONObject

/**
 * Episode files, fetched by the system's download manager: it outlives the app, resumes by itself, shows progress and
 * needs neither a foreground service nor a permission.
 *
 * Two of its habits need care. It deletes app-private files about a week after they arrived, so finished files are
 * moved to a folder it knows nothing about. And it gives up after four redirects, which is not enough for the tracking
 * links of many podcasts, so those downloads are started again with the address the links lead to.
 *
 * It would also start a whole season at once, with a notification for every episode. So most of a long order waits here
 * and is handed over a few at a time, under one notification of our own.
 *
 * All work happens on one background thread; only [fileFor] may be called from anywhere.
 */
class Downloads(private val context: Context, private val http: Http, private val store: AtomicText) {
    private data class Entry(
        val id: String,
        val url: String,
        val title: String,
        val subtitle: String,
        val wifiOnly: Boolean,
        val file: String,
        /** The system's number for this download while it is in its hands. */
        val job: Long = NONE,
        val done: Boolean = false,
        val failure: String? = null,
        val restarts: Int = 0,
        /** Its place in the queue. */
        val number: Long = 0,
        /** One of many that were ordered together. */
        val batch: Boolean = false,
    ) {
        val waiting: Boolean get() = !done && failure == null
    }

    class Order(val id: String, val url: String, val title: String, val subtitle: String)

    private class Row(
        val status: Int,
        val reason: Int,
        val bytes: Long,
        val total: Long,
        val file: File?,
        val type: String,
    )

    private val worker = Executors.newSingleThreadScheduledExecutor { Thread(it, "jaskier-downloads") }
    private val manager = context.getSystemService(DownloadManager::class.java)
    private val network = context.getSystemService(ConnectivityManager::class.java)
    private val entries = ConcurrentHashMap<String, Entry>()
    private val reported = HashMap<String, Download>()
    private var ticking: ScheduledFuture<*>? = null
    private var watched = false

    init {
        parseJson(store.read())?.list("items")?.map(::entry)?.associateByTo(entries) { it.id }
        worker.execute {
            list().associateByTo(reported) { it.id }
            // Interrupted while looking up the real address of a download.
            entries.values.filter { it.waiting && it.job == NONE && it.restarts > 0 }.forEach(::restart)
            report()
        }
    }

    /** The finished file of an episode, if there is one. */
    fun fileFor(id: String): File? = entries[id]?.takeIf { it.done }?.let(::finished)?.takeIf(File::isFile)

    /** Orders episodes, except those that are already here or on their way under the same conditions. */
    fun enqueue(orders: List<Order>, wifiOnly: Boolean, whenDone: (error: String?) -> Unit = {}) = worker.execute {
        list()
        var number = entries.values.maxOfOrNull { it.number } ?: 0
        for (order in orders) {
            val old = entries[order.id]
            if (old != null && (old.done || old.waiting && old.wifiOnly == wifiOnly)) continue
            old?.let(::discard)
            entries[order.id] = Entry(
                id = order.id,
                url = order.url,
                title = order.title,
                subtitle = order.subtitle,
                wifiOnly = wifiOnly,
                file = FileNames.of(order.id, order.url),
                failure = if (order.url.startsWith("http", ignoreCase = true)) null else "This address cannot be downloaded",
                number = ++number,
                batch = orders.size > 1,
            )
        }
        save()
        report()
        whenDone(orders.singleOrNull()?.let { entries[it.id]?.failure })
    }

    fun remove(ids: Collection<String>, whenDone: () -> Unit = {}) = worker.execute {
        for (id in ids) {
            entries.remove(id)?.let(::discard)
            reported.remove(id)
        }
        save()
        report()
        whenDone()
    }

    /** Gives up on what was ordered together and has not arrived yet. */
    fun stopBatch() = worker.execute {
        val given = entries.values.filter { it.batch && it.waiting }.map { it.id }
        remove(given) {
            for (id in given) Hub.tell { onDownload(Download(id, Download.Status.REMOVED)) }
        }
    }

    /** Free space for episodes in bytes. */
    fun space(): Long = context.getExternalFilesDir(EPISODES)?.usableSpace ?: 0
    /** The state of every download, checked against the system and the files. */
    fun list(whenDone: (List<Download>) -> Unit) = worker.execute { whenDone(list()) }

    /** Files what the system has finished, and starts again what it gave up on; called when it says so. */
    fun settle(whenDone: () -> Unit) = worker.execute {
        report()
        worker.execute(whenDone)
    }

    /** Whether somebody is looking: progress is only worth asking for while the UI is visible. */
    fun watch(visible: Boolean) = worker.execute {
        watched = visible
        report()
    }

    /** Announces what changed, and comes back in a second while something is moving. */
    private fun report() {
        val now = list()
        for (download in now) {
            if (reported.put(download.id, download) != download) Hub.tell { onDownload(download) }
        }
        proceed()
        notify(now)
        ticking?.cancel(false)
        ticking = if (watched && entries.values.any { it.waiting }) {
            worker.schedule(::report, 1, TimeUnit.SECONDS)
        } else {
            null
        }
    }

    /** Hands the next ones to the system. */
    private fun proceed() {
        val waiting = entries.values.filter { it.waiting }
        val free = PARALLEL - waiting.count { it.job != NONE || it.restarts > 0 }
        if (free <= 0) return
        for (entry in waiting.filter { it.job == NONE && it.restarts == 0 }.sortedBy { it.number }.take(free)) {
            try {
                start(entry, entry.url)
            } catch (e: RuntimeException) {
                // The user may have disabled the system's download manager, or the storage may be gone.
                Log.w(TAG, "Cannot download ${entry.url}", e)
                fail(entry, "Downloads are not available on this device right now")
            }
        }
    }

    private fun notify(now: List<Download>) {
        val batch = entries.values.filter { it.batch }
        if (batch.isEmpty()) return PackingNotice.hide(context)
        val done = batch.count { it.done }
        if (batch.any { it.waiting }) {
            val ids = batch.mapTo(HashSet()) { it.id }
            val moving = now.filter { it.id in ids && it.status == Download.Status.RUNNING }
            val part = moving.sumOf { if (it.total > 0) it.bytes.toDouble() / it.total else 0.0 }
            PackingNotice.show(context, done, batch.size, (done + part) / batch.size)
        } else {
            // The next order starts counting from one.
            for (entry in batch) entries[entry.id] = entry.copy(batch = false)
            save()
            PackingNotice.finish(context, done)
        }
    }

    private fun list(): List<Download> {
        val jobs = entries.values.map { it.job }.filter { it != NONE }
        val rows = if (jobs.isEmpty()) emptyMap() else query(jobs)
        return entries.values.toList().mapNotNull { entry ->
            when {
                entry.done -> stored(entry)
                entry.failure != null -> Download(entry.id, Download.Status.FAILED, reason = entry.failure)
                entry.job == NONE || rows == null -> Download(entry.id, Download.Status.QUEUED)
                else -> follow(entry, rows[entry.job])
            }
        }
    }

    private fun stored(entry: Entry): Download? {
        val file = finished(entry) ?: return null // The storage is not mounted at the moment.
        if (file.isFile) return Download(entry.id, Download.Status.DONE, file.length(), file.length())
        // Deleted behind our back.
        entries.remove(entry.id)
        save()
        return null
    }

    /** Null when the download manager does not answer. */
    private fun query(jobs: List<Long>): Map<Long, Row>? = try {
        manager.query(DownloadManager.Query().setFilterById(*jobs.toLongArray()))?.use { cursor ->
            fun text(column: String) = cursor.getColumnIndex(column).let { if (it < 0) null else cursor.getString(it) }
            fun number(column: String) = cursor.getLong(cursor.getColumnIndexOrThrow(column))
            buildMap {
                while (cursor.moveToNext()) {
                    val row = Row(
                        status = number(DownloadManager.COLUMN_STATUS).toInt(),
                        reason = number(DownloadManager.COLUMN_REASON).toInt(),
                        bytes = number(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR).coerceAtLeast(0),
                        total = number(DownloadManager.COLUMN_TOTAL_SIZE_BYTES).coerceAtLeast(0),
                        file = text(DownloadManager.COLUMN_LOCAL_URI)?.toUri()?.path?.let(::File),
                        type = text(DownloadManager.COLUMN_MEDIA_TYPE).orEmpty(),
                    )
                    put(number(DownloadManager.COLUMN_ID), row)
                }
            }
        }
    } catch (e: RuntimeException) {
        Log.w(TAG, "The download manager does not answer", e)
        null
    }

    private fun follow(entry: Entry, row: Row?): Download = when (row?.status) {
        null -> fail(entry, "Cancelled")
        DownloadManager.STATUS_SUCCESSFUL -> file(entry, row)
        DownloadManager.STATUS_FAILED -> recover(entry, row.reason)
        DownloadManager.STATUS_RUNNING -> Download(entry.id, Download.Status.RUNNING, row.bytes, row.total)
        DownloadManager.STATUS_PAUSED ->
            Download(entry.id, Download.Status.PAUSED, row.bytes, row.total, DownloadReasons.paused(row.reason))
        else -> {
            val reason = if (entry.wifiOnly && network.isActiveNetworkMetered) DownloadReasons.WIFI else null
            Download(entry.id, Download.Status.QUEUED, row.bytes, row.total, reason)
        }
    }

    private fun file(entry: Entry, row: Row): Download {
        val target = finished(entry)
        if (row.type.startsWith("text/html")) return fail(entry, "The server sent a web page instead of the recording")
        if (target == null || row.file == null) return fail(entry, "The file could not be saved")
        try {
            target.delete()
            if (!row.file.renameTo(target)) row.file.copyTo(target, overwrite = true)
        } catch (e: IOException) {
            Log.w(TAG, "Cannot keep ${row.file}", e)
            return fail(entry, "The file could not be saved")
        }
        put(entry.copy(job = NONE, done = true))
        release(entry.job)
        return Download(entry.id, Download.Status.DONE, target.length(), target.length())
    }

    private fun recover(entry: Entry, reason: Int): Download {
        if (entry.restarts >= MAX_RESTARTS || !DownloadReasons.worthRestarting(reason)) {
            return fail(entry, DownloadReasons.failed(reason))
        }
        release(entry.job)
        val next = entry.copy(job = NONE, restarts = entry.restarts + 1)
        put(next)
        worker.execute { restart(next) }
        return Download(entry.id, Download.Status.QUEUED)
    }

    private fun restart(entry: Entry) {
        if (entries[entry.id] !== entry) return
        try {
            start(entry, http.get(entry.url).use { it.url })
        } catch (e: IOException) {
            Log.w(TAG, "Cannot resolve ${entry.url}", e)
            fail(entry, "The connection was lost")
        } catch (e: RuntimeException) {
            Log.w(TAG, "Cannot restart ${entry.url}", e)
            fail(entry, DownloadReasons.failed(0))
        }
        report()
    }

    private fun start(entry: Entry, address: String) {
        incoming(entry)?.delete()
        val request = Request(address.toUri())
            .setTitle(entry.title)
            .setDescription(entry.subtitle)
            .addRequestHeader("User-Agent", USER_AGENT)
            .setAllowedOverMetered(!entry.wifiOnly)
            .setAllowedOverRoaming(!entry.wifiOnly)
            .setNotificationVisibility(if (entry.batch) Request.VISIBILITY_HIDDEN else Request.VISIBILITY_VISIBLE)
            .setDestinationInExternalFilesDir(context, INCOMING, entry.file)
        put(entry.copy(job = manager.enqueue(request)))
    }

    private fun fail(entry: Entry, reason: String): Download {
        discard(entry)
        put(entry.copy(job = NONE, failure = reason))
        return Download(entry.id, Download.Status.FAILED, reason = reason)
    }

    /** Removes every trace of a download except its entry. */
    private fun discard(entry: Entry) {
        release(entry.job)
        incoming(entry)?.delete()
        finished(entry)?.delete()
    }

    /** Takes a download out of the system's hands. This also deletes the file where the system put it. */
    private fun release(job: Long) {
        if (job == NONE) return
        try {
            manager.remove(job)
        } catch (e: RuntimeException) {
            Log.w(TAG, "The download manager does not answer", e)
        }
    }

    private fun put(entry: Entry) {
        entries[entry.id] = entry
        save()
    }

    private fun save() = try {
        store.write(JSONObject().put("items", entries.values.toJsonArray(::json)).toString())
    } catch (e: IOException) {
        Log.w(TAG, "Cannot save the list of downloads", e)
    }

    private fun incoming(entry: Entry) = context.getExternalFilesDir(INCOMING)?.let { File(it, entry.file) }
    private fun finished(entry: Entry) = context.getExternalFilesDir(EPISODES)?.let { File(it, entry.file) }

    private fun entry(json: JSONObject) = Entry(
        id = json.text("id"),
        url = json.text("url"),
        title = json.text("title"),
        subtitle = json.text("subtitle"),
        wifiOnly = json.optBoolean("wifiOnly"),
        file = json.text("file"),
        job = json.optLong("job", NONE),
        done = json.optBoolean("done"),
        failure = json.text("failure").ifEmpty { null },
        restarts = json.optInt("restarts"),
        number = json.optLong("number"),
        batch = json.optBoolean("batch"),
    )

    private fun json(entry: Entry) = JSONObject()
        .put("id", entry.id)
        .put("url", entry.url)
        .put("title", entry.title)
        .put("subtitle", entry.subtitle)
        .put("wifiOnly", entry.wifiOnly)
        .put("file", entry.file)
        .put("job", entry.job)
        .put("done", entry.done)
        .putOpt("failure", entry.failure)
        .put("restarts", entry.restarts)
        .put("number", entry.number)
        .put("batch", entry.batch)

    private companion object {
        const val TAG = "JaskierDownloads"
        const val NONE = -1L
        const val MAX_RESTARTS = 2
        const val PARALLEL = 3
        const val INCOMING = "incoming"
        const val EPISODES = "episodes"
    }
}

/** The download manager's reason codes in words. */
internal object DownloadReasons {
    const val WIFI = "Waiting for Wi-Fi"
    private const val PERMANENT_REDIRECT = 308

    fun worthRestarting(reason: Int): Boolean = reason == DownloadManager.ERROR_TOO_MANY_REDIRECTS ||
        reason == PERMANENT_REDIRECT || reason == DownloadManager.ERROR_CANNOT_RESUME

    fun paused(reason: Int): String = when (reason) {
        DownloadManager.PAUSED_QUEUED_FOR_WIFI -> WIFI
        DownloadManager.PAUSED_WAITING_FOR_NETWORK -> "Waiting for a connection"
        DownloadManager.PAUSED_WAITING_TO_RETRY -> "Waiting to try again"
        else -> "Paused"
    }

    fun failed(reason: Int): String = when (reason) {
        404, 410 -> "This recording is missing ($reason)"
        in 400..599 -> "The server refused the download ($reason)"
        DownloadManager.ERROR_INSUFFICIENT_SPACE -> "There is not enough free space"
        DownloadManager.ERROR_FILE_ERROR, DownloadManager.ERROR_DEVICE_NOT_FOUND -> "The file could not be saved"
        DownloadManager.ERROR_HTTP_DATA_ERROR, DownloadManager.ERROR_CANNOT_RESUME -> "The connection was lost"
        else -> "The download failed"
    }
}
