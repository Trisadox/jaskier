package io.github.trisadox.jaskier.feeds

import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import io.github.trisadox.jaskier.util.AtomicText
import io.github.trisadox.jaskier.util.Http
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.time.Instant
import java.util.zip.GZIPOutputStream
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class FeedsTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val now = Instant.parse("2026-12-28T12:00:00Z").toEpochMilli()
    private val known = Instant.parse("2026-12-20T12:00:00Z").toEpochMilli()

    private var server: HttpServer? = null

    @After
    fun stopServer() {
        server?.stop(0)
    }

    private fun item(day: Int, guid: String? = "g$day", url: String? = "https://cdn.example.com/$day.mp3") = buildString {
        append("<item><title>Part $day</title>")
        if (guid != null) append("<guid isPermaLink=\"false\"> $guid\n</guid>")
        append("<pubDate>${if (day < 10) "0" else ""}$day Dec 2026 12:00:00 GMT</pubDate>")
        if (url != null) append("<enclosure url=\"$url\" type=\"audio/mpeg\" length=\"1\"/>")
        append("</item>")
    }

    private fun feed(vararg items: String) =
        "<?xml version=\"1.0\"?><rss><channel><title>Show</title>${items.joinToString("")}</channel></rss>"

    private fun scan(xml: String, latestAt: Long = known) = FeedScanner.scan(xml.reader(), latestAt, now)

    @Test
    fun `ids match the reference values shared with the web UI`() {
        assertEquals("33niihzj4ux45", EpisodeId.fnv(""))
        assertEquals("214ng2xt5fmco", EpisodeId.fnv("foobar"))
        assertEquals("1gzd0n74w37pq", EpisodeId.fnv("https://example.com/?p=123"))
        assertEquals("10esd6hzbiwhh", EpisodeId.fnv("Zżółty jaśmin"))
        assertEquals("917393e3-214ng2xt5fmco", EpisodeId.of("917393e3-369a-5933-ac16-4bbfbd3a1f1e", "foobar"))
    }

    @Test
    fun `finds episodes newer than the last known one, newest first`() {
        val items = scan(feed(item(21), item(27), item(20), item(19))).items

        assertEquals(listOf("g27", "g21"), items.map { it.guid })
        assertEquals("Part 27", items[0].title)
        assertEquals("https://cdn.example.com/27.mp3", items[0].url)
        assertEquals(Instant.parse("2026-12-27T12:00:00Z").toEpochMilli(), items[0].publishedAt)
    }

    @Test
    fun `stops reading once a sorted feed only has known episodes left`() {
        var read = 0
        val endless = object : java.io.Reader() {
            val source = (feed(item(27), item(9), item(8), item(7), item(6), item(5)).substringBefore("</channel>") +
                "<item>".repeat(100_000)).reader()
            override fun read(buffer: CharArray, offset: Int, length: Int) =
                source.read(buffer, offset, length).also { read += it }
            override fun close() = source.close()
        }

        assertEquals(1, FeedScanner.scan(endless, known, now).items.size)
        assertTrue("read $read characters", read < 50_000)
    }

    @Test
    fun `reads feeds that start with the oldest episode to the end`() {
        assertEquals(listOf("g27"), scan(feed(*(1..9).map { item(it) }.toTypedArray(), item(27))).items.map { it.guid })
    }

    @Test
    fun `falls back to the enclosure address without a guid and skips what cannot be played or dated`() {
        val undated = item(26).replace(Regex("<pubDate>.*?</pubDate>"), "")
        val items = scan(feed(item(27, guid = null), item(25, url = null), undated, item(24, guid = " "))).items

        assertEquals(listOf("https://cdn.example.com/27.mp3", "https://cdn.example.com/24.mp3"), items.map { it.guid })
    }

    @Test
    fun `reads the same guid, address and title as the web UI`() {
        val items = scan(feed(
            "<item><image><title>Logo</title></image><itunes:title>Tales &amp;amp; Ales</itunes:title><title/>" +
                "<guid><![CDATA[https://x.org/?a=1&amp;b=2]]></guid><guid>second</guid>" +
                "<dc:date>2026-12-27T12:00:00Z</dc:date>" +
                "<enclosure url=\"https://x.org/cover.jpg\" type=\"image/jpeg\"/>" +
                "<enclosure url=\"https://x.org/a.mp4\" type=\"video/mp4\"/>" +
                "<enclosure url=\" https://x.org/a.mp3?x=1&amp;y=2 \" type=\"audio/mpeg\"/></item>",
            item(26, guid = null).replace(" type=\"audio/mpeg\"", ""),
            item(25).replace("audio/mpeg", "application/pdf"),
        )).items

        assertEquals(listOf("https://x.org/?a=1&b=2", "https://cdn.example.com/26.mp3"), items.map { it.guid })
        assertEquals("https://x.org/a.mp3?x=1&y=2", items[0].url)
        assertEquals("Tales &amp; Ales", items[0].title)
    }

    @Test
    fun `placeholders far in the future are not news`() {
        assertEquals(listOf("g29"), scan(feed(item(31), item(29), item(20))).items.map { it.guid })
    }

    @Test
    fun `survives sloppy and broken XML`() {
        val sloppy = "\n\n" + feed(
            item(27).replace("Part 27", "<![CDATA[Bards &  Beasts]]>").replace("g27", "https://x.org/?a=1&amp;b=2"),
            "<item><itunes:title>Other</itunes:title><description>5&nbsp;miles</description>" +
                item(26).removePrefix("<item>"),
        )
        val items = scan(sloppy).items
        assertEquals(listOf("https://x.org/?a=1&b=2", "g26"), items.map { it.guid })
        assertEquals(listOf("Bards & Beasts", "Part 26"), items.map { it.title })

        assertEquals(listOf("g27"), scan(feed(item(27), "<item><title>cut")).items.map { it.guid })
        assertEquals(listOf("g27"), scan(feed(item(27)).substringBefore("</channel>") + "<item></b></item>").items.map { it.guid })
        for (junk in listOf("", "   ", "Not found", "<html><body><p>Oops</body>", "{\"a\":1}")) {
            assertTrue(scan(junk).items.isEmpty())
        }
    }

    @Test
    fun `resolves character references that are left in CDATA`() {
        assertEquals("Q&A – “5” <3 é & &foo; &", XmlText.unescape("Q&amp;A &ndash; &ldquo;5&rdquo; &lt;3 &#xE9; &#38; &foo; &"))
    }

    @Test
    fun `a new watchlist keeps what was already announced and forgets other feeds`() {
        val store = WatchStore(AtomicText(File(folder.root, "watch.json")))
        fun watched(id: String, latestAt: Long, url: String = "https://x.org/$id") =
            WatchedFeed(id, url, id, "", latestAt, notify = true, autoDownload = 0)
        store.set(listOf(watched("a", 100), watched("b", 100), watched("c", 100)), 6.0, false, now = 1_000)
        for (id in listOf("a", "b", "c")) store.change(id, gained = true) { it.copy(latestAt = 500, etag = "1", checkedAt = 2_000) }

        store.set(listOf(watched("a", 300), watched("b", 900), watched("c", 100, url = "https://y.org")), 6.0, false, now = 3_000)
        val feeds = WatchStore(AtomicText(File(folder.root, "watch.json"))).due(now = 10_000, age = 0).associateBy { it.podcastId }
        assertEquals(listOf(500L, 900L, 100L), listOf("a", "b", "c").map { feeds.getValue(it).latestAt })
        assertEquals(listOf("1", "1", null), listOf("a", "b", "c").map { feeds.getValue(it).etag })
        assertEquals(listOf(2_000L, 2_000L, 3_000L), listOf("a", "b", "c").map { feeds.getValue(it).checkedAt })

        store.set(listOf(watched("b", 900)), 6.0, false, now = 4_000)
        assertEquals(listOf("b"), store.takeUpdated())
        assertTrue(store.takeUpdated().isEmpty())
    }

    @Test
    fun `an interrupted download is not mistaken for a complete feed`() {
        val broken = object : java.io.Reader() {
            val source = (feed(item(27)).substringBefore("</channel>")).reader()
            override fun read(buffer: CharArray, offset: Int, length: Int): Int =
                source.read(buffer, offset, length).also { if (it < 0) throw IOException("reset") }
            override fun close() = Unit
        }
        val result = FeedScanner.scan(broken, known, now)
        assertFalse(result.complete)
        assertEquals(listOf("g27"), result.items.map { it.guid })
        assertTrue(scan(feed(item(27))).complete)
    }

    @Test
    fun `understands the date formats found in the wild`() {
        val noon = Instant.parse("2026-12-05T12:00:00Z").toEpochMilli()
        for (text in listOf(
            "Sat, 05 Dec 2026 12:00:00 GMT", "Sat, 5 Dec 2026 12:00 +0000", "5 December 2026 07:00:00 EST",
            "Saturday, 05-Dec-26 13:00:00 +01:00", "Sat, 05 Dec 2026 14:00:00 GMT+0200", "2026-12-05T12:00:00Z",
            "2026-12-05 13:00:00+01:00",
        )) {
            assertEquals(text, noon, FeedDates.parse(text))
        }
        for (text in listOf("", "soon", "Sat, 45 Dec 2026 12:00:00 GMT", "Sat, 05 Foo 2026")) assertNull(FeedDates.parse(text))
    }

    @Test
    fun `picks the charset from the mark, the header, the prolog and finally UTF-8`() {
        fun decode(bytes: ByteArray, type: String? = null) = XmlText.reader(bytes.inputStream(), type).readText()
        val polish = "<?xml version='1.0' encoding='ISO-8859-2'?><t>żółć</t>"
        val plain = "<t>żółć</t>"

        assertEquals(plain, decode(plain.toByteArray(), "text/xml"))
        assertEquals(polish, decode(polish.toByteArray(charset("ISO-8859-2")), "application/rss+xml"))
        assertEquals(plain, decode(plain.toByteArray(charset("windows-1250")), "text/xml; charset=\"windows-1250\""))
        assertEquals(polish, decode(polish.toByteArray(), "text/xml;charset=UTF-8"))
        assertEquals(polish, decode(byteArrayOf(-17, -69, -65) + polish.toByteArray(), "text/xml; charset=latin1"))
        assertEquals(plain, decode(plain.toByteArray(Charsets.UTF_16), null))
        assertEquals(plain, decode(plain.toByteArray(Charsets.UTF_16LE), null))
        assertEquals(plain, decode(plain.toByteArray(), "text/xml; charset=no-such-thing"))
        assertEquals("", decode(ByteArray(0)))
    }

    @Test
    fun `follows redirects, unzips, passes validators on and refuses other schemes`() {
        val base = serve { exchange ->
            when (exchange.requestURI.path) {
                "/old" -> exchange.reply(301, location = "/new%20place")
                "/new place" -> {
                    assertEquals("Jaskier/test", exchange.requestHeaders.getFirst("User-Agent"))
                    if (exchange.requestHeaders.getFirst("If-None-Match") == "\"1\"") exchange.reply(304)
                    else exchange.reply(200, "hello".repeat(100).toByteArray(), etag = "\"1\"", zip = true)
                }
                "/loop" -> exchange.reply(302, location = "/loop")
                "/file" -> exchange.reply(302, location = "file:///etc/passwd")
                else -> exchange.reply(404)
            }
        }
        val http = Http("Jaskier/test")

        http.get("$base/old").use {
            assertEquals(200, it.status)
            assertEquals("$base/new%20place", it.url)
            assertEquals("\"1\"", it.header("ETag"))
            assertEquals("hello".repeat(100), it.body(500).reader().readText())
        }
        http.get("$base/old").use { reply ->
            assertThrows(Http.TooLarge::class.java) { reply.body(499).reader().readText() }
        }
        http.get("$base/old", mapOf("If-None-Match" to "\"1\"")).use { assertEquals(304, it.status) }
        http.get("$base/missing").use { assertEquals(404, it.status) }
        for (bad in listOf("$base/loop", "$base/file", "file:///etc/passwd", "ftp://example.com/x", "nonsense")) {
            assertThrows(bad, IOException::class.java) { http.get(bad) }
        }
    }

    private fun serve(handler: (HttpExchange) -> Unit): String {
        val server = HttpServer.create(InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0)
        server.createContext("/") { exchange -> exchange.use { handler(it) } }
        server.start()
        this.server = server
        return "http://127.0.0.1:${server.address.port}"
    }

    private inline fun HttpExchange.use(block: (HttpExchange) -> Unit) = try {
        block(this)
    } finally {
        close()
    }

    private fun HttpExchange.reply(
        status: Int,
        body: ByteArray? = null,
        location: String? = null,
        etag: String? = null,
        zip: Boolean = false,
    ) {
        location?.let { responseHeaders.add("Location", it) }
        etag?.let { responseHeaders.add("ETag", it) }
        var bytes = body
        if (body != null && zip && requestHeaders.getFirst("Accept-Encoding") == "gzip") {
            responseHeaders.add("Content-Encoding", "gzip")
            bytes = ByteArrayOutputStream().also { out -> GZIPOutputStream(out).use { it.write(body) } }.toByteArray()
        }
        sendResponseHeaders(status, bytes?.size?.toLong() ?: -1)
        bytes?.let(responseBody::write)
    }
}
