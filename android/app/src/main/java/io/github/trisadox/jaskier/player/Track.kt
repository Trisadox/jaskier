package io.github.trisadox.jaskier.player

import io.github.trisadox.jaskier.util.number
import io.github.trisadox.jaskier.util.text
import org.json.JSONArray
import org.json.JSONObject

/** One queued episode as the web UI describes it (`NativeTrack` in src/player/native.ts). Times are seconds. */
data class Track(
    val id: String,
    val podcastId: String,
    val url: String,
    val title: String = "",
    val podcastTitle: String = "",
    val artwork: String = "",
    val duration: Double = 0.0,
    val startAt: Double = 0.0,
    val skipIntro: Double = 0.0,
    val skipOutro: Double = 0.0,
    val speed: Float = 1f,
    val trimSilence: Boolean = false,
    /** How much louder than it was recorded; 1 is unchanged. */
    val volume: Float = 1f,
    val skipAds: Boolean = false,
    val skipCredits: Boolean = false,
    /** Length according to the feed, or 0 where that cannot be relied upon. */
    val told: Double = 0.0,
    /** What the scribe noted: a fingerprint of the moment where the credits begin, or -1 ... */
    val creditsPrint: Long = -1,
    /** ... and how many seconds of the show follow it. */
    val creditsLength: Double = 0.0,
    val genres: List<String> = emptyList(),
) {
    /** Where to begin: the resume point, or past the intro on a fresh listen. */
    val start: Double get() = if (startAt > 0) startAt else skipIntro

    /** The moment that counts as the end of a recording that is [length] seconds long. */
    fun endOf(length: Double): Double {
        val end = length - skipOutro
        // An outro that would swallow the whole (short) episode is a show setting that does not fit it.
        return if (skipOutro > 0 && end > skipIntro) end else length
    }

    /** Like [start], but starts over when the resume point lies at or beyond the end of the real recording. */
    fun startWithin(length: Double): Double = when {
        start < endOf(length) - 1 -> start
        skipIntro < endOf(length) - 1 -> skipIntro
        else -> 0.0
    }

    fun toJson(): JSONObject = JSONObject()
        .put("id", id)
        .put("podcastId", podcastId)
        .put("url", url)
        .put("title", title)
        .put("podcastTitle", podcastTitle)
        .put("artwork", artwork)
        .put("duration", duration)
        .put("startAt", startAt)
        .put("skipIntro", skipIntro)
        .put("skipOutro", skipOutro)
        .put("speed", speed.toDouble())
        .put("trimSilence", trimSilence)
        .put("volume", volume.toDouble())
        .put("skipAds", skipAds)
        .put("skipCredits", skipCredits)
        .put("told", told)
        .putOpt("credits", if (creditsPrint < 0) null else JSONArray(listOf(creditsLength, creditsPrint)))
        .put("genres", JSONArray(genres))

    companion object {
        val SPEEDS = 0.25f..5f
        val VOLUMES = 1f..4f

        /** Null when the track cannot be played or identified. */
        fun from(json: JSONObject): Track? {
            val id = json.text("id")
            val url = json.text("url").trim()
            if (id.isEmpty() || url.isEmpty()) return null
            val genres = json.optJSONArray("genres")
            val credits = json.optJSONArray("credits")
            // Queues that were saved before version 0.4 only knew a boost that was on or off.
            val usual = if (json.optBoolean("boost")) 2.0 else 1.0
            return Track(
                id = id,
                podcastId = json.text("podcastId"),
                url = url,
                title = json.text("title"),
                podcastTitle = json.text("podcastTitle"),
                artwork = json.text("artwork"),
                duration = json.number("duration").coerceAtLeast(0.0),
                startAt = json.number("startAt").coerceAtLeast(0.0),
                skipIntro = json.number("skipIntro").coerceAtLeast(0.0),
                skipOutro = json.number("skipOutro").coerceAtLeast(0.0),
                speed = json.number("speed", 1.0).toFloat().coerceIn(SPEEDS),
                trimSilence = json.optBoolean("trimSilence"),
                volume = json.number("volume", usual).toFloat().coerceIn(VOLUMES),
                skipAds = json.optBoolean("skipAds"),
                skipCredits = json.optBoolean("skipCredits"),
                told = json.number("told").coerceAtLeast(0.0),
                creditsPrint = credits?.optLong(1, -1) ?: -1,
                creditsLength = credits?.optDouble(0, 0.0) ?: 0.0,
                genres = genres?.let { list -> List(list.length()) { list.optString(it) } }.orEmpty(),
            )
        }
    }
}
