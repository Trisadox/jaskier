package io.github.trisadox.jaskier.feeds

import io.github.trisadox.jaskier.util.Http
import java.io.IOException
import java.io.Reader
import org.xmlpull.v1.XmlPullParser
import org.xmlpull.v1.XmlPullParserException
import org.xmlpull.v1.XmlPullParserFactory

/**
 * Finds new episodes in an RSS feed while reading as little of it as possible. What it reads, it has to read exactly
 * like src/lib/feedParser.ts, because both derive the episode id from it.
 */
object FeedScanner {
    /** [guid] is what the episode id is made of: the trimmed `<guid>`, or the enclosure address without one. */
    data class Item(val guid: String, val title: String, val url: String, val publishedAt: Long)

    /** [complete] is false when the connection broke, so that the feed must not be treated as read. */
    class Result(val items: List<Item>, val complete: Boolean)

    /** After this many known episodes in a row, a feed that is sorted newest first has nothing new left. */
    private const val KNOWN_IN_A_ROW = 5

    /** Episodes dated further ahead than this are placeholders, or pinned to the top of the feed. */
    const val MAX_AHEAD_MS = 48 * 3_600_000L

    private val TEXTS = setOf("guid", "title", "itunes:title", "pubDate", "dc:date")

    /**
     * Playable episodes published after [latestAt] and not too far ahead of [now], newest first. Broken XML ends the
     * scan with what was found up to there.
     */
    fun scan(input: Reader, latestAt: Long, now: Long): Result {
        val found = ArrayList<Item>()
        val complete = try {
            val parser = XmlPullParserFactory.newInstance().newPullParser()
            parser.setFeature(XmlPullParser.FEATURE_PROCESS_NAMESPACES, false)
            parser.setInput(SkipBlank(input))
            tolerate(parser)
            collect(parser, latestAt, now, found)
            true
        } catch (_: XmlPullParserException) {
            true
        } catch (e: IOException) {
            e is Http.TooLarge
        } catch (_: RuntimeException) {
            // Pull parsers are known to trip over some malformed documents with plain runtime exceptions.
            true
        }
        return Result(found.distinctBy { it.guid }.sortedByDescending { it.publishedAt }, complete)
    }

    private fun collect(parser: XmlPullParser, latestAt: Long, now: Long, found: MutableList<Item>) {
        var previous = Long.MAX_VALUE
        var newestFirst = true
        var known = 0
        while (true) {
            when (parser.next()) {
                XmlPullParser.END_DOCUMENT -> return
                XmlPullParser.START_TAG -> if (parser.name == "item") {
                    val item = readItem(parser) ?: continue
                    newestFirst = newestFirst && item.publishedAt <= previous
                    previous = item.publishedAt
                    if (item.publishedAt > latestAt) {
                        known = 0
                        if (item.url.isNotEmpty() && item.publishedAt <= now + MAX_AHEAD_MS) found += item
                    } else if (++known >= KNOWN_IN_A_ROW && newestFirst) {
                        return
                    }
                }
            }
        }
    }

    /** Null when the item has no readable date, because then nobody can tell whether it is new. */
    private fun readItem(parser: XmlPullParser): Item? {
        val depth = parser.depth
        val texts = HashMap<String, String>()
        var audio = ""
        var other = ""
        while (true) {
            when (parser.next()) {
                XmlPullParser.END_DOCUMENT -> return null
                XmlPullParser.END_TAG -> if (parser.depth <= depth) break
                XmlPullParser.START_TAG -> if (parser.depth == depth + 1) when (val name = parser.name) {
                    in TEXTS -> if (name !in texts) texts[name] = readText(parser)
                    "enclosure" -> {
                        val address = trim(parser.getAttributeValue(null, "url").orEmpty())
                        val type = trim(parser.getAttributeValue(null, "type").orEmpty()).lowercase()
                        if (type.startsWith("audio")) audio = audio.ifEmpty { address }
                        else if (!type.startsWith("image") && !type.startsWith("application/pdf")) {
                            other = other.ifEmpty { address }
                        }
                    }
                }
            }
        }
        fun first(name: String, fallback: String) = texts[name].orEmpty().ifEmpty { texts[fallback].orEmpty() }
        val publishedAt = FeedDates.parse(first("pubDate", "dc:date")) ?: return null
        val url = audio.ifEmpty { other }
        val title = first("title", "itunes:title").replace(Regex("\\s+"), " ")
        return Item(texts["guid"].orEmpty().ifEmpty { url }, title, url, publishedAt)
    }

    /** Entities count inside CDATA too: many feeds escape their texts twice. */
    private fun readText(parser: XmlPullParser): String {
        val depth = parser.depth
        val text = StringBuilder()
        while (true) {
            when (parser.nextToken()) {
                XmlPullParser.TEXT -> text.append(parser.text)
                XmlPullParser.CDSECT -> text.append(XmlText.unescape(parser.text))
                XmlPullParser.ENTITY_REF -> text.append(parser.text ?: XmlText.unescape("&${parser.name};"))
                XmlPullParser.END_TAG -> if (parser.depth <= depth) break
                XmlPullParser.END_DOCUMENT -> break
            }
        }
        return trim(text.toString())
    }

    /** Same result as JavaScript's `String.trim`, which also removes a byte order mark. */
    private fun trim(text: String): String = text.trim { it.isWhitespace() || it == '\uFEFF' }

    private fun tolerate(parser: XmlPullParser) {
        try {
            parser.setFeature("http://xmlpull.org/v1/doc/features.html#relaxed", true)
        } catch (_: XmlPullParserException) {
            // Optional: without it, unknown entities such as &nbsp; end the scan early.
        }
    }

    /** Some feeds start with blank lines, which strict parsers do not accept before `<?xml`. */
    private class SkipBlank(private val source: Reader) : Reader() {
        private var started = false

        override fun read(buffer: CharArray, offset: Int, length: Int): Int {
            if (started || length == 0) return source.read(buffer, offset, length)
            var first = source.read()
            while (first >= 0 && (first.toChar().isWhitespace() || first == 0xFEFF)) first = source.read()
            if (first < 0) return -1
            started = true
            buffer[offset] = first.toChar()
            return 1
        }

        override fun close() = source.close()
    }
}
