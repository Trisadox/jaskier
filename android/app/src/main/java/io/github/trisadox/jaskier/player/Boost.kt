package io.github.trisadox.jaskier.player

import android.media.audiofx.LoudnessEnhancer
import android.util.Log
import androidx.media3.common.C

/** Makes quiet voices louder. Some devices refuse the effect; playback then simply goes on without it. */
internal class Boost {
    private var session = C.AUDIO_SESSION_ID_UNSET
    private var effect: LoudnessEnhancer? = null

    var enabled = false
        set(value) {
            if (field == value) return
            field = value
            apply()
        }

    /** The effect belongs to one audio session, so it has to follow when the player gets a new one. */
    fun attach(session: Int) {
        if (this.session == session) return
        release()
        this.session = session
        apply()
    }

    fun release() {
        try {
            effect?.release()
        } catch (e: RuntimeException) {
            Log.w(TAG, "The loudness effect did not go quietly", e)
        }
        effect = null
    }

    private fun apply() {
        if (!enabled || session == C.AUDIO_SESSION_ID_UNSET) return release()
        if (effect != null) return
        try {
            effect = LoudnessEnhancer(session).also {
                it.setTargetGain(GAIN_MB)
                it.enabled = true
            }
        } catch (e: RuntimeException) {
            Log.w(TAG, "This device does not support the loudness effect", e)
            release()
        }
    }

    private companion object {
        const val TAG = "JaskierBoost"
        /** +6 dB in millibels. */
        const val GAIN_MB = 600
    }
}
