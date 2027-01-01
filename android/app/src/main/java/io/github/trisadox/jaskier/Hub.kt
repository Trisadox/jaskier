package io.github.trisadox.jaskier

import io.github.trisadox.jaskier.downloads.Download
import io.github.trisadox.jaskier.player.PlayerState
import io.github.trisadox.jaskier.player.Track
import java.util.concurrent.CopyOnWriteArraySet

/** Tells the web UI, whenever one is alive, what happens in the background. Callable from any thread. */
object Hub {
    interface Listener {
        /** [tick] marks the regular progress report during playback, as opposed to a real change. */
        fun onState(state: PlayerState, tick: Boolean)
        fun onCompleted(track: Track)

        /** Something was left out: adverts, or the credits and all that follows them. Times are seconds. */
        fun onSkipped(track: Track, credits: Boolean, from: Double, to: Double)
        fun onDownload(download: Download)
        fun onFeedsUpdated(podcastIds: List<String>)
    }

    private val listeners = CopyOnWriteArraySet<Listener>()

    fun add(listener: Listener) {
        listeners += listener
    }

    fun remove(listener: Listener) {
        listeners -= listener
    }

    fun tell(news: Listener.() -> Unit) = listeners.forEach(news)
}
