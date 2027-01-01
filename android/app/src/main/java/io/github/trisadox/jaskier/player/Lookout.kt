package io.github.trisadox.jaskier.player

import android.util.Log
import androidx.media3.common.C
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.TransferListener
import java.io.File
import java.io.IOException
import kotlin.math.max

/**
 * Reads along while an episode is loaded, and tells the player which parts of the file are not the episode and where
 * its story ends. Reading happens on the loading thread; what is known may be asked from anywhere.
 */
internal class Lookout(private val track: Track) {
    /** What is known so far. All times are the player's, in seconds. */
    class Report(
        val adverts: List<Scout.Span> = emptyList(),
        /** Where the scribe heard the makers begin to speak about their show. */
        val credits: Double? = null,
        /** Where the show's own recording ends and only adverts follow, once the end of the file was read. */
        val end: Double? = null,
        private val sure: List<Scout.Span> = emptyList(),
    ) {
        /** Whether it is clear if there is an advert at [position]. */
        fun knows(position: Double): Boolean = sure.any { position >= it.from && position < it.to }

        fun advertAt(position: Double): Scout.Span? = adverts.find { position >= it.from - EARLY && position < it.to - EARLY }

        /** The start of the next advert after [position]. */
        fun nextAfter(position: Double): Double? = adverts.map { it.from }.filter { it > position }.minOrNull()
    }

    /** A part of the file that was read without a gap. */
    private class Stretch(val from: Long, first: Long, pace: Double) {
        val scout = Scout(from, first, pace)
        var next = from
        var verdict = Scout.Verdict(emptyList(), 0.0)
        var judgedAt = from
        var credits: Double? = null
    }

    @Volatile var report = Report()
        private set

    /** Called on the loading thread after every change. */
    @Volatile var onChange: () -> Unit = {}

    /** When somebody first waited for an answer, on the clock of elapsed time; 0 before. */
    @Volatile var askedAt = 0L

    private val stretches = ArrayList<Stretch>()
    private var size = 0L

    /** The part that the player loads at the moment, and the position it has come to. */
    private var current: Stretch? = null
    private var reached = -1L

    /**
     * Where the player last jumped to. It works out the time there from the position in the file, and counts on from
     * that. In some files this is seconds away from the time that somebody gets who listens from the start.
     */
    private var bearing = 0L

    /** Not an MP3 file. */
    private var foreign = false

    /** Lets this lookout see everything that is read from [source]. */
    fun on(source: DataSource): DataSource = Tap(source, false)

    /** Lets it know where the player reads in a file that it studies by itself. */
    fun beside(source: DataSource): DataSource = Tap(source, true)

    /** Reads a downloaded file from start to end, so that everything is known soon. Takes a moment. */
    fun study(file: File) {
        try {
            val stretch = synchronized(this) {
                size = file.length()
                stretchAt(0)
            }
            val chunk = ByteArray(CHUNK)
            file.inputStream().use { input ->
                while (true) {
                    val count = input.read(chunk)
                    if (count < 0) break
                    read(stretch, stretch.next, chunk, 0, count, BIG_CHUNK)
                }
            }
            finish(stretch)
        } catch (e: IOException) {
            Log.w(TAG, "Cannot read $file", e)
        }
    }

    /** The player begins to load at [position]. */
    @Synchronized
    fun begin(position: Long, length: Long, studied: Boolean) {
        if (length >= 0) size = position + length
        // After a broken connection it goes on about where it stopped. Everything else is a jump.
        val jumped = position !in reached - RETAKEN..reached
        reached = position
        if (!studied) current = stretchAt(position)
        if (jumped && position != bearing) {
            bearing = position
            publish()
        }
    }

    /** It has loaded [count] bytes more. */
    @Synchronized
    fun take(bytes: ByteArray, offset: Int, count: Int) {
        current?.let { read(it, reached, bytes, offset, count, CHUNK) }
        reached += count
    }

    /** There is nothing left to load. */
    @Synchronized
    fun over() {
        if (size == 0L || reached >= size) current?.let(::finish)
    }

    private fun stretchAt(position: Long): Stretch {
        stretches.find { position in it.from..it.next }?.let { return it }
        val known = stretches.find { it.scout.start >= 0 }?.scout
        val stretch = Stretch(position, known?.start ?: -1, known?.pace ?: 0.0)
        stretch.scout.watcher = Scout.Watcher { at, print, _ -> if (print == track.creditsPrint) heardCredits(stretch, at) }
        stretches += stretch
        return stretch
    }

    @Synchronized
    private fun read(stretch: Stretch, position: Long, bytes: ByteArray, offset: Int, count: Int, step: Int) {
        if (position == 0L && count >= 8) foreign = SIGNATURES.any { (at, text) -> String(bytes, offset + at, 4, Charsets.ISO_8859_1) == text }
        if (foreign) {
            // Nothing is ever stitched into anything but MP3.
            if (report !== NOTHING_TO_SAY) report = NOTHING_TO_SAY.also { onChange() }
            return
        }
        // After a jump back some of it is known already.
        val known = (stretch.next - position).coerceIn(0, count.toLong()).toInt()
        if (known == count) return
        stretch.scout.feed(bytes, offset + known, count - known)
        stretch.next = position + count
        if (stretch.next - stretch.judgedAt >= step) judge(stretch)
    }

    @Synchronized
    private fun finish(stretch: Stretch) {
        if (foreign || stretch.scout.ended) return
        stretch.scout.end()
        judge(stretch)
    }

    /** The same few frames could turn up elsewhere, so they only count about as far from the end as the scribe says. */
    private fun heardCredits(stretch: Stretch, at: Double) {
        val length = stretch.scout.length(size)
        if (length > 0 && length - at !in track.creditsLength - 3..track.creditsLength + LONGEST_BREAKS) return
        stretch.credits = at
    }

    private fun judge(stretch: Stretch) {
        stretch.judgedAt = stretch.next
        stretch.verdict = stretch.scout.judge(track.told, size)
        publish()
    }

    /** What the player's time is ahead of the time within a stretch. */
    private fun ahead(stretch: Stretch): Double {
        val scout = stretch.scout
        if (bearing <= stretch.from) return 0.0
        val at = scout.timeAt(bearing) ?: return 0.0
        return (bearing - scout.start) / scout.pace - at
    }

    private fun publish() {
        // What is being loaded has the say over all that it covers. The rest adds what it knows about other places.
        val here = current ?: stretches.firstOrNull() ?: return
        val adverts = here.verdict.inserts.map { it.after(ahead(here)) }.toMutableList()
        val from = here.scout.began + ahead(here)
        val to = here.scout.seconds + ahead(here)
        for (stretch in stretches) {
            if (stretch !== here) stretch.verdict.inserts.map { it.after(ahead(stretch)) }.filterTo(adverts) { it.to <= from || it.from >= to }
        }
        val whole = adverts.sortedBy { it.from }.fold(emptyList<Scout.Span>()) { all, span ->
            val before = all.lastOrNull()
            if (before == null || span.from > before.to + 0.05) all + span
            else all.dropLast(1) + Scout.Span(before.from, max(before.to, span.to))
        }
        val last = stretches.find { it.scout.ended }?.let { it.scout.seconds + ahead(it) }
        val before = report
        val now = Report(
            adverts = whole,
            credits = (listOf(here) + stretches).firstNotNullOfOrNull { s -> s.credits?.plus(ahead(s)) },
            end = last?.let { end -> whole.lastOrNull()?.takeIf { it.to > end - 1.5 }?.from ?: end },
            sure = stretches.map { Scout.Span(if (it.from == 0L) 0.0 else it.scout.began, it.verdict.settled).after(ahead(it)) },
        )
        report = now
        val news = now.adverts != before.adverts || now.credits != before.credits || now.end != before.end
        if (news || askedAt > 0) onChange()
    }

    private fun Scout.Span.after(seconds: Double) = if (seconds == 0.0) this else Scout.Span(from + seconds, to + seconds)

    private inner class Tap(private val source: DataSource, private val studied: Boolean) : DataSource {
        override fun open(dataSpec: DataSpec): Long {
            val length = source.open(dataSpec)
            begin(dataSpec.position, length, studied)
            return length
        }

        override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
            val count = source.read(buffer, offset, length)
            if (count > 0) take(buffer, offset, count) else if (count == C.RESULT_END_OF_INPUT) over()
            return count
        }

        override fun addTransferListener(transferListener: TransferListener) = source.addTransferListener(transferListener)
        override fun getUri() = source.uri
        override fun getResponseHeaders(): Map<String, List<String>> = source.responseHeaders
        override fun close() = source.close()
    }

    private companion object {
        const val TAG = "JaskierLookout"
        const val CHUNK = 128 * 1024
        const val BIG_CHUNK = 2 * 1024 * 1024

        /** What a player had looked at, but not used, is loaded again after a broken connection. */
        const val RETAKEN = 64 * 1024
        val SIGNATURES = listOf(4 to "ftyp", 0 to "OggS", 0 to "fLaC", 0 to "RIFF")
        val NOTHING_TO_SAY = Report(sure = listOf(Scout.Span(0.0, Double.POSITIVE_INFINITY)))

        /** An advert counts as reached this many seconds before it is, because skipping takes a moment. */
        const val EARLY = 0.03

        /** Adverts that may follow the credits, in seconds. */
        const val LONGEST_BREAKS = 900.0
    }
}