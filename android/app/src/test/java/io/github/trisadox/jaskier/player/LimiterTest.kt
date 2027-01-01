package io.github.trisadox.jaskier.player

import java.nio.ShortBuffer
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.sin
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class LimiterTest {
    /** Seconds of a tone in two channels, as loud as [level] says at every moment. */
    private fun tone(seconds: Double, level: (Double) -> Double) = ShortArray((seconds * RATE).toInt() * 2) {
        val at = (it / 2) / RATE
        (level(at) * sin(2 * PI * 220 * at)).toInt().toShort()
    }

    private fun Limiter.amplify(sound: ShortArray): ShortArray {
        val output = ShortArray(sound.size)
        // A player hands over one frame at a time.
        for (from in sound.indices step 2304) {
            val count = minOf(2304, sound.size - from)
            amplify(ShortBuffer.wrap(sound, from, count).slice(), ShortBuffer.wrap(output, from, count).slice(), 2, RATE.toInt())
        }
        return output
    }

    private fun ShortArray.peak(from: Double, to: Double) =
        slice((from * RATE).toInt() * 2 until (to * RATE).toInt() * 2).maxOf { abs(it.toInt()) }

    @Test
    fun `lifts a whisper and holds back a shout`() {
        val sound = tone(4.0) { at -> if (at in 1.0..2.0) 30_000.0 else 3_000.0 }
        val loud = Limiter().apply { volume = 4f }.amplify(sound)
        assertEquals(12_000, loud.peak(0.2, 0.9), 200)
        // Nothing is cut off at the top, which would crackle.
        assertTrue(loud.peak(1.0, 2.0) in 29_000..32_000)
        assertEquals(12_000, loud.peak(3.2, 3.9), 200)
    }

    @Test
    fun `leaves the sound alone at normal volume`() {
        val sound = tone(0.5) { 20_000.0 }
        assertArrayEquals(sound, Limiter().amplify(sound))
    }

    private fun assertEquals(expected: Int, actual: Int, tolerance: Int) =
        assertEquals(expected.toDouble(), actual.toDouble(), tolerance.toDouble())

    private companion object {
        const val RATE = 44_100.0
    }
}
