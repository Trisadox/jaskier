package io.github.trisadox.jaskier.util

import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.nio.file.Files
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import java.nio.file.StandardCopyOption.REPLACE_EXISTING

/** A small text file that is replaced as a whole: after a crash it holds either the old or the new content. */
class AtomicText(private val file: File) {

    fun read(): String? = try {
        file.readText()
    } catch (_: IOException) {
        null
    }

    @Throws(IOException::class)
    fun write(text: String) {
        file.parentFile?.mkdirs()
        val next = File("${file.path}.new")
        FileOutputStream(next).use {
            it.write(text.toByteArray())
            it.fd.sync()
        }
        Files.move(next.toPath(), file.toPath(), ATOMIC_MOVE, REPLACE_EXISTING)
    }

    fun delete() {
        file.delete()
    }
}
