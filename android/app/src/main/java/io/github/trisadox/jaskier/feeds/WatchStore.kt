package io.github.trisadox.jaskier.feeds

import io.github.trisadox.jaskier.util.AtomicText
import io.github.trisadox.jaskier.util.list
import io.github.trisadox.jaskier.util.number
import io.github.trisadox.jaskier.util.parseJson
import io.github.trisadox.jaskier.util.text
import io.github.trisadox.jaskier.util.toJsonArray
import java.io.IOException
import org.json.JSONArray
import org.json.JSONObject

/** `WatchedFeed` in src/player/native.ts, plus what the last visit to the server left behind. */
data class WatchedFeed(
    val podcastId: String,
    val feedUrl: String,
    val title: String,
    val artwork: String,
    val latestAt: Long,
    val notify: Boolean,
    val autoDownload: Int,
    val etag: String? = null,
    val lastModified: String? = null,
    val checkedAt: Long = 0,
) {
    fun toJson(): JSONObject = JSONObject()
        .put("podcastId", podcastId)
        .put("feedUrl", feedUrl)
        .put("title", title)
        .put("artwork", artwork)
        .put("latestAt", latestAt)
        .put("notify", notify)
        .put("autoDownload", autoDownload)
        .putOpt("etag", etag)
        .putOpt("lastModified", lastModified)
        .put("checkedAt", checkedAt)

    companion object {
        fun from(json: JSONObject) = WatchedFeed(
            podcastId = json.text("podcastId"),
            feedUrl = json.text("feedUrl"),
            title = json.text("title"),
            artwork = json.text("artwork"),
            latestAt = json.number("latestAt").toLong(),
            notify = json.optBoolean("notify"),
            autoDownload = json.optInt("autoDownload"),
            etag = json.text("etag").ifEmpty { null },
            lastModified = json.text("lastModified").ifEmpty { null },
            checkedAt = json.optLong("checkedAt"),
        )
    }
}

/** The feeds to look after, how often, and which podcasts gained episodes that the UI has not fetched yet. */
class WatchStore(private val file: AtomicText) {
    private val feeds = LinkedHashMap<String, WatchedFeed>()
    private val updated = LinkedHashSet<String>()

    var everyHours = 0.0
        private set
    var wifiOnly = false
        private set

    init {
        parseJson(file.read())?.let { json ->
            everyHours = json.number("everyHours")
            wifiOnly = json.optBoolean("wifiOnly")
            json.list("feeds").map(WatchedFeed::from).associateByTo(feeds) { it.podcastId }
            json.optJSONArray("updated")?.let { ids -> (0 until ids.length()).mapTo(updated, ids::getString) }
        }
    }

    /**
     * Replaces the list. A feed that was watched before keeps its validators, and the newer of the two dates: episodes
     * that were already announced while the UI was away must not be announced again.
     */
    @Synchronized
    @Throws(IOException::class)
    fun set(next: List<WatchedFeed>, everyHours: Double, wifiOnly: Boolean, now: Long) {
        val merged = next.filter { it.podcastId.isNotEmpty() && it.feedUrl.isNotEmpty() }.map { feed ->
            val old = feeds[feed.podcastId]?.takeIf { it.feedUrl == feed.feedUrl }
            if (old == null) {
                feed.copy(checkedAt = now)
            } else {
                feed.copy(
                    latestAt = maxOf(feed.latestAt, old.latestAt),
                    etag = old.etag,
                    lastModified = old.lastModified,
                    checkedAt = old.checkedAt,
                )
            }
        }
        feeds.clear()
        merged.associateByTo(feeds) { it.podcastId }
        updated.retainAll(feeds.keys)
        this.everyHours = everyHours
        this.wifiOnly = wifiOnly
        save()
    }

    /** Feeds whose last visit is at least [age] milliseconds ago, the most neglected first. */
    @Synchronized
    fun due(now: Long, age: Long): List<WatchedFeed> =
        feeds.values.filter { now - it.checkedAt >= age || it.checkedAt > now }.sortedBy { it.checkedAt }

    /** Applies [change] to a feed that is still being watched. */
    @Synchronized
    fun change(podcastId: String, gained: Boolean = false, change: (WatchedFeed) -> WatchedFeed) {
        val feed = feeds[podcastId] ?: return
        feeds[podcastId] = change(feed)
        if (gained) updated += podcastId
    }

    @Synchronized
    @Throws(IOException::class)
    fun takeUpdated(): List<String> {
        val ids = updated.toList()
        if (ids.isNotEmpty()) {
            updated.clear()
            save()
        }
        return ids
    }

    @Synchronized
    @Throws(IOException::class)
    fun save() = file.write(
        JSONObject()
            .put("everyHours", everyHours)
            .put("wifiOnly", wifiOnly)
            .put("feeds", feeds.values.toJsonArray(WatchedFeed::toJson))
            .put("updated", JSONArray(updated))
            .toString(),
    )
}
