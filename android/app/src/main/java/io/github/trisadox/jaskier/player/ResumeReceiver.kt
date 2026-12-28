package io.github.trisadox.jaskier.player

import android.content.Context
import android.content.Intent
import androidx.media3.session.MediaButtonReceiver
import io.github.trisadox.jaskier.jaskier

/** Resumes playback from a headset or the system's media controls while the app is not running. */
class ResumeReceiver : MediaButtonReceiver() {
    /** A service that was started for playback has to play, or the system crashes it; so there must be something. */
    override fun shouldStartForegroundService(context: Context, intent: Intent): Boolean =
        PlaybackService.canPlay(context.jaskier)
}
