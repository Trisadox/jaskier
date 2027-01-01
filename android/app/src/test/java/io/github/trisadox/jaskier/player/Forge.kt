package io.github.trisadox.jaskier.player

/** Makes recordings for tests, the same as in tests/seams.test.ts. */
internal object Forge {
    const val KBPS = 128
    private val RATES = listOf(44100, 48000)

    /** A recording as LAME would make it: padding, reservoir and closing silence are true, the sound is not. */
    fun forge(name: String, frames: Int, encoder: String = "", rate: Int = 44100): List<ByteArray> {
        var seed = name.fold(7) { n, c -> n * 31 + c.code }
        fun random(): Int {
            seed = seed * 1664525 + 1013904223
            return seed ushr 16
        }
        val part = 144000 * KBPS % rate
        var lag = part
        var left = 0
        return List(frames) { k ->
            lag -= part - if (encoder == "slips" && k % 1500 == 1499) 900 else 0
            val pad = if (lag < 0 && encoder != "never") 1 else 0
            if (lag < 0) lag += rate
            val room = 144000 * KBPS / rate + pad - 36
            val last = k == frames - 1
            val used = if (last) 0 else minOf(left + room, room - 120 + random() % 240)
            val kept = left - minOf(left, maxOf(0, left + room - used - 511))
            val borrows = kept - if (encoder.isNotEmpty() && k % 7 == 6) minOf(left, 40) else 0
            val bytes = ByteArray(room + 36)
            bytes[0] = 0xff.toByte()
            bytes[1] = 0xfb.toByte()
            bytes[2] = (9 shl 4 or (RATES.indexOf(rate) shl 2) or (pad shl 1)).toByte()
            var bit = 32
            fun write(value: Int, count: Int) {
                for (i in count - 1 downTo 0) {
                    if (value shr i and 1 == 1) bytes[bit shr 3] = (bytes[bit shr 3].toInt() or (128 shr (bit and 7))).toByte()
                    bit++
                }
            }
            val sound = minOf(used, borrows + room)
            write(borrows, 9)
            write(0, 11)
            repeat(4) {
                write(sound * 2, 12)
                write(0, 9)
                write(if (last) 0 else 150, 8)
                write(0, 30)
            }
            for (i in 36 until bytes.size) bytes[i] = (random() and 127).toByte()
            left = borrows + room - sound
            bytes
        }
    }
}
