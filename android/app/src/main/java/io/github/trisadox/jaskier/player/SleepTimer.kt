package io.github.trisadox.jaskier.player

/** Decides when to stop for the night. `now` is a monotonic clock in milliseconds. */
class SleepTimer {
    sealed interface Mode
    data object Off : Mode

    /** [endsAt] is what the UI shows (epoch); [deadline] is the same moment on the monotonic clock. */
    data class Time(val endsAt: Long, val deadline: Long) : Mode
    data class Episodes(val left: Int) : Mode

    private var mode: Mode = Off

    /** The current episode is the last one: playback has to stop when it ends. */
    val lastEpisode: Boolean get() = (mode as? Episodes)?.left == 1

    /** What the listener sees. */
    fun mode(now: Long): Mode = if (isOver(now)) Off else mode

    /** Time is up. This can go unnoticed for hours when the phone itself falls asleep during a pause. */
    fun isOver(now: Long): Boolean = (remaining(now) ?: 1) <= 0

    fun afterMinutes(minutes: Double, now: Long, epoch: Long) {
        val millis = (minutes * 60_000).toLong()
        mode = if (millis > 0) Time(epoch + millis, now + millis) else Off
    }

    fun afterEpisodes(count: Int) {
        mode = if (count > 0) Episodes(count) else Off
    }

    fun cancel() {
        mode = Off
    }

    /** Milliseconds until time is up, or null when no clock is running. */
    fun remaining(now: Long): Long? = (mode as? Time)?.let { it.deadline - now }

    /** Playback volume right now: 1 until the last seconds, then fading to 0. */
    fun volume(now: Long): Float = remaining(now)?.let { (it.toFloat() / FADE_MS).coerceIn(0f, 1f) } ?: 1f

    /** Call when an episode has ended; true when that was the last one the timer allows. */
    fun episodeEnded(): Boolean {
        val left = (mode as? Episodes)?.left ?: return false
        mode = if (left > 1) Episodes(left - 1) else Off
        return left <= 1
    }

    companion object {
        const val FADE_MS = 8_000L
    }
}
