package io.github.trisadox.jaskier.feeds

import java.io.BufferedInputStream
import java.io.InputStream
import java.io.Reader
import java.nio.charset.Charset

/** Decodes XML the way servers really send it. */
object XmlText {
    private val CONTENT_TYPE = Regex("""charset\s*=\s*["']?([^"';,\s]+)""", RegexOption.IGNORE_CASE)
    private val PROLOG = Regex("""^\s*<\?xml[^>]*?\bencoding\s*=\s*["']([^"']+)["']""", RegexOption.IGNORE_CASE)
    private const val HEAD = 1024

    private val ENTITY = Regex("""&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));""", RegexOption.IGNORE_CASE)
    private val NAMED = mapOf(
        "amp" to "&", "lt" to "<", "gt" to ">", "quot" to "\"", "apos" to "'", "nbsp" to "\u00A0",
        "ndash" to "–", "mdash" to "—", "hellip" to "…", "lsquo" to "‘", "rsquo" to "’", "ldquo" to "“", "rdquo" to "”",
    )

    /** A byte order mark wins, then the Content-Type header, then the XML prolog; UTF-8 otherwise. */
    fun charset(head: ByteArray, contentType: String?): Charset =
        mark(head)?.first
            ?: named(CONTENT_TYPE.find(contentType.orEmpty())?.groupValues?.get(1))
            ?: wide(head)
            ?: named(PROLOG.find(String(head, Charsets.ISO_8859_1))?.groupValues?.get(1))
            ?: Charsets.UTF_8

    /** Resolves character references where the parser leaves them alone, such as in CDATA. */
    fun unescape(text: String): String = ENTITY.replace(text) { match ->
        val (decimal, hex, name) = match.destructured
        val code = decimal.toIntOrNull() ?: hex.toIntOrNull(16)
        when {
            code == null -> NAMED[name.lowercase()] ?: match.value
            code in 1..Character.MAX_CODE_POINT -> String(Character.toChars(code))
            else -> ""
        }
    }

    /** Text of [input], without a byte order mark. */
    fun reader(input: InputStream, contentType: String?): Reader {
        val source = BufferedInputStream(input, 32 * 1024)
        source.mark(HEAD)
        val head = ByteArray(HEAD)
        var size = 0
        while (size < HEAD) {
            val count = source.read(head, size, HEAD - size)
            if (count < 0) break
            size += count
        }
        source.reset()
        val start = head.copyOf(size)
        repeat(mark(start)?.second ?: 0) { source.read() }
        return source.reader(charset(start, contentType))
    }

    private fun mark(head: ByteArray): Pair<Charset, Int>? = when {
        head.startsWith(0xEF, 0xBB, 0xBF) -> Charsets.UTF_8 to 3
        head.startsWith(0xFE, 0xFF) -> Charsets.UTF_16BE to 2
        head.startsWith(0xFF, 0xFE) -> Charsets.UTF_16LE to 2
        else -> null
    }

    /** UTF-16 without a mark: a prolog that says so can only be read after knowing it. */
    private fun wide(head: ByteArray): Charset? = when {
        head.startsWith(0x00, 0x3C) -> Charsets.UTF_16BE
        head.startsWith(0x3C, 0x00) -> Charsets.UTF_16LE
        else -> null
    }

    private fun named(name: String?): Charset? = try {
        name?.let(Charset::forName)
    } catch (_: IllegalArgumentException) {
        null
    }

    private fun ByteArray.startsWith(vararg bytes: Int): Boolean =
        size >= bytes.size && bytes.indices.all { this[it] == bytes[it].toByte() }
}
