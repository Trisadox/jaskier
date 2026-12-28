package io.github.trisadox.jaskier.util

import java.io.Closeable
import java.io.FilterInputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.zip.GZIPInputStream

/** A plain GET client that follows redirects between http and https, which HttpURLConnection does not do itself. */
class Http(private val userAgent: String) {

    class TooLarge : IOException("The file is too large")

    class Reply internal constructor(val status: Int, val url: String, private val connection: HttpURLConnection) :
        Closeable {
        val ok: Boolean get() = status in 200..299

        fun header(name: String): String? = connection.getHeaderField(name)

        /** The decompressed body. Reading more than [limit] bytes, or for longer than [deadlineMs], fails. */
        @Throws(IOException::class)
        fun body(limit: Long, deadlineMs: Long = 120_000): InputStream {
            val raw = connection.inputStream
            val plain = if (header("Content-Encoding").equals("gzip", ignoreCase = true)) GZIPInputStream(raw) else raw
            return Limited(plain, limit, System.nanoTime() + deadlineMs * 1_000_000)
        }

        override fun close() = connection.disconnect()
    }

    /** Any HTTP status is a normal reply; only connection problems and unsuitable addresses throw. */
    @Throws(IOException::class)
    fun get(url: String, headers: Map<String, String> = emptyMap(), timeoutMs: Int = 20_000): Reply {
        var target = address(null, url)
        repeat(MAX_HOPS) {
            val connection = target.openConnection() as HttpURLConnection
            try {
                connection.instanceFollowRedirects = false
                connection.connectTimeout = timeoutMs
                connection.readTimeout = timeoutMs
                connection.setRequestProperty("User-Agent", userAgent)
                connection.setRequestProperty("Accept-Encoding", "gzip")
                headers.forEach(connection::setRequestProperty)
                val status = connection.responseCode
                val location = connection.getHeaderField("Location")
                if (status !in REDIRECTS || location.isNullOrBlank()) return Reply(status, target.toString(), connection)
                connection.disconnect()
                target = address(target, location)
            } catch (e: IOException) {
                connection.disconnect()
                throw e
            } catch (e: RuntimeException) {
                // Android's HTTP stack reports some malformed addresses and headers this way.
                connection.disconnect()
                throw IOException("This address does not work", e)
            }
        }
        throw IOException("Too many redirects")
    }

    @Suppress("DEPRECATION") // java.net.URI rejects characters that real feeds do use in their addresses.
    private fun address(base: URL?, text: String): URL {
        val url = URL(base, text.trim().replace(" ", "%20"))
        if (url.protocol != "http" && url.protocol != "https") throw IOException("Only http and https addresses work")
        return url
    }

    private class Limited(input: InputStream, private var left: Long, private val deadline: Long) :
        FilterInputStream(input) {
        override fun read(): Int = super.read().also { if (it >= 0) spend(1) }

        override fun read(b: ByteArray, off: Int, len: Int): Int =
            super.read(b, off, len).also { if (it > 0) spend(it) }

        private fun spend(count: Int) {
            left -= count
            if (left < 0) throw TooLarge()
            if (System.nanoTime() > deadline) throw IOException("The server is too slow")
        }
    }

    private companion object {
        const val MAX_HOPS = 12
        val REDIRECTS = setOf(301, 302, 303, 307, 308)
    }
}
