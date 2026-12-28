package io.github.trisadox.jaskier.downloads

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class FileNamesTest {
    @Test
    fun `episode ids are used as they are, with the type of the recording`() {
        assertEquals("917393e3-214ng2xt5fmco.mp3", FileNames.of("917393e3-214ng2xt5fmco", "https://x.org/a.MP3?x=1#t"))
        assertEquals("917393e3-214ng2xt5fmco", FileNames.of("917393e3-214ng2xt5fmco", "https://x.org/play.php?f=a.mp3"))
    }

    @Test
    fun `other ids become safe names that never collide`() {
        val ids = listOf("../../databases/x", "A", "a", "a/b", "a:b", "ż", ".", "", "x".repeat(300), "x".repeat(301))
        val names = ids.map { FileNames.of(it, "https://x.org/a.mp3") }

        assertEquals(ids.size, names.map { it.lowercase() }.toSet().size)
        for (name in names) assertTrue(name, Regex("[a-z0-9_-]{0,80}\\.mp3").matches(name))
        assertNotEquals(FileNames.of("a", ""), FileNames.of("A", ""))
    }
}
