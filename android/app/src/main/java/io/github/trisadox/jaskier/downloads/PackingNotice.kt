package io.github.trisadox.jaskier.downloads

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.net.toUri
import io.github.trisadox.jaskier.MainActivity
import io.github.trisadox.jaskier.R
import io.github.trisadox.jaskier.jaskier
import kotlin.math.roundToInt

/** One notification for a whole order of episodes. */
internal object PackingNotice {
    private const val CHANNEL = "downloads"
    private const val NOTIFICATION = 3001
    private var shown = false

    fun show(context: Context, done: Int, total: Int, progress: Double) {
        val stop = PendingIntent.getBroadcast(context, 0, Intent(context, StopPacking::class.java), PendingIntent.FLAG_IMMUTABLE)
        post(context) {
            setContentTitle(context.getString(R.string.packing))
            setContentText(context.getString(R.string.packing_progress, done, total))
            setProgress(1000, (progress * 1000).roundToInt(), false)
            setOngoing(true)
            addAction(0, context.getString(R.string.stop), stop)
        }
    }

    fun finish(context: Context, count: Int) {
        if (count == 0) return hide(context)
        post(context) {
            setContentTitle(context.getString(R.string.packed))
            setContentText(context.resources.getQuantityString(R.plurals.packed_count, count, count))
            setAutoCancel(true)
        }
        shown = false
    }

    fun hide(context: Context) {
        if (shown) NotificationManagerCompat.from(context).cancel(NOTIFICATION)
        shown = false
    }

    @SuppressLint("MissingPermission") // areNotificationsEnabled covers POST_NOTIFICATIONS.
    private fun post(context: Context, fill: NotificationCompat.Builder.() -> Unit) {
        val manager = NotificationManagerCompat.from(context)
        if (!manager.areNotificationsEnabled()) return
        manager.createNotificationChannel(
            NotificationChannelCompat.Builder(CHANNEL, NotificationManagerCompat.IMPORTANCE_LOW)
                .setName(context.getString(R.string.channel_downloads))
                .build(),
        )
        val open = Intent(context, MainActivity::class.java)
            .setAction(Intent.ACTION_VIEW)
            .setData("jaskier://open/journal?tab=satchel".toUri())
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val notification = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_lute)
            .setColor(ContextCompat.getColor(context, R.color.jaskier_gold))
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setOnlyAlertOnce(true)
            .setContentIntent(PendingIntent.getActivity(context, 0, open, flags))
            .apply(fill)
            .build()
        manager.notify(NOTIFICATION, notification)
        shown = true
    }
}

/** The stop button in that notification. */
class StopPacking : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        context.jaskier.downloads.stopBatch()
    }
}
