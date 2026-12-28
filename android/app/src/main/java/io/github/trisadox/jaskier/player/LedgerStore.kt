package io.github.trisadox.jaskier.player

import io.github.trisadox.jaskier.util.AtomicText
import java.io.IOException

/** The [Ledger] and its file. */
class LedgerStore(private val file: AtomicText) {
    private val ledger = Ledger.parse(file.read())
    private var saved: String? = null

    fun listen(track: Track, until: Long, seconds: Double, content: Double) =
        ledger.listen(track.id, track.podcastId, until, seconds, content)

    fun note(track: Track, position: Double, duration: Double, completed: Boolean, at: Long) =
        ledger.note(Ledger.Position(track.id, track.podcastId, position, duration, completed, at))

    fun latest(trackId: String): Ledger.Position? = ledger.latest(trackId)

    /**
     * Fails when the frozen slices cannot be stored: handing them out regardless would count the same listening twice
     * under different ids if the app died before the next successful save.
     */
    @Throws(IOException::class)
    fun read(): Ledger.Batch = ledger.read().also { save() }

    @Throws(IOException::class)
    fun ack(token: String) {
        ledger.ack(token)
        save()
    }

    @Synchronized
    @Throws(IOException::class)
    fun save() {
        val text = ledger.toJson().toString()
        if (text == saved) return
        file.write(text)
        saved = text
    }
}
