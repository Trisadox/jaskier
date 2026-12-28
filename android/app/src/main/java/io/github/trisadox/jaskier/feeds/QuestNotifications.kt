package io.github.trisadox.jaskier.feeds

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.net.toUri
import io.github.trisadox.jaskier.MainActivity
import io.github.trisadox.jaskier.R
import io.github.trisadox.jaskier.jaskier

/** One notification per podcast with news, bundled under a summary. */
object QuestNotifications {
    private const val CHANNEL = "quests"
    private const val GROUP = "quests"
    private const val NOTIFICATION = 2001
    private const val SUMMARY = 2002
    private const val LINES = 6

    @SuppressLint("MissingPermission") // areNotificationsEnabled covers POST_NOTIFICATIONS.
    fun post(context: Context, news: List<Pair<WatchedFeed, List<FeedScanner.Item>>>) {
        val manager = NotificationManagerCompat.from(context)
        if (news.isEmpty() || !manager.areNotificationsEnabled()) return
        manager.createNotificationChannel(
            NotificationChannelCompat.Builder(CHANNEL, NotificationManagerCompat.IMPORTANCE_DEFAULT)
                .setName(context.getString(R.string.channel_quests))
                .setDescription(context.getString(R.string.channel_quests_description))
                .build(),
        )
        for ((feed, episodes) in news) {
            val text = headline(context, episodes)
            val style = if (episodes.size == 1) {
                NotificationCompat.BigTextStyle().bigText(text)
            } else {
                NotificationCompat.InboxStyle().also { box -> episodes.take(LINES).forEach { box.addLine(it.title) } }
            }
            val notification = builder(context)
                .setContentTitle(feed.title)
                .setContentText(text)
                .setStyle(style)
                .setLargeIcon(context.jaskier.covers.bitmap(feed.artwork, 256))
                .setContentIntent(open(context, feed.podcastId))
                .setWhen(episodes.first().publishedAt)
                .setShowWhen(true)
                .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_SUMMARY)
                .build()
            manager.notify(feed.podcastId, NOTIFICATION, notification)
        }
        val box = NotificationCompat.InboxStyle()
        news.take(LINES).forEach { (feed, episodes) -> box.addLine("${feed.title}: ${episodes.first().title}") }
        val all = news.flatMap { it.second }
        val summary = builder(context)
            .setContentTitle(context.getString(R.string.channel_quests))
            .setContentText(if (news.size == 1) headline(context, all) else count(context, all.size))
            .setStyle(box)
            .setContentIntent(open(context, news.singleOrNull()?.first?.podcastId))
            .setGroupSummary(true)
            .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_SUMMARY)
            .build()
        manager.notify(SUMMARY, summary)
    }

    private fun headline(context: Context, episodes: List<FeedScanner.Item>): String =
        if (episodes.size == 1) context.getString(R.string.new_quest, episodes[0].title) else count(context, episodes.size)

    private fun count(context: Context, count: Int): String =
        context.resources.getQuantityString(R.plurals.new_quests, count, count)

    private fun builder(context: Context) = NotificationCompat.Builder(context, CHANNEL)
        .setSmallIcon(R.drawable.ic_lute)
        .setColor(ContextCompat.getColor(context, R.color.jaskier_gold))
        .setCategory(NotificationCompat.CATEGORY_RECOMMENDATION)
        .setGroup(GROUP)
        .setAutoCancel(true)

    private fun open(context: Context, podcastId: String?): PendingIntent {
        val intent = Intent(context, MainActivity::class.java)
        if (podcastId != null) {
            intent.action = Intent.ACTION_VIEW
            intent.data = "jaskier://podcast/${Uri.encode(podcastId)}".toUri()
        }
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        return PendingIntent.getActivity(context, 0, intent, flags)
    }
}
