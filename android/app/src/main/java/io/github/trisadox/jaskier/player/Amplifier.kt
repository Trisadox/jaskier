package io.github.trisadox.jaskier.player

import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor.AudioFormat
import androidx.media3.common.audio.AudioProcessor.UnhandledAudioFormatException
import androidx.media3.common.audio.BaseAudioProcessor
import java.nio.ByteBuffer
import java.nio.ShortBuffer
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/** Makes quiet recordings louder than the phone's own volume control can. */
internal class Amplifier : BaseAudioProcessor() {
    private val limiter = Limiter()

    /** 1 leaves the sound as it is. May be changed at any time, from any thread. */
    var volume: Float by limiter::volume

    override fun onConfigure(inputAudioFormat: AudioFormat): AudioFormat =
        if (inputAudioFormat.encoding == C.ENCODING_PCM_16BIT) inputAudioFormat
        else throw UnhandledAudioFormatException(inputAudioFormat)

    override fun queueInput(inputBuffer: ByteBuffer) {
        val output = replaceOutputBuffer(inputBuffer.remaining())
        val format = inputAudioFormat
        limiter.amplify(inputBuffer.asShortBuffer(), output.asShortBuffer(), format.channelCount, format.sampleRate)
        output.position(output.position() + inputBuffer.remaining()).flip()
        inputBuffer.position(inputBuffer.limit())
    }
}

/**
 * Raises the volume and holds back what would become too loud, so that a whisper is lifted but a shout does not crackle.
 * The sound is looked at in moments of about 3 ms. Before each one the gain has already come down to what it can take,
 * and afterwards it recovers slowly enough not to be noticed.
 */
internal class Limiter {
    @Volatile var volume = 1f
    private var gain = 1f

    fun amplify(input: ShortBuffer, output: ShortBuffer, channels: Int, rate: Int) {
        val volume = volume
        if (volume == 1f && gain == 1f) {
            output.put(input)
            return
        }
        val count = input.remaining()
        val moment = max(1, rate / MOMENTS) * channels

        /** The most that the moment starting there can take. */
        fun bearable(from: Int): Float {
            var peak = 1
            for (i in from until min(from + moment, count)) peak = max(peak, abs(input.get(i).toInt()))
            return min(volume, CEILING / peak)
        }
        var here = bearable(0)
        gain = min(gain, here)
        var from = 0
        while (from < count) {
            val to = min(from + moment, count)
            val next = if (to < count) bearable(to) else here
            val target = minOf(gain * RECOVERY, here, next)
            val step = (target - gain) / (to - from)
            for (i in from until to) {
                gain += step
                output.put((input.get(i) * gain).toInt().coerceIn(-32768, 32767).toShort())
            }
            gain = target
            here = next
            from = to
        }
    }

    private companion object {
        const val MOMENTS = 350
        const val CEILING = 31_800f

        /** Per moment: about half a second for 10 dB. */
        const val RECOVERY = 1.0066f
    }
}
