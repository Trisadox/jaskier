package io.github.trisadox.jaskier.player

import io.github.trisadox.jaskier.util.list
import io.github.trisadox.jaskier.util.number
import io.github.trisadox.jaskier.util.parseJson
import io.github.trisadox.jaskier.util.rounded
import io.github.trisadox.jaskier.util.text
import io.github.trisadox.jaskier.util.toJsonArray
import java.time.Instant
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import java.util.UUID
import org.json.JSONObject

/**
 * Listening that the web UI has not collected yet, and the last position of every track.
 *
 * New listening accumulates in *open* buckets, one per local day, hour and track. Reading freezes them: a frozen slice
 * gets an id that is never reused and an amount that never changes, so the UI can apply it exactly once however often
 * it is handed out. Listening after a read opens new buckets. A token holds the counters at the time of the read, and
 * acknowledging it drops everything numbered up to there: precisely what that read returned, nothing newer.
 *
 * Thread-safe, and free of Android so the rules can be tested anywhere; [LedgerStore] adds the file.
 */
class Ledger private constructor(private val id: String) {
    data class Slice(
        val id: String,
        val trackId: String,
        val podcastId: String,
        val day: String,
        val hour: Int,
        val seconds: Double,
        val content: Double,
    )

    data class Position(
        val trackId: String,
        val podcastId: String,
        val position: Double,
        val duration: Double,
        val completed: Boolean,
        val at: Long,
    )

    class Batch(val token: String, val slices: List<Slice>, val positions: List<Position>)

    private data class Key(val day: String, val hour: Int, val trackId: String)
    private class Bucket(val podcastId: String, var seconds: Double = 0.0, var content: Double = 0.0)
    private class Frozen(val number: Long, val slice: Slice)
    private class Noted(val revision: Long, val position: Position)

    private val open = LinkedHashMap<Key, Bucket>()
    private val frozen = ArrayList<Frozen>()

    /** The newest position per track, kept after it was acknowledged because playback resumes from it. */
    private val latest = LinkedHashMap<String, Noted>()

    /** Unacknowledged finishes, which must not be lost when the same track is started again before the UI wakes up. */
    private val finished = LinkedHashMap<String, Noted>()

    private var slices = 0L
    private var revision = 0L
    private var acknowledged = 0L

    /** Books [seconds] of listening that ended at [until] (epoch ms), split where the local hour changes. */
    @Synchronized
    fun listen(
        trackId: String,
        podcastId: String,
        until: Long,
        seconds: Double,
        content: Double,
        zone: ZoneId = ZoneId.systemDefault(),
    ) {
        var from = until - (seconds * 1000).toLong()
        var restSeconds = seconds
        var restContent = content
        while (true) {
            val local = Instant.ofEpochMilli(from).atZone(zone)
            val nextHour = local.truncatedTo(ChronoUnit.HOURS).plusHours(1).toInstant().toEpochMilli()
            val share = if (nextHour < until) (nextHour - from).toDouble() / (until - from) else 1.0
            val key = Key(local.toLocalDate().toString(), local.hour, trackId)
            open.getOrPut(key) { Bucket(podcastId) }.apply {
                this.seconds += restSeconds * share
                this.content += restContent * share
            }
            if (share == 1.0) return
            restSeconds *= 1 - share
            restContent *= 1 - share
            from = nextHour
        }
    }

    @Synchronized
    fun note(position: Position) {
        val noted = Noted(++revision, position)
        latest.remove(position.trackId)
        latest[position.trackId] = noted
        if (position.completed) finished[position.trackId] = noted
        if (latest.size > MAX_POSITIONS) {
            latest.values.firstOrNull { it.revision <= acknowledged }?.let { latest.remove(it.position.trackId) }
        }
    }

    @Synchronized
    fun latest(trackId: String): Position? = latest[trackId]?.position

    /** Everything not acknowledged yet. A finish comes before a later position of the same track. */
    @Synchronized
    fun read(): Batch {
        for ((key, bucket) in open) {
            val seconds = bucket.seconds.rounded()
            val content = bucket.content.rounded()
            if (seconds <= 0 && content <= 0) continue
            val number = ++slices
            val slice = Slice("$id-$number", key.trackId, bucket.podcastId, key.day, key.hour, seconds, content)
            frozen += Frozen(number, slice)
        }
        open.clear()
        val positions = (finished.values + latest.values)
            .filter { it.revision > acknowledged }
            .distinctBy { it.revision }
            .sortedBy { it.revision }
        return Batch("$id:$slices:$revision", frozen.map { it.slice }, positions.map { it.position })
    }

    /** Forgets what the read that returned [token] contained. Unknown tokens are ignored. */
    @Synchronized
    fun ack(token: String) {
        val parts = token.split(':')
        if (parts.size != 3 || parts[0] != id) return
        val slice = parts[1].toLongOrNull() ?: return
        val position = parts[2].toLongOrNull() ?: return
        frozen.removeAll { it.number <= slice }
        acknowledged = maxOf(acknowledged, position)
        finished.values.removeAll { it.revision <= acknowledged }
    }

    @Synchronized
    fun toJson(): JSONObject = JSONObject()
        .put("id", id)
        .put("slices", slices)
        .put("revision", revision)
        .put("acknowledged", acknowledged)
        .put("open", open.entries.toJsonArray { (key, bucket) ->
            JSONObject()
                .put("trackId", key.trackId)
                .put("podcastId", bucket.podcastId)
                .put("day", key.day)
                .put("hour", key.hour)
                .put("seconds", bucket.seconds)
                .put("content", bucket.content)
        })
        .put("frozen", frozen.toJsonArray { it.slice.toJson().put("number", it.number) })
        .put("finished", finished.values.toJsonArray { it.position.toJson().put("revision", it.revision) })
        .put("latest", latest.values.toJsonArray { it.position.toJson().put("revision", it.revision) })

    companion object {
        private const val MAX_POSITIONS = 100

        /** Restores a saved ledger. Anything unreadable starts a new one, whose ids cannot clash with the old. */
        fun parse(text: String?): Ledger {
            val json = parseJson(text)
            val id = json?.text("id").orEmpty()
            if (json == null || id.isEmpty()) return Ledger(UUID.randomUUID().toString().take(8))
            return Ledger(id).apply {
                slices = json.optLong("slices")
                revision = json.optLong("revision")
                acknowledged = json.optLong("acknowledged")
                json.list("open").forEach {
                    val key = Key(it.text("day"), it.optInt("hour"), it.text("trackId"))
                    open[key] = Bucket(it.text("podcastId"), it.number("seconds"), it.number("content"))
                }
                json.list("frozen").mapTo(frozen) { Frozen(it.optLong("number"), slice(it)) }
                json.list("finished").map(::noted).associateByTo(finished) { it.position.trackId }
                json.list("latest").map(::noted).associateByTo(latest) { it.position.trackId }
            }
        }

        private fun noted(json: JSONObject) = Noted(json.optLong("revision"), position(json))

        private fun slice(json: JSONObject) = Slice(
            id = json.text("id"),
            trackId = json.text("trackId"),
            podcastId = json.text("podcastId"),
            day = json.text("day"),
            hour = json.optInt("hour"),
            seconds = json.number("seconds"),
            content = json.number("content"),
        )

        private fun position(json: JSONObject) = Position(
            trackId = json.text("trackId"),
            podcastId = json.text("podcastId"),
            position = json.number("position"),
            duration = json.number("duration"),
            completed = json.optBoolean("completed"),
            at = json.optLong("at"),
        )
    }
}

/** `NativeSlice` in src/player/native.ts. */
internal fun Ledger.Slice.toJson(): JSONObject = JSONObject()
    .put("id", id)
    .put("trackId", trackId)
    .put("podcastId", podcastId)
    .put("day", day)
    .put("hour", hour)
    .put("seconds", seconds)
    .put("content", content)

/** `NativePosition` in src/player/native.ts. */
internal fun Ledger.Position.toJson(): JSONObject = JSONObject()
    .put("trackId", trackId)
    .put("podcastId", podcastId)
    .put("position", position.rounded())
    .put("duration", duration.rounded())
    .put("completed", completed)
    .put("at", at)
