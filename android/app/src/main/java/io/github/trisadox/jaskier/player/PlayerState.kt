package io.github.trisadox.jaskier.player

import io.github.trisadox.jaskier.util.rounded
import org.json.JSONArray
import org.json.JSONObject

/** `NativeState` in src/player/native.ts. Times are seconds. */
data class PlayerState(
    val trackId: String? = null,
    val index: Int = -1,
    /** What a play/pause button should show: also true while playback waits for data. */
    val playing: Boolean = false,
    val buffering: Boolean = false,
    val position: Double = 0.0,
    val duration: Double = 0.0,
    val buffered: Double = 0.0,
    val speed: Float = 1f,
    val trimSilence: Boolean = false,
    val volume: Float = 1f,
    val adverts: List<Scout.Span> = emptyList(),
    /** Where the story ends and the makers begin to speak, if that is known. */
    val credits: Double? = null,
    val sleep: SleepTimer.Mode = SleepTimer.Off,
    val error: String? = null,
) {
    /** The same situation except for progress and loading, which nobody needs to hear about while the UI is hidden. */
    fun sameSituation(other: PlayerState?): Boolean = other != null &&
        copy(position = 0.0, buffered = 0.0, duration = 0.0, buffering = false) ==
        other.copy(position = 0.0, buffered = 0.0, duration = 0.0, buffering = false)

    fun toJson(): JSONObject = JSONObject()
        .put("active", trackId != null)
        .put("trackId", trackId ?: JSONObject.NULL)
        .put("index", index)
        .put("playing", playing)
        .put("buffering", buffering)
        .put("position", position.rounded())
        .put("duration", duration.rounded())
        .put("buffered", buffered.rounded())
        .put("speed", speed.toDouble().rounded())
        .put("trimSilence", trimSilence)
        .put("volume", volume.toDouble().rounded())
        .put("adverts", JSONArray(adverts.map { JSONArray(listOf(it.from.rounded(), it.to.rounded())) }))
        .put("credits", credits?.rounded() ?: JSONObject.NULL)
        .put("sleep", when (sleep) {
            SleepTimer.Off -> JSONObject().put("mode", "off")
            is SleepTimer.Time -> JSONObject().put("mode", "time").put("endsAt", sleep.endsAt)
            is SleepTimer.Episodes -> JSONObject().put("mode", "episode").put("episodesLeft", sleep.left)
        })
        .putOpt("error", error)
}
