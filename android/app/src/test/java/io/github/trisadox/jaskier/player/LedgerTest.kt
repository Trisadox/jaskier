package io.github.trisadox.jaskier.player

import io.github.trisadox.jaskier.util.AtomicText
import java.io.File
import java.io.IOException
import java.time.ZoneId
import java.time.ZonedDateTime
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class LedgerTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val warsaw = ZoneId.of("Europe/Warsaw")
    private val ledger = Ledger.parse(null)

    private fun at(text: String) = ZonedDateTime.parse(text).toInstant().toEpochMilli()

    private fun Ledger.hear(track: String, until: String, seconds: Double, content: Double = seconds) =
        listen(track, "pod", at(until), seconds, content, warsaw)

    private fun Ledger.reach(track: String, position: Double, completed: Boolean = false, at: Long = 0) =
        note(Ledger.Position(track, "pod", position, 100.0, completed, at))

    /** What a new process would find on disk. */
    private fun Ledger.reloaded() = Ledger.parse(toJson().toString())

    @Test
    fun `buckets by local day, hour and track`() {
        ledger.hear("a", "2026-12-28T22:10:00Z", 10.0, 15.0)
        ledger.hear("a", "2026-12-28T22:20:00Z", 5.0, 7.5)
        ledger.hear("b", "2026-12-28T22:21:00Z", 1.0)
        ledger.hear("a", "2026-12-28T23:10:00Z", 2.0)

        val slices = ledger.read().slices
        assertEquals(
            listOf("a 2026-12-28 23 15.0 22.5", "b 2026-12-28 23 1.0 1.0", "a 2026-12-29 0 2.0 2.0"),
            slices.map { "${it.trackId} ${it.day} ${it.hour} ${it.seconds} ${it.content}" },
        )
        assertEquals(3, slices.map { it.id }.toSet().size)
    }

    @Test
    fun `listening across midnight is split where the day changes`() {
        ledger.hear("a", "2026-12-28T23:00:02Z", 8.0, 16.0)

        assertEquals(
            listOf("2026-12-28 23 6.0 12.0", "2026-12-29 0 2.0 4.0"),
            ledger.read().slices.map { "${it.day} ${it.hour} ${it.seconds} ${it.content}" },
        )
    }

    @Test
    fun `reading again before the ack repeats frozen slices unchanged and adds new listening separately`() {
        ledger.hear("a", "2026-12-28T20:00:10Z", 10.0)
        val first = ledger.read()
        ledger.hear("a", "2026-12-28T20:00:14Z", 4.0)
        val second = ledger.read()

        assertEquals(first.slices.single(), second.slices[0])
        assertEquals(4.0, second.slices[1].seconds, 0.0)
        assertNotEquals(second.slices[0].id, second.slices[1].id)
    }

    @Test
    fun `an ack removes what its read returned and nothing recorded since`() {
        ledger.hear("a", "2026-12-28T20:00:10Z", 10.0)
        ledger.reach("a", 10.0)
        ledger.reach("b", 50.0)
        val first = ledger.read()
        ledger.hear("a", "2026-12-28T20:00:14Z", 4.0)
        ledger.reach("a", 14.0)
        val second = ledger.read()

        ledger.ack(first.token)
        val rest = ledger.read()
        assertEquals(listOf(second.slices[1]), rest.slices)
        assertEquals(listOf("a" to 14.0), rest.positions.map { it.trackId to it.position })

        ledger.ack(rest.token)
        ledger.ack(first.token)
        assertTrue(ledger.read().run { slices.isEmpty() && positions.isEmpty() })
        assertEquals("playback still resumes from it", 14.0, ledger.latest("a")?.position)
    }

    @Test
    fun `a crash between read and ack repeats the same ids and amounts`() {
        ledger.hear("a", "2026-12-28T20:00:10Z", 10.0)
        val before = ledger.read()

        val after = ledger.reloaded()
        after.hear("a", "2026-12-28T20:00:13Z", 3.0)
        val again = after.read()
        assertEquals(before.slices.single(), again.slices[0])
        assertEquals(2, again.slices.size)

        after.ack(before.token)
        assertEquals(listOf(again.slices[1]), after.reloaded().read().slices)
    }

    @Test
    fun `ids are never reused, even after everything was acknowledged or the file was lost`() {
        ledger.hear("a", "2026-12-28T20:00:10Z", 10.0)
        val first = ledger.read()
        ledger.ack(first.token)
        val restarted = ledger.reloaded()
        restarted.hear("a", "2026-12-28T20:00:10Z", 10.0)
        val lost = Ledger.parse("{ damaged")
        lost.hear("a", "2026-12-28T20:00:10Z", 10.0)

        val ids = listOf(first, restarted.read(), lost.read()).map { it.slices.single().id }
        assertEquals(3, ids.toSet().size)
        lost.ack(first.token)
        assertEquals("a token from another ledger is ignored", 1, lost.read().slices.size)
    }

    @Test
    fun `a finish survives a new listen of the same track until it is acknowledged`() {
        ledger.reach("a", 100.0, completed = true, at = 1)
        ledger.reach("a", 3.0, at = 2)

        val batch = ledger.reloaded().read()
        assertEquals(listOf(true to 100.0, false to 3.0), batch.positions.map { it.completed to it.position })
        ledger.ack(batch.token)
        assertTrue(ledger.read().positions.isEmpty())
        assertEquals(3.0, ledger.latest("a")?.position)
        assertNull(ledger.latest("b"))
    }

    @Test
    fun `a batch is only handed out once it is on disk`() {
        val file = File(folder.root, "ledger.json")
        val store = LedgerStore(AtomicText(file))
        store.listen(Track("a", "pod", "https://example.com/a.mp3"), at("2026-12-28T20:00:10Z"), 10.0, 10.0)
        val blocker = File(folder.root, "ledger.json.new").apply { mkdir() }
        assertThrows(IOException::class.java) { store.read() }

        blocker.delete()
        val batch = store.read()
        assertEquals(batch.slices, LedgerStore(AtomicText(file)).read().slices)
    }
}
