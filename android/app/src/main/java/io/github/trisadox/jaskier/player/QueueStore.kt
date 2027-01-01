package io.github.trisadox.jaskier.player

import io.github.trisadox.jaskier.util.AtomicText
import io.github.trisadox.jaskier.util.list
import io.github.trisadox.jaskier.util.number
import io.github.trisadox.jaskier.util.parseJson
import io.github.trisadox.jaskier.util.toJsonArray
import java.io.IOException
import java.util.concurrent.Executor
import org.json.JSONObject

/** The queue as it was last heard, so that playback can go on after the app was closed or the phone restarted. */
class QueueStore(private val file: AtomicText, private val disk: Executor) {
    /** [position] of the track at [index] in seconds, as of [at] (epoch ms). */
    data class Saved(val tracks: List<Track>, val index: Int, val position: Double, val at: Long) {
        val current: Track get() = tracks[index]
    }

    private var known = false
    private var saved: Saved? = null

    /** Null when there is nothing to go on with. */
    @Synchronized
    fun load(): Saved? {
        if (!known) {
            saved = parse(file.read())
            known = true
        }
        return saved
    }

    @Synchronized
    fun save(next: Saved?) {
        if (known && next == saved) return
        saved = next
        known = true
        disk.execute {
            try {
                if (next == null) file.delete() else file.write(format(next))
            } catch (_: IOException) {
                // Resuming after a restart is a convenience; the queue itself is still in memory.
            }
        }
    }

    private fun parse(text: String?): Saved? {
        val json = parseJson(text) ?: return null
        val tracks = json.list("tracks").mapNotNull(Track::from)
        val index = json.optInt("index")
        if (index !in tracks.indices) return null
        return Saved(tracks, index, json.number("position"), json.optLong("at"))
    }

    private fun format(saved: Saved) = JSONObject()
        .put("index", saved.index)
        .put("position", saved.position)
        .put("at", saved.at)
        .put("tracks", saved.tracks.toJsonArray(Track::toJson))
        .toString()
}

/** Where to go on in a saved queue: listening that was recorded after the queue was saved knows better. */
internal fun QueueStore.Saved.resumeAt(heard: Ledger.Position?): Double =
    if (heard != null && !heard.completed && heard.at > at) heard.position else position

/** What the UI sees while no player is running: the saved queue, paused where it would go on. */
internal fun QueueStore.Saved.state(heard: Ledger.Position?) = PlayerState(
    trackId = current.id,
    index = index,
    position = resumeAt(heard),
    duration = current.duration,
    speed = current.speed,
    trimSilence = current.trimSilence,
    volume = current.volume,
)
