package io.github.trisadox.jaskier.player

import java.io.ByteArrayOutputStream
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class LookoutTest {
    /** Its frames are all a little shorter than the bit rate says, which adds up to seconds. */
    private val show = Forge.forge("show", 30_000, "never")
    private val advert = Forge.forge("ad", 1_150)
    private val frames = show.take(15_000) + advert + show.drop(15_000)
    private val file = ByteArrayOutputStream().apply { frames.forEach(::write) }.toByteArray()
    private fun position(frame: Int) = frames.take(frame).sumOf { it.size }
    private fun seconds(frames: Int) = frames * 1152 / 44100.0

    private fun Lookout.load(from: Int, to: Int = file.size) {
        begin(from.toLong(), (file.size - from).toLong(), studied = false)
        for (i in from until to step 50_000) take(file, i, minOf(50_000, to - i))
        over()
    }

    private fun Lookout.found() = report.adverts.map { "%.1f-%.1f".format(it.from, it.to) }
    private fun span(from: Double, to: Double) = listOf("%.1f-%.1f".format(from, to))

    @Test
    fun `gives the times that the player has after a jump`() {
        val lookout = Lookout(Track("one", "show", "https://example.com/one.mp3"))
        lookout.load(0)
        assertEquals(span(seconds(15_000), seconds(16_150)), lookout.found())

        // The player finds the frame by the bit rate, and counts on from there.
        val jump = position(12_000)
        val from = jump / 16_000.0 + seconds(3_000)
        lookout.begin(jump.toLong(), (file.size - jump).toLong(), studied = false)
        assertTrue(seconds(15_000) - from > 0.7)
        assertEquals(span(from, from + seconds(1_150)), lookout.found())

        // Loading what was lost with a connection is no jump.
        lookout.take(file, jump, 200_000)
        lookout.begin(jump + 195_000L, (file.size - jump - 195_000).toLong(), studied = false)
        assertEquals(span(from, from + seconds(1_150)), lookout.found())
    }

    @Test
    fun `learns of an advert once, although two parts that were loaded overlap`() {
        val lookout = Lookout(Track("one", "show", "https://example.com/one.mp3"))
        lookout.load(0, position(2_000))
        lookout.load(position(14_000))
        lookout.load(position(3_000))
        val from = position(3_000) / 16_000.0 + seconds(12_000)
        assertEquals(span(from, from + seconds(1_150)), lookout.found())
    }
}
