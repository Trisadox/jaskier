package io.github.trisadox.jaskier.player

import java.nio.ByteBuffer
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/**
 * Finds what a podcast's host stitched into an episode, from the MP3 data alone.
 *
 * This is src/lib/seams.ts in Kotlin; that file explains how it works. Keep the two in step: both are tested with the
 * cases in tests/cases/seams.json. In short, an encoder pads its frames in a rhythm that begins with the recording and
 * lets each frame borrow room from the ones before it in a way that can be worked out. Where one of the two breaks,
 * two recordings meet, and an episode that goes on after an advert goes on with the very beat it left off.
 *
 * Fed on one thread; [inserts] and the other questions have to be asked on the same one.
 *
 * @param from Where in the file the first bytes come from.
 * @param first Where its sound begins, when that is known from an earlier look at the start.
 * @param pace And how many bytes make a second, as known from the same look.
 */
class Scout(from: Long = 0, first: Long = -1, pace: Double = 0.0) {
    /** Seconds from the start of the file. */
    data class Span(val from: Double, val to: Double)

    /** What was stitched in, and the second up to which that will not change any more. */
    class Verdict(val inserts: List<Span>, val settled: Double)

    fun interface Watcher {
        /** Called after every frame with the second at which it ends and a fingerprint of the last few frames. */
        fun frame(at: Double, print: Long, loud: Boolean)
    }

    private class Piece(
        /** Its first frame. */
        var at: Int,
        /** The seam is not before this frame. */
        val low: Int,
        /** Not after this one. */
        val high: Int,
        /** Its beat at frame 0 of the file, had it been there. */
        var beat: Int,
        /** [at] is certain. */
        var exact: Boolean = false,
        /** A recording begins here, rather than going on. */
        var fresh: Boolean = false,
    ) {
        /** The beat by the time it ends: some encoders count a little fast or slow. */
        var later = beat

        /** The recording before it was interrupted: it did not fall silent. */
        var cut = false

        /** Or it was made in portions, without the first frames of each, unless the episode goes on here. */
        var portion = false
    }

    /** The recording that goes on, the frame at which it does, and whether that is certain. */
    private class Link(val from: Int, val at: Int, val sure: Boolean)

    private class Header(
        val length: Int,
        val padded: Boolean,
        val kbps: Int,
        val rate: Int,
        val mpeg1: Boolean,
        val mono: Boolean,
        val crc: Int,
        /** Bytes before the frame's sound data. */
        val side: Int,
    )

    /** The show's own frames are the same in every download, so a fingerprint marks the same moment for everybody. */
    var watcher: Watcher? = null

    private var rest = ByteArray(0)

    /** Position in the file of the first byte in [rest]. */
    private var at = from
    private var skip = 0L
    private var synced = false

    /** The file is over. */
    var ended = false
        private set

    /** Position in the file where its sound begins, or -1. */
    var start = first
        private set

    /** Bytes per second: what a player reckons with that has to find a moment in the file. */
    var pace = pace
        private set
    private var rate = 0
    private var perFrame = 0
    private var kbps = 0
    private var steady = true
    /** The second at which this scout began. */
    var began = 0.0
        private set
    private var beats = IntArray(0)

    private var n = 0

    /** How many of them had an extra byte. */
    private var pads = 0

    /** Position in the file where the last of them ends, and where every 128th began. */
    private var done = 0L
    private val marks = ArrayList<Long>()

    /** What is known of every frame: how much it borrows, and the flags below. */
    private var frames = ShortArray(4096)

    /** Frames whose sum did not come out. */
    private val odd = ArrayList<Int>()

    /** What the frames so far leave for the next one to borrow. */
    private var left = 0

    /** Loudness of the latest granules, 0 for silence. */
    private val levels = IntArray(LEVELS)
    private var level = 0

    private val prints = IntArray(PRINT)
    private var printed = 0

    /** The second up to which everything was read. */
    val seconds: Double get() = time(n)

    /** Nothing is ever stitched into files of changing bit rate, and their times would only be guesses. */
    val able: Boolean get() = steady && n > 0 && (beats.isNotEmpty() || odd.size <= FEW)

    /** Length of the whole file, from its size. */
    fun length(bytes: Long): Double {
        if (n == 0 || start < 0) return 0.0
        val frame = perFrame * 125 * kbps / rate + pads.toDouble() / n
        return seconds + (bytes - done) / frame * perFrame / rate
    }

    /** The second at which a position in the file is heard by somebody who listens from the start, if it was read. */
    fun timeAt(position: Long): Double? {
        if (n == 0 || position > done) return null
        val k = marks.indexOfLast { it <= position }.coerceAtLeast(0)
        val to = marks.getOrNull(k + 1) ?: done
        val count = if (k + 1 < marks.size) STEP else n - k * STEP
        val part = (position - marks[k]).coerceAtLeast(0).toDouble() / (to - marks[k])
        return began + (k * STEP + part * count) * perFrame / rate
    }

    private fun time(frame: Int): Double = if (rate > 0) began + frame.toDouble() * perFrame / rate else 0.0

    fun feed(bytes: ByteArray, offset: Int = 0, count: Int = bytes.size) {
        if (count > 0 && skip >= count) {
            skip -= count
            at += count
            return
        }
        val b = ByteArray(rest.size + count - skip.toInt())
        rest.copyInto(b)
        bytes.copyInto(b, rest.size, offset + skip.toInt(), offset + count)
        at += skip
        skip = 0
        var i = 0
        while (i + 10 <= b.size) {
            if (b[i] == 0x49.toByte() && b[i + 1] == 0x44.toByte() && b[i + 2] == 0x33.toByte()) {
                val tag = 10L + ((b[i + 6].toInt() and 127) shl 21 or (b[i + 7].toInt() and 127 shl 14) or
                    (b[i + 8].toInt() and 127 shl 7) or (b[i + 9].toInt() and 127))
                if (i + tag > b.size) {
                    skip = i + tag - b.size
                    at += b.size
                    rest = ByteArray(0)
                    return
                }
                i += tag.toInt()
                continue
            }
            val h = header(b, i)
            if (h == null) {
                synced = false
                i++
                continue
            }
            if (i + h.length + (if (ended) 0 else 4) > b.size) break
            if (!synced && !ended) {
                // Two headers in a row, or the first was a coincidence.
                val next = header(b, i + h.length)
                if (next == null || next.rate != h.rate || next.mpeg1 != h.mpeg1) {
                    i++
                    continue
                }
                synced = true
            }
            frame(b, i, h)
            i += h.length
        }
        rest = b.copyOfRange(i, b.size)
        at += i
    }

    fun end() {
        if (ended) return
        ended = true
        feed(ByteArray(0))
    }

    private fun frame(b: ByteArray, i: Int, h: Header) {
        val bits = Bits(b, i + 4 + h.crc)
        val borrows = bits.read(if (h.mpeg1) 9 else 8)
        bits.skip(if (h.mpeg1) (if (h.mono) 9 else 11) else if (h.mono) 1 else 2)
        var sum = 0
        var loudness = 0
        repeat(if (h.mpeg1) 2 else 1) {
            loudness = 0
            repeat(if (h.mono) 1 else 2) {
                val part = bits.read(12)
                bits.skip(9)
                val gain = bits.read(8)
                if (part > 0) loudness = max(loudness, gain)
                sum += part
                bits.skip((if (h.mpeg1) 59 else 63) - 29)
            }
            levels[level++ % LEVELS] = loudness
        }
        if (n == 0 && began == 0.0) {
            val tag = String(b, i + h.side, min(4, b.size - i - h.side), Charsets.ISO_8859_1)
            rate = h.rate
            perFrame = if (h.mpeg1) 1152 else 576
            if (start < 0 && (tag == "Xing" || tag == "Info" || tag == "VBRI")) {
                // A table of contents, not sound. It says how many frames and bytes there are.
                val says = ByteBuffer.wrap(b, i + h.side + 4, 12)
                if (tag != "VBRI" && says.getInt() and 3 == 3) {
                    pace = says.getInt().toDouble().let { count -> (says.getInt() - h.length) * h.rate / (count * perFrame) }
                }
                level = 0
                return
            }
            if (start < 0) start = at + i
            kbps = h.kbps
            if (!(pace > 0 && pace < 5e4)) pace = h.kbps * 125.0
            beats = rhythm(h.kbps, h.rate, perFrame)
            began = (at + i - start) / pace
        } else if (h.kbps != kbps || h.rate != rate) {
            steady = false
        }

        val room = h.length - h.side
        val used = (sum + 7) / 8
        var info = borrows or (if (h.padded) PAD else 0) or (if (sum > 0) 0 else MUTE)
        // A scout that starts in the middle does not know what was left over before.
        if (n > 0 && !(n < 3 && began > 0)) {
            val most = if (h.mpeg1) 511 else 255
            val lost = left - borrows
            val over = left + room - used
            fun adds(hold: Int) = abs(lost - min(left, maxOf(0, left - most, over - hold))) <= 1
            if (!adds(most) && !(h.kbps == 320 && adds(395))) {
                info = info or ODD
                if (odd.size <= FEW) odd += n
            }
        }
        left = borrows + room - used
        if (loudness == 0 || loudest() - loudness >= 25) info = info or SHUT
        if (n == frames.size) frames = frames.copyOf(n * 2)
        if (n % STEP == 0) marks += at + i
        frames[n++] = info.toShort()
        if (h.padded) pads++
        done = at + i + h.length
        watcher?.let { fingerprint(it, b, i + 2, i + min(h.length, h.side + 48)) }
    }

    private fun loudest(): Int {
        var most = 0
        for (k in 1..min(6, level)) most = max(most, levels[(level - k) % LEVELS])
        return most
    }

    private fun fingerprint(watcher: Watcher, b: ByteArray, from: Int, to: Int) {
        var hash = FNV
        for (k in from until to) hash = mix(hash, b[k].toInt() and 255)
        prints[printed++ % PRINT] = hash
        if (printed < PRINT) return
        var all = FNV
        for (k in PRINT downTo 1) {
            val print = prints[(printed - k) % PRINT]
            for (s in 0 until 32 step 8) all = mix(all, print ushr s and 255)
        }
        val loud = (n - PRINT until n).none { it >= 0 && has(it, MUTE) }
        watcher.frame(seconds, all.toLong() and 0xffffffffL, loud)
    }

    private fun borrows(frame: Int) = frames[frame].toInt() and 511
    private fun has(frame: Int, flag: Int) = frames[frame].toInt() and flag != 0

    /** Where a recording is in its rhythm. Those that never pad, or always, have no beat. */
    private fun beat(beat: Int, frame: Int) = if (beat < beats.size) (beat + frame) % beats.size else -1

    /** The recordings the file is made of. */
    private fun pieces(): MutableList<Piece> {
        val size = beats.size
        val lame = odd.size <= FEW
        val list = mutableListOf(Piece(0, 0, 0, size, exact = true, fresh = began == 0.0))
        fun fits(beat: Int, frame: Int): Boolean {
            val padded = if (beat < size) beats[(beat + frame) % size] else beat - size
            return padded == if (has(frame, PAD)) 1 else 0
        }
        val pads = beats.sum()
        var scraps = -1
        var i = 0
        while (size > 0 && i < n) {
            var beat = 0
            var end = i
            // The last two stand for encoders that never pad, or always do.
            for (c in 0 until size + 2) {
                var j = i
                while (j < n && fits(c, j)) j++
                if (j > end) {
                    end = j
                    beat = c
                }
            }
            if (end - i < (if (end == n && !ended) SETTLED else SCRAP)) {
                if (scraps < 0) scraps = i
            } else {
                if (scraps > 0 && i - scraps > SETTLED) list += lawless(scraps)
                scraps = -1
                val before = list.last()
                var low = i
                while (low > before.at + 1 && fits(beat, low - 1)) low--
                // The smallest change the rhythm can make.
                val slip = if (beat < size && before.later < size) (beat - before.later + size) * pads % size else 0
                if (i < SCRAP && list.size == 1) {
                    before.beat = beat
                    before.later = beat
                } else {
                    val p = Piece(i, low, i, beat)
                    place(p, lame)
                    // Unless the reservoir insists that somebody else is speaking.
                    val certain = lame && p.exact && (has(p.at, ODD) || p.at + 1 < n && has(p.at + 1, ODD))
                    if ((slip == 1 || slip == size - 1) && !certain) before.later = beat else list += p
                }
            }
            i = end
        }
        if (scraps > 0 && n - scraps > SETTLED) list += lawless(scraps)
        if (lame) addQuiet(list)
        for (p in list) p.cut = p.at > 0 && !has(p.at - 1, SHUT)
        return list
    }

    /** A recording that follows no rhythm at all. */
    private fun lawless(at: Int) =
        Piece(at, at, at, beats.size + 2, exact = true, fresh = borrows(at) == 0 && has(at, ODD))

    /** At which frame exactly the new rhythm begins, and whether a recording does. */
    private fun place(p: Piece, lame: Boolean) {
        val size = beats.size
        // An advert's file may begin with a table of contents, which plays as a moment of silence.
        fun contents(k: Int) = k > 0 && borrows(k) == 0 && has(k, MUTE)
        for (k in p.low..min(p.high + 1, n - 1)) {
            if (borrows(k) != 0 || (if (p.beat < size) beat(p.beat, k) != 0 else !has(k, ODD))) continue
            if (k > p.high && !contents(k - 1)) continue
            p.exact = true
            p.fresh = true
            p.at = if (contents(k - 1) && (k > p.high || p.low == k)) k - 1 else k
            return
        }
        if (lame) {
            for (k in p.low..p.high) {
                if (!has(k, ODD)) continue
                p.exact = true
                p.at = k
                p.portion = p.beat < size && beat(p.beat, k) <= 2
                return
            }
        }
        p.at = p.low
    }

    /** Adds the seams that only the reservoir shows. */
    private fun addQuiet(list: MutableList<Piece>) {
        var last = Int.MIN_VALUE / 2
        for (k in odd) {
            val long = (k.toDouble() - last) * perFrame / rate
            last = k
            if (list.any { k >= it.low - SETTLED && k <= it.high + SETTLED }) continue
            val inside = list.lastOrNull { it.at < k } ?: continue
            val starts = borrows(k) == 0
            if (if (starts) beat(inside.later, k) > 0 else !has(k - 1, SHUT) || long < 2) continue
            list += Piece(k, k, k, inside.later, exact = true, fresh = starts)
            list.sortBy { it.at }
        }
    }

    /** The earlier recording that goes on with this one, and how sure that is. Finding it tells the exact frame, too. */
    private fun origin(list: List<Piece>, k: Int): Link? {
        val p = list[k]
        val size = beats.size
        if (p.fresh) return null
        val maybe = ArrayList<Link>()
        var j = k - 2
        while (j >= 0 && time(p.at) - time(list[j + 1].at) < BREAK) {
            val x = list[j]
            val next = list[j + 1]
            if (x.later >= size || p.beat >= size) {
                // Nothing to tell them by but how they ended, or that nobody else never pads.
                if (x.later == p.beat && (size > 0 || next.cut && next.fresh)) maybe += Link(j, p.at, size == 0)
            } else {
                val due = beat(x.later, next.at)
                if (p.exact && next.exact) {
                    // Some hosts lose a frame where they cut.
                    if ((beat(p.beat, p.at) - due + size + 1) % size <= 2) maybe += Link(j, p.at, true)
                } else {
                    for (at in p.low..p.high) if (beat(p.beat, at) == due) maybe += Link(j, at, false)
                }
            }
            j--
        }
        // It may be chance, so rather one that cannot be an advert: too long, or not at its beginning.
        val best = maybe.firstOrNull { !list[it.from].fresh || time(list[it.from + 1].at) - time(list[it.from].at) > LONGEST }
            ?: maybe.firstOrNull()
        if (best != null) p.at = best.at
        return best
    }

    /**
     * What was stitched in, as far as it is certain by now.
     *
     * @param told Length of the episode according to its feed, 0 when that cannot be relied upon.
     * @param bytes Size of the whole file, 0 when unknown.
     */
    fun judge(told: Double = 0.0, bytes: Long = 0): Verdict {
        if (n == 0 && !ended) return Verdict(emptyList(), 0.0)
        val total = if (ended) seconds else length(bytes)
        // As long as it should be, so nothing was added.
        val untouched = told > 0 && total > 0 && abs(total - told) < 1.5
        if (!able || untouched) return Verdict(emptyList(), Double.POSITIVE_INFINITY)
        val list = pieces()
        val links = list.indices.map { origin(list, it) }
        fun until(k: Int) = if (k + 1 < list.size) list[k + 1].at else n
        val long = DoubleArray(list.size) { time(until(it)) - time(list[it].at) }
        // The episode is the longest recording, with all that it goes on from and all that goes on from it. When that
        // one could be an advert, the episode is rather what goes on than what begins.
        val top = long.indices.maxBy { long[it] }
        val underway = if (long[top] > LONGEST) null else long.indices.filter { !list[it].fresh && !list[it].portion }.maxByOrNull { long[it] }
        val episode = BooleanArray(list.size) { it == (underway ?: top) }
        do {
            var changed = false
            links.forEachIndexed { k, link ->
                if (link != null && episode[k] != episode[link.from]) {
                    episode[k] = true
                    episode[link.from] = true
                    changed = true
                }
            }
        } while (changed)
        list.forEachIndexed { k, p -> if (p.portion && !episode[k]) p.fresh = true }
        val proven = BooleanArray(list.size)
        links.forEachIndexed { k, link ->
            if (link == null || !episode[k]) return@forEachIndexed
            for (j in link.from + 1 until k) if (!episode[j] && (link.sure || long[j] <= LONGEST)) proven[j] = true
        }
        // A teaser before the first adverts looks like one of them until the episode goes on from it. Once something has
        // been running that is too long for an advert, nothing before it will turn out to belong to the episode.
        val running = if (ended) list.size else long.indexOfLast { it > LONGEST } + 1
        var likely = list.indices.filter {
            it < running && !episode[it] && !proven[it] && list[it].fresh && long[it] <= LONGEST
        }
        if (told > 0 && total > told) {
            val extra = total - told - list.indices.sumOf { if (proven[it]) long[it] else 0.0 }
            likely = weigh(list, likely, long, extra, episode, proven)
        }
        val inserts = ArrayList<Span>()
        for (k in list.indices) {
            if (!proven[k] && k !in likely) continue
            val span = Span(time(list[k].at), time(until(k)))
            val before = inserts.lastOrNull()
            if (before != null && abs(before.to - span.from) < 0.05) inserts[inserts.lastIndex] = Span(before.from, span.to)
            else inserts += span
        }
        return Verdict(
            inserts = inserts.filter { it.to - it.from >= 1 || it.to < seconds - 0.1 },
            settled = if (ended) Double.POSITIVE_INFINITY else if (running > 0) time(until(running - 1)) else 0.0,
        )
    }

    /** Some episodes are made of several recordings themselves. The feed says how much is left to be explained. */
    private fun weigh(
        list: List<Piece>,
        likely: List<Int>,
        long: DoubleArray,
        extra: Double,
        episode: BooleanArray,
        proven: BooleanArray,
    ): List<Int> {
        val sum = likely.sumOf { long[it] }
        if (ended && sum < extra - 4) {
            // An advert longer than usual?
            val big = list.indices.firstOrNull {
                !episode[it] && !proven[it] && list[it].fresh && it !in likely && abs(sum + long[it] - extra) < 2.5
            }
            return if (big == null) likely else likely + big
        }
        if (sum <= extra + 4 || likely.size > 14) return likely
        var best: List<Int>? = null
        var bestOff = 0.0
        for (set in (1 shl likely.size) - 1 downTo 0) {
            val some = likely.filterIndexed { x, _ -> set shr x and 1 == 1 }
            val off = abs(some.sumOf { long[it] } - extra)
            val chosen = best
            if (off <= 4 && (chosen == null || some.size > chosen.size || some.size == chosen.size && off < bestOff)) {
                best = some
                bestOff = off
            }
        }
        return best ?: likely
    }

    private class Bits(private val bytes: ByteArray, from: Int) {
        private var at = from * 8

        fun read(count: Int): Int {
            var value = 0
            repeat(count) {
                value = value shl 1 or (bytes[at shr 3].toInt() shr (7 - (at and 7)) and 1)
                at++
            }
            return value
        }

        fun skip(count: Int) {
            at += count
        }
    }

    companion object {
        /** Longest stretch, in seconds, that is taken for an advert without proof. */
        const val LONGEST = 130.0

        /** Longest interruption of an episode. */
        private const val BREAK = 600.0

        /** Fewer frames than this don't make a recording. */
        private const val SCRAP = 13

        /** This many frames settle the beat. */
        private const val SETTLED = 60

        /** With more odd frames than this, the episode was not made with LAME and its reservoir says nothing. */
        private const val FEW = 60

        /** The position of every so many frames is remembered. */
        private const val STEP = 128

        private const val PAD = 512
        private const val ODD = 1024
        private const val SHUT = 2048
        private const val MUTE = 4096
        private const val LEVELS = 8

        /** How many frames in a row make the fingerprint of a moment. */
        private const val PRINT = 3
        private const val FNV = 0x811c9dc5.toInt()

        private val KBPS = arrayOf(
            intArrayOf(0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320),
            intArrayOf(0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160),
        )
        private val RATES = intArrayOf(44100, 48000, 32000)

        private fun mix(hash: Int, byte: Int) = (hash xor byte) * 0x01000193

        private fun header(b: ByteArray, i: Int): Header? {
            if (b[i] != 0xff.toByte() || b[i + 1].toInt() and 0xe0 != 0xe0) return null
            val version = b[i + 1].toInt() shr 3 and 3
            val index = b[i + 2].toInt() shr 4 and 15
            val speed = b[i + 2].toInt() shr 2 and 3
            if (version == 1 || b[i + 1].toInt() shr 1 and 3 != 1 || index == 0 || index == 15 || speed == 3) return null
            val mpeg1 = version == 3
            val kbps = KBPS[if (mpeg1) 0 else 1][index]
            val rate = RATES[speed] / (if (mpeg1) 1 else if (version == 2) 2 else 4)
            val mono = b[i + 3].toInt() shr 6 and 3 == 3
            val crc = if (b[i + 1].toInt() and 1 == 1) 0 else 2
            val padded = b[i + 2].toInt() shr 1 and 1 == 1
            return Header(
                length = (if (mpeg1) 144000 else 72000) * kbps / rate + (if (padded) 1 else 0),
                padded = padded,
                kbps = kbps,
                rate = rate,
                mpeg1 = mpeg1,
                mono = mono,
                crc = crc,
                side = 4 + crc + if (mpeg1) (if (mono) 17 else 32) else if (mono) 9 else 17,
            )
        }

        /** Which frames of a recording get an extra byte, until it repeats. Empty when none ever does. */
        private fun rhythm(kbps: Int, rate: Int, perFrame: Int): IntArray {
            val part = (perFrame * 125L * kbps % rate).toInt()
            if (part == 0) return IntArray(0)
            var a = rate
            var b = part
            while (b > 0) a = b.also { b = a % b }
            var lag = 0
            return IntArray(rate / a) {
                val padded = lag < 0
                if (padded) lag += rate
                lag -= part
                if (padded) 1 else 0
            }
        }
    }
}
