package io.github.trisadox.jaskier.util

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import androidx.core.graphics.scale
import java.io.File
import java.io.IOException
import java.util.UUID
import kotlin.math.max
import kotlin.math.min

/**
 * Cover art, scaled down and cached on disk, for places where the player's own loader does not reach: the widget,
 * notifications and media browsers. [load] and [bitmap] may use the network, so call them in the background.
 */
class Covers(private val folder: File, private val http: Http) {

    fun cached(url: String): File? = file(url).takeIf(File::isFile)

    fun load(url: String): File? {
        if (url.isEmpty()) return null
        cached(url)?.let {
            it.setLastModified(System.currentTimeMillis())
            return it
        }
        return try {
            val bytes = http.get(url).use { reply -> if (reply.ok) reply.body(MAX_BYTES).readBytes() else null }
            bytes?.let(::decode)?.let { store(it, file(url)) }
        } catch (_: IOException) {
            null
        }
    }

    /** At most [size] pixels wide and high. */
    fun bitmap(url: String, size: Int): Bitmap? =
        load(url)?.let { BitmapFactory.decodeFile(it.path) }?.let { shrink(it, size) }

    private fun decode(bytes: ByteArray): Bitmap? {
        val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
        val shortest = min(options.outWidth, options.outHeight)
        if (shortest <= 0) return null
        options.inJustDecodeBounds = false
        options.inSampleSize = max(1, Integer.highestOneBit(shortest / SIZE))
        return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)?.let { shrink(it, SIZE) }
    }

    private fun shrink(bitmap: Bitmap, size: Int): Bitmap {
        val longest = max(bitmap.width, bitmap.height)
        if (longest <= size) return bitmap
        val width = max(1, bitmap.width * size / longest)
        val height = max(1, bitmap.height * size / longest)
        return bitmap.scale(width, height)
    }

    private fun store(bitmap: Bitmap, target: File): File? {
        folder.mkdirs()
        val next = File.createTempFile("cover", null, folder)
        next.outputStream().use { bitmap.compress(Bitmap.CompressFormat.JPEG, 88, it) }
        if (!next.renameTo(target)) {
            next.delete()
            return null
        }
        folder.listFiles().orEmpty().sortedByDescending(File::lastModified).drop(MAX_FILES).forEach(File::delete)
        return target
    }

    private fun file(url: String) = File(folder, "${key(url)}.jpg")

    companion object {
        const val SIZE = 512
        private const val MAX_BYTES = 12L * 1024 * 1024
        private const val MAX_FILES = 200

        fun key(url: String): String = UUID.nameUUIDFromBytes(url.toByteArray()).toString()
    }
}
