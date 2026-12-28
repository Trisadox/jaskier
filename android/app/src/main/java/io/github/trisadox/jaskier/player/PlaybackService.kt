package io.github.trisadox.jaskier.player

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.KeyEvent
import androidx.annotation.MainThread
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.media3.common.Player
import androidx.media3.common.util.Util
import androidx.media3.datasource.DataSourceBitmapLoader
import androidx.media3.session.CommandButton
import androidx.media3.session.DefaultMediaNotificationProvider
import androidx.media3.session.MediaLibraryService
import androidx.media3.session.MediaSession
import io.github.trisadox.jaskier.JaskierApp
import io.github.trisadox.jaskier.MainActivity
import io.github.trisadox.jaskier.R
import io.github.trisadox.jaskier.jaskier
import io.github.trisadox.jaskier.widget.JaskierWidget

/** Keeps the [PlayerEngine] alive in the background and connects it with the system through a media session. */
class PlaybackService : MediaLibraryService() {
    private lateinit var player: PlayerEngine
    private lateinit var session: MediaLibrarySession
    private val main = Handler(Looper.getMainLooper())

    override fun onCreate() {
        super.onCreate()
        val notifications = DefaultMediaNotificationProvider.Builder(this)
            .setChannelId(CHANNEL)
            .setChannelName(R.string.channel_playback)
            .build()
        notifications.setSmallIcon(R.drawable.ic_lute)
        setMediaNotificationProvider(notifications)
        setListener(object : Listener {
            override fun onForegroundServiceStartNotAllowedException() {
                // Playing on would end with the process, at a moment nobody chose.
                Log.w(TAG, "The system does not allow playback to start in the background")
                player.pause()
            }
        })

        player = PlayerEngine(jaskier)
        player.onChange = ::refreshWidget
        val limit = MediaSession.getBitmapDimensionLimit(this)
        val covers = DataSourceBitmapLoader.Builder(this)
            .setDataSourceFactory(player.sources)
            .setMaximumOutputDimension(limit * 2 - 1)
            .build()
        session = MediaLibrarySession.Builder(this, player.player, Library(jaskier))
            .setSessionActivity(openApp())
            .setBitmapLoader(covers)
            .setMediaButtonPreferences(buttons(SkipSteps.load(this)))
            .build()
        // Otherwise only done for controllers that bind. When the system restarts the service by itself, a headset can
        // reach the session without one, and playback would run without its notification and foreground status.
        addSession(session)
        running = this
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaLibrarySession = session

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == Intent.ACTION_MEDIA_BUTTON) main.postDelayed(::keepPromise, PROMISE_MS)
        return super.onStartCommand(intent, flags, startId)
    }

    /**
     * Whoever starts a service for playback owes the system a notification within seconds, or the app is shut down as
     * faulty. That is also true when nothing comes of it, for example because a phone call holds the audio focus.
     */
    @SuppressLint("InlinedApi") // ServiceCompat leaves the type out where it does not exist.
    private fun keepPromise() {
        if (isPlaybackOngoing()) return
        NotificationManagerCompat.from(this).createNotificationChannel(
            NotificationChannelCompat.Builder(CHANNEL, NotificationManagerCompat.IMPORTANCE_LOW)
                .setName(getString(R.string.channel_playback))
                .build(),
        )
        val notice = NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_lute)
            .setContentTitle(getString(R.string.app_name))
            .build()
        try {
            ServiceCompat.startForeground(this, NOTICE, notice, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        } catch (e: IllegalStateException) {
            Log.i(TAG, "Not started for playback", e)
        }
    }

    /** The app was swiped away: go on if something is playing, otherwise leave no trace. */
    override fun onTaskRemoved(rootIntent: Intent?) {
        if (!isPlaybackOngoing() || !player.playing) pauseAllPlayersAndStopSelf()
    }

    override fun onDestroy() {
        running = null
        main.removeCallbacksAndMessages(null)
        session.release()
        player.release()
        refreshWidget()
        super.onDestroy()
    }

    private fun refreshWidget() = JaskierWidget.refresh(this)

    private fun setSkips(steps: SkipSteps) {
        player.setSkips(steps)
        session.setMediaButtonPreferences(buttons(steps))
    }

    private fun buttons(steps: SkipSteps): List<CommandButton> = listOf(
        CommandButton.Builder(backIcon(steps.back))
            .setPlayerCommand(Player.COMMAND_SEEK_BACK)
            .setDisplayName(resources.getQuantityString(R.plurals.skip_back, steps.back, steps.back))
            .setSlots(CommandButton.SLOT_BACK)
            .build(),
        CommandButton.Builder(forwardIcon(steps.forward))
            .setPlayerCommand(Player.COMMAND_SEEK_FORWARD)
            .setDisplayName(resources.getQuantityString(R.plurals.skip_forward, steps.forward, steps.forward))
            .setSlots(CommandButton.SLOT_FORWARD)
            .build(),
        CommandButton.Builder(CommandButton.ICON_NEXT)
            .setPlayerCommand(Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM)
            .setDisplayName(getString(R.string.next_episode))
            .setSlots(CommandButton.SLOT_FORWARD_SECONDARY, CommandButton.SLOT_OVERFLOW)
            .build(),
    )

    private fun backIcon(seconds: Int) = when (seconds) {
        5 -> CommandButton.ICON_SKIP_BACK_5
        10 -> CommandButton.ICON_SKIP_BACK_10
        15 -> CommandButton.ICON_SKIP_BACK_15
        30 -> CommandButton.ICON_SKIP_BACK_30
        else -> CommandButton.ICON_SKIP_BACK
    }

    private fun forwardIcon(seconds: Int) = when (seconds) {
        5 -> CommandButton.ICON_SKIP_FORWARD_5
        10 -> CommandButton.ICON_SKIP_FORWARD_10
        15 -> CommandButton.ICON_SKIP_FORWARD_15
        30 -> CommandButton.ICON_SKIP_FORWARD_30
        else -> CommandButton.ICON_SKIP_FORWARD
    }

    private fun openApp(): PendingIntent = PendingIntent.getActivity(
        this,
        0,
        Intent(this, MainActivity::class.java),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    /** The rest of the app lives in the same process and talks to the running player directly, on the main thread. */
    @MainThread
    companion object {
        private const val TAG = "JaskierPlayback"
        private const val CHANNEL = "playback"
        private const val NOTICE = 1003
        private const val PROMISE_MS = 2_000L
        private var running: PlaybackService? = null

        val engine: PlayerEngine? get() = running?.player

        /** Whether pressing play would lead to sound: something is loaded, or a queue is waiting to be resumed. */
        fun canPlay(app: JaskierApp): Boolean = engine?.track != null || app.queue.load() != null

        fun setSkips(context: Context, steps: SkipSteps) {
            steps.save(context)
            running?.setSkips(steps)
        }

        /** Stops for good. Whoever is still connected keeps the service, but no longer the system. */
        fun stop() {
            running?.run {
                player.clear()
                stopSelf()
            }
        }

        fun browseTreeChanged(folders: Int) {
            running?.session?.notifyChildrenChanged(Library.ROOT, folders, null)
        }

        /** Play or pause from outside the app's own UI, starting the service if there is something to play. */
        fun toggle(context: Context) {
            val engine = engine
            if (engine?.playing == true) return engine.pause()
            if (!canPlay(context.jaskier)) return
            val key = KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_MEDIA_PLAY)
            val intent = Intent(context, PlaybackService::class.java)
                .setAction(Intent.ACTION_MEDIA_BUTTON)
                .putExtra(Intent.EXTRA_KEY_EVENT, key)
            try {
                ContextCompat.startForegroundService(context, intent)
            } catch (e: IllegalStateException) {
                Log.w(TAG, "The system does not allow playback to start in the background", e)
            }
        }
    }
}
