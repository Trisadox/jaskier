package io.github.trisadox.jaskier.feeds

/**
 * The episode id shared with the web UI: `<first 8 characters of the podcast id>-<fnv(guid)>`. Both sides must produce
 * the same text, or a native auto-download would not be recognised as the episode it belongs to.
 */
object EpisodeId {
    fun of(podcastId: String, guid: String): String = "${podcastId.take(8)}-${fnv(guid)}"

    /** 64-bit FNV-1a over the UTF-8 bytes, as unsigned lowercase base 36. */
    fun fnv(text: String): String {
        var hash = 0xcbf29ce484222325uL
        for (byte in text.toByteArray()) {
            hash = (hash xor byte.toUByte().toULong()) * 0x100000001b3uL
        }
        return hash.toString(36)
    }
}
