package io.github.trisadox.jaskier.player

import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.ParcelFileDescriptor
import androidx.core.net.toUri
import io.github.trisadox.jaskier.jaskier
import io.github.trisadox.jaskier.util.Covers
import java.io.FileNotFoundException

/**
 * Hands cover art to media browsers, which only accept local addresses. It serves nothing but the covers in the
 * browse folders, and only for reading.
 */
class CoverProvider : ContentProvider() {
    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
        val app = requireNotNull(context).jaskier
        val key = uri.lastPathSegment
        val cover = app.browse.load().nodes.asSequence()
            .flatMap { it.tracks }
            .map { it.artwork }
            .firstOrNull { Covers.key(it) == key }
            ?.let(app.covers::load)
            ?: throw FileNotFoundException(uri.toString())
        return ParcelFileDescriptor.open(cover, ParcelFileDescriptor.MODE_READ_ONLY)
    }

    override fun onCreate(): Boolean = true
    override fun getType(uri: Uri): String = "image/jpeg"
    override fun query(uri: Uri, columns: Array<String>?, where: String?, args: Array<String>?, order: String?) = null
    override fun insert(uri: Uri, values: ContentValues?): Uri? = null
    override fun update(uri: Uri, values: ContentValues?, where: String?, args: Array<String>?): Int = 0
    override fun delete(uri: Uri, where: String?, args: Array<String>?): Int = 0

    companion object {
        fun uri(context: Context, artwork: String): Uri? = if (artwork.isEmpty()) null else {
            "content://${context.packageName}.covers/${Covers.key(artwork)}".toUri()
        }
    }
}
