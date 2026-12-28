package io.github.trisadox.jaskier.downloads

import io.github.trisadox.jaskier.feeds.EpisodeId

object FileNames {
    private const val MAX_LENGTH = 60
    private val AUDIO = setOf(
        "mp3", "m4a", "m4b", "mp4", "aac", "ogg", "oga", "opus", "flac", "wav", "webm", "mka", "m4v", "mov",
    )

    /**
     * A name for the file of episode [id] that is safe on every file system. Ids that had to be changed get a hash, so
     * that two of them never share a file; that includes upper case, which shared storage does not tell apart.
     */
    fun of(id: String, url: String): String {
        val safe = id.map { if (it in 'a'..'z' || it in '0'..'9' || it == '-') it else '_' }
            .joinToString("")
            .take(MAX_LENGTH)
        val name = if (safe == id) safe else "$safe-${EpisodeId.fnv(id)}"
        val extension = url.substringBefore('#').substringBefore('?').substringAfterLast('/')
            .substringAfterLast('.', "").lowercase()
        return if (extension in AUDIO) "$name.$extension" else name
    }
}
