package io.github.trisadox.jaskier.player

import android.content.Context
import androidx.core.content.edit

/** How far the skip buttons go, in seconds. */
data class SkipSteps(val back: Int, val forward: Int) {
    fun save(context: Context) = preferences(context).edit {
        putInt(BACK, back)
        putInt(FORWARD, forward)
    }

    companion object {
        private const val BACK = "skipBack"
        private const val FORWARD = "skipForward"
        private val ALLOWED = 1..600

        fun of(back: Double, forward: Double) =
            SkipSteps(back.toInt().coerceIn(ALLOWED), forward.toInt().coerceIn(ALLOWED))

        fun load(context: Context): SkipSteps =
            preferences(context).let { SkipSteps(it.getInt(BACK, 15), it.getInt(FORWARD, 30)) }

        private fun preferences(context: Context) = context.getSharedPreferences("player", Context.MODE_PRIVATE)
    }
}
