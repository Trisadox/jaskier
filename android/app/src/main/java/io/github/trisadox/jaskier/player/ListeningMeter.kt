package io.github.trisadox.jaskier.player

import kotlin.math.min

/**
 * Turns player callbacks into honest listening time: wall-clock seconds while sound is playing, and the seconds of
 * audio consumed, measured from the playback position. Seeks move the position without counting; silence that the
 * player trims counts as consumed.
 *
 * `now` is a monotonic clock in milliseconds.
 */
class ListeningMeter(private val record: (track: Track, seconds: Double, content: Double) -> Unit) {
    var speed = 1f

    private var track: Track? = null
    private var since = 0L
    private var position = 0L

    fun start(track: Track?, now: Long, position: Long) {
        this.track = track
        this.since = now
        this.position = position
    }

    /** Books everything heard since the previous call. */
    fun sample(now: Long, position: Long) {
        val track = track ?: return
        val elapsed = now - since
        val consumed = position - this.position
        if (consumed <= 0) {
            // The position is refreshed in steps, so wait for the next one. A longer standstill was not listening.
            if (elapsed > STALL_MS) since = now
            return
        }
        // Time cannot have passed much faster than the audio did, e.g. when the process was frozen in between.
        val seconds = min(elapsed / 1000.0, consumed / 1000.0 / speed + 1)
        since = now
        this.position = position
        if (seconds > 0) record(track, seconds, consumed / 1000.0)
    }

    /** The position moved from [from] to [to] without being played, possibly into another track. */
    fun jump(now: Long, from: Long, to: Long, into: Track?) {
        if (track == null) return
        sample(now, from)
        start(into, now, to)
    }

    fun stop(now: Long, position: Long) {
        sample(now, position)
        track = null
    }

    private companion object {
        const val STALL_MS = 3_000L
    }
}
