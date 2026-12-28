package io.github.trisadox.jaskier.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Shader
import android.os.Bundle
import android.view.View
import android.widget.RemoteViews
import androidx.annotation.MainThread
import androidx.core.content.edit
import androidx.core.graphics.createBitmap
import io.github.trisadox.jaskier.MainActivity
import io.github.trisadox.jaskier.R
import io.github.trisadox.jaskier.jaskier
import io.github.trisadox.jaskier.player.PlaybackService
import java.util.concurrent.Executors

/** The current episode, a play button and the listener's standing on the home screen. */
class JaskierWidget : AppWidgetProvider() {
    /** `setWidget` in src/player/native.ts. */
    data class Status(val rank: String, val level: Int, val streak: Int, val bounty: String)

    private data class Scene(
        val title: String?,
        val podcast: String?,
        val artwork: String?,
        val playing: Boolean,
        val status: Status,
    )

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == TOGGLE) PlaybackService.toggle(context) else super.onReceive(context, intent)
    }

    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) = redraw(context)

    override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) =
        redraw(context)

    private fun redraw(context: Context) {
        val pending: PendingResult? = goAsync()
        refresh(context, always = true) { pending?.finish() }
    }

    @MainThread
    companion object {
        private const val TOGGLE = "io.github.trisadox.jaskier.TOGGLE"
        private const val COVER_SIZE = 256
        private const val COMPACT_BELOW_DP = 68

        private val painter = Executors.newSingleThreadExecutor { Thread(it, "jaskier-widget") }
        private var shown: Scene? = null

        fun setStatus(context: Context, status: Status) {
            preferences(context).edit {
                putString("rank", status.rank)
                putInt("level", status.level)
                putInt("streak", status.streak)
                putString("bounty", status.bounty)
            }
            refresh(context)
        }

        /** Draws the widget again if there is one and something about it changed. */
        fun refresh(context: Context, always: Boolean = false, whenDone: () -> Unit = {}) {
            val app = context.jaskier
            val engine = PlaybackService.engine
            val playing = engine?.playing == true
            val running = engine?.track
            painter.execute {
                val track = running ?: app.queue.load()?.current
                val scene = Scene(track?.title, track?.podcastTitle, track?.artwork, playing, status(app))
                val manager = AppWidgetManager.getInstance(app)
                val ids = manager?.getAppWidgetIds(ComponentName(app, JaskierWidget::class.java)) ?: IntArray(0)
                if (ids.isNotEmpty() && (always || scene != shown)) {
                    shown = scene
                    val known = scene.artwork.isNullOrEmpty() || app.covers.cached(scene.artwork) != null
                    draw(app, manager, ids, scene, withCover = known)
                    whenDone()
                    if (!known) draw(app, manager, ids, scene, withCover = true)
                } else {
                    whenDone()
                }
            }
        }

        private fun draw(app: Context, manager: AppWidgetManager, ids: IntArray, scene: Scene, withCover: Boolean) {
            val cover = scene.artwork?.takeIf { withCover && it.isNotEmpty() }
                ?.let { app.jaskier.covers.bitmap(it, COVER_SIZE) }
                ?.let(::rounded)
            for (id in ids) {
                val height = manager.getAppWidgetOptions(id).getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT)
                manager.updateAppWidget(id, views(app, scene, cover, compact = height in 1 until COMPACT_BELOW_DP))
            }
        }

        private fun views(context: Context, scene: Scene, cover: Bitmap?, compact: Boolean): RemoteViews {
            val views = RemoteViews(context.packageName, R.layout.widget)
            val standing = standing(context, scene.status)
            views.setTextViewText(R.id.widget_title, scene.title ?: context.getString(R.string.app_name))
            views.setTextViewText(R.id.widget_podcast, scene.podcast ?: context.getString(R.string.widget_idle))
            views.setTextViewText(R.id.widget_standing, standing)
            views.setViewVisibility(
                R.id.widget_standing, if (standing.isEmpty() || compact) View.GONE else View.VISIBLE,
            )
            if (cover != null) views.setImageViewBitmap(R.id.widget_cover, cover)
            else views.setImageViewResource(R.id.widget_cover, R.drawable.widget_cover)

            views.setViewVisibility(R.id.widget_toggle, if (scene.title == null) View.GONE else View.VISIBLE)
            views.setImageViewResource(R.id.widget_toggle, if (scene.playing) R.drawable.ic_pause else R.drawable.ic_play)
            views.setContentDescription(
                R.id.widget_toggle, context.getString(if (scene.playing) R.string.pause else R.string.play),
            )
            val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            val toggle = Intent(context, JaskierWidget::class.java).setAction(TOGGLE)
            views.setOnClickPendingIntent(R.id.widget_toggle, PendingIntent.getBroadcast(context, 0, toggle, flags))
            val open = Intent(context, MainActivity::class.java)
            views.setOnClickPendingIntent(android.R.id.background, PendingIntent.getActivity(context, 0, open, flags))
            return views
        }

        /** For example "Bard, level 7 · 12-day streak · Finish two chapters". */
        private fun standing(context: Context, status: Status): String = listOfNotNull(
            when {
                status.level <= 0 -> status.rank
                status.rank.isEmpty() -> context.getString(R.string.widget_level, status.level)
                else -> context.getString(R.string.widget_rank, status.rank, status.level)
            },
            if (status.streak > 0) context.getString(R.string.widget_streak, status.streak) else null,
            status.bounty,
        ).filter { it.isNotEmpty() }.joinToString(" · ")

        private fun rounded(cover: Bitmap): Bitmap {
            val result = createBitmap(cover.width, cover.height)
            val paint = Paint(Paint.ANTI_ALIAS_FLAG)
            paint.shader = BitmapShader(cover, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP)
            val radius = cover.width / 8f
            Canvas(result).drawRoundRect(0f, 0f, cover.width.toFloat(), cover.height.toFloat(), radius, radius, paint)
            return result
        }

        private fun status(context: Context) = preferences(context).let {
            Status(
                rank = it.getString("rank", null).orEmpty(),
                level = it.getInt("level", 0),
                streak = it.getInt("streak", 0),
                bounty = it.getString("bounty", null).orEmpty(),
            )
        }

        private fun preferences(context: Context) = context.getSharedPreferences("widget", Context.MODE_PRIVATE)
    }
}
