package io.github.trisadox.jaskier.feeds

import android.content.Context
import android.util.Log
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import io.github.trisadox.jaskier.Hub
import io.github.trisadox.jaskier.downloads.Downloads
import io.github.trisadox.jaskier.jaskier
import java.io.IOException
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.coroutines.suspendCoroutine
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext

/** Asks every watched feed for new episodes, politely: conditional requests, a few at a time, and only when due. */
class FeedWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    private class News(val feed: WatchedFeed, val episodes: List<FeedScanner.Item>)

    private val app = applicationContext.jaskier

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        // A regular and a requested round at the same time would announce the same episodes twice.
        round.withLock { visitAll() }
        Result.success()
    }

    private suspend fun visitAll() {
        val now = System.currentTimeMillis()
        val hours = if (inputData.getBoolean(NOW, false)) 0.0 else app.watch.everyHours * 0.8
        val gate = Semaphore(PARALLEL)
        val news = ConcurrentLinkedQueue<News>()
        try {
            coroutineScope {
                for (feed in app.watch.due(now, (hours * 3_600_000).toLong())) {
                    launch { gate.withPermit { visit(feed, now)?.let(news::add) } }
                }
            }
        } finally {
            // Also when the system cuts the work short: what was found is announced, the rest waits for its turn.
            save()
            announce(news.toList())
        }
        // Downloads are handed over on their own thread, and the process may be gone soon after this returns.
        if (news.any { it.feed.autoDownload > 0 }) suspendCoroutine { app.downloads.settle { it.resume(Unit) } }
    }

    private fun announce(news: List<News>) {
        if (news.isEmpty()) return
        Hub.tell { onFeedsUpdated(news.map { it.feed.podcastId }) }
        QuestNotifications.post(app, news.filter { it.feed.notify }.map { it.feed to it.episodes })
    }

    private fun visit(feed: WatchedFeed, now: Long): News? = try {
        check(feed, now)
    } catch (e: Exception) {
        // One odd feed must not keep the others from being visited.
        Log.i(TAG, "Skipping ${feed.feedUrl}: $e")
        app.watch.change(feed.podcastId) { it.copy(checkedAt = now) }
        null
    }

    private fun check(feed: WatchedFeed, now: Long): News? {
        val validators = buildMap {
            feed.etag?.let { put("If-None-Match", it) }
            feed.lastModified?.let { put("If-Modified-Since", it) }
        }
        app.http.get(feed.feedUrl, validators).use { reply ->
            if (!reply.ok) {
                app.watch.change(feed.podcastId) { it.copy(checkedAt = now) }
                return null
            }
            val text = XmlText.reader(reply.body(MAX_BYTES), reply.header("Content-Type"))
            // An episode pinned to the top with a date in the future would hide all others; go by the last visit then.
            val known = if (feed.latestAt > now + FeedScanner.MAX_AHEAD_MS) feed.checkedAt else feed.latestAt
            val result = FeedScanner.scan(text, known, now)
            val latestAt = maxOf(feed.latestAt, result.items.maxOfOrNull { it.publishedAt } ?: 0)
            // Without a known episode everything looks new; remember where the feed stands and report from there on.
            val fresh = if (feed.latestAt > 0) result.items else emptyList()
            app.watch.change(feed.podcastId, gained = fresh.isNotEmpty()) {
                it.copy(
                    latestAt = maxOf(latestAt, it.latestAt),
                    etag = if (result.complete) reply.header("ETag") else it.etag,
                    lastModified = if (result.complete) reply.header("Last-Modified") else it.lastModified,
                    checkedAt = now,
                )
            }
            if (fresh.isEmpty()) return null
            save()
            for (episode in fresh.take(feed.autoDownload)) {
                val id = EpisodeId.of(feed.podcastId, episode.guid)
                app.downloads.enqueue(listOf(Downloads.Order(id, episode.url, episode.title, feed.title)), app.watch.wifiOnly)
            }
            return News(feed, fresh)
        }
    }

    private fun save() = try {
        app.watch.save()
    } catch (e: IOException) {
        Log.w(TAG, "Cannot save the watchlist", e)
    }

    companion object {
        private const val TAG = "JaskierFeeds"
        private const val REGULAR = "feeds"
        private const val SOON = "feeds-now"
        private const val NOW = "now"
        private const val PARALLEL = 4
        private const val MAX_BYTES = 40L * 1024 * 1024
        private const val MIN_MINUTES = 15L

        private val round = Mutex()

        /** Schedules regular visits. Calling it again does not restart the running interval. */
        fun schedule(context: Context, everyHours: Double, wifiOnly: Boolean, anything: Boolean) {
            val work = WorkManager.getInstance(context)
            if (!anything || everyHours <= 0) {
                work.cancelUniqueWork(REGULAR)
                return
            }
            val minutes = (everyHours * 60).toLong().coerceAtLeast(MIN_MINUTES)
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(if (wifiOnly) NetworkType.UNMETERED else NetworkType.CONNECTED)
                .setRequiresBatteryNotLow(true)
                .build()
            val request = PeriodicWorkRequestBuilder<FeedWorker>(minutes, TimeUnit.MINUTES)
                .setConstraints(constraints)
                .build()
            work.enqueueUniquePeriodicWork(REGULAR, ExistingPeriodicWorkPolicy.UPDATE, request)
        }

        /** Visits every feed as soon as there is a connection, however recent the last visit was. */
        fun runNow(context: Context) {
            val constraints = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()
            val request = OneTimeWorkRequestBuilder<FeedWorker>()
                .setConstraints(constraints)
                .setInputData(workDataOf(NOW to true))
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork(SOON, ExistingWorkPolicy.KEEP, request)
        }
    }
}
