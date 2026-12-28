package io.github.trisadox.jaskier.player

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ListeningTest {
    private val a = Track("a", "pod", "https://example.com/a.mp3")
    private val b = Track("b", "pod", "https://example.com/b.mp3")
    private val heard = mutableMapOf<String, Pair<Double, Double>>()
    private val meter = ListeningMeter { track, seconds, content ->
        val (s, c) = heard[track.id] ?: (0.0 to 0.0)
        heard[track.id] = s + seconds to c + content
    }

    private fun assertHeard(track: Track, seconds: Double, content: Double) {
        val (s, c) = heard[track.id] ?: (0.0 to 0.0)
        assertEquals("seconds", seconds, s, 0.001)
        assertEquals("content", content, c, 0.001)
    }

    @Test
    fun `counts wall clock and content separately when speeding`() {
        meter.speed = 2f
        meter.start(a, 0, 60_000)
        meter.sample(1_000, 62_000)
        meter.stop(1_500, 63_000)
        meter.sample(9_000, 90_000)

        assertHeard(a, 1.5, 3.0)
    }

    @Test
    fun `seeks in either direction are never content`() {
        meter.start(a, 0, 0)
        meter.jump(1_000, 1_000, 600_000, a)
        meter.jump(2_000, 601_000, 5_000, a)
        meter.stop(3_000, 6_000)

        assertHeard(a, 3.0, 3.0)
    }

    @Test
    fun `a transition books the rest of the old track and continues with the new one`() {
        meter.start(a, 0, 99_000)
        meter.jump(1_000, 100_000, 30_000, b)
        meter.stop(3_000, 32_000)

        assertHeard(a, 1.0, 1.0)
        assertHeard(b, 2.0, 2.0)
    }

    @Test
    fun `standing still or being frozen is not listening`() {
        meter.start(a, 0, 0)
        for (now in 1_000L..10_000L step 1_000) meter.sample(now, 0)
        assertHeard(a, 0.0, 0.0)

        meter.start(a, 20_000, 0)
        meter.sample(3_620_000, 500)
        assertTrue(heard.getValue("a").first <= 1.5)
    }

    @Test
    fun `positions that are refreshed late do not lose time`() {
        meter.start(a, 0, 0)
        meter.sample(1_000, 0)
        meter.sample(2_000, 2_000)

        assertHeard(a, 2.0, 2.0)
    }

    @Test
    fun `starts at the resume point or past the intro, and starts over beyond the end`() {
        val track = a.copy(skipIntro = 30.0, skipOutro = 60.0)
        assertEquals(30.0, track.start, 0.0)
        assertEquals(500.0, track.copy(startAt = 500.0).startWithin(3_600.0), 0.0)
        assertEquals(30.0, track.copy(startAt = 3_539.5).startWithin(3_600.0), 0.0)
        assertEquals(0.0, track.startWithin(25.0), 0.0)
    }

    @Test
    fun `a saved queue goes on from the newest place known`() {
        val saved = QueueStore.Saved(listOf(a), 0, position = 100.0, at = 1_000)
        fun heard(position: Double, at: Long, completed: Boolean = false) =
            Ledger.Position("a", "pod", position, 3_600.0, completed, at)

        assertEquals(100.0, saved.resumeAt(null), 0.0)
        assertEquals(130.0, saved.resumeAt(heard(130.0, at = 2_000)), 0.0)
        assertEquals(100.0, saved.resumeAt(heard(50.0, at = 500)), 0.0)
        assertEquals(100.0, saved.resumeAt(heard(3_600.0, at = 2_000, completed = true)), 0.0)
    }

    @Test
    fun `the outro ends an episode unless it would swallow it`() {
        val track = a.copy(skipIntro = 30.0, skipOutro = 60.0)
        assertEquals(3_540.0, track.endOf(3_600.0), 0.0)
        assertEquals(80.0, track.endOf(80.0), 0.0)
        assertEquals(3_600.0, a.endOf(3_600.0), 0.0)
    }

    @Test
    fun `sleeping by time fades out at the end`() {
        val sleep = SleepTimer()
        sleep.afterMinutes(1.0, now = 5_000, epoch = 1_000_000)
        assertEquals(SleepTimer.Time(1_060_000, 65_000), sleep.mode(50_000))
        assertEquals(1f, sleep.volume(50_000), 0f)
        assertEquals(0.5f, sleep.volume(61_000), 0.001f)
        assertFalse(sleep.isOver(64_999))

        // The phone may fall asleep during a pause and only look at the clock again much later.
        assertTrue(sleep.isOver(70_000))
        assertEquals(0f, sleep.volume(70_000), 0f)
        assertEquals(SleepTimer.Off, sleep.mode(70_000))
    }

    @Test
    fun `sleeping by episodes counts endings`() {
        val sleep = SleepTimer()
        sleep.afterEpisodes(2)
        assertFalse(sleep.lastEpisode)
        assertFalse(sleep.episodeEnded())
        assertTrue(sleep.lastEpisode)
        assertTrue(sleep.episodeEnded())
        assertEquals(SleepTimer.Off, sleep.mode(0))
        assertFalse(sleep.episodeEnded())
    }
}
