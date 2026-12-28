package io.github.trisadox.jaskier.util

import kotlin.math.roundToLong
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** Text of [name], or "" when it is missing or null (`optString` would return the word "null"). */
internal fun JSONObject.text(name: String): String = if (isNull(name)) "" else optString(name)

internal fun JSONObject.number(name: String, fallback: Double = 0.0): Double =
    optDouble(name, fallback).let { if (it.isFinite()) it else fallback }

internal fun JSONObject.list(name: String): List<JSONObject> = optJSONArray(name)?.objects().orEmpty()

internal fun JSONArray.objects(): List<JSONObject> = (0 until length()).mapNotNull(::optJSONObject)

internal fun <T> Iterable<T>.toJsonArray(transform: (T) -> Any): JSONArray =
    JSONArray().also { array -> forEach { array.put(transform(it)) } }

internal fun parseJson(text: String?): JSONObject? = try {
    text?.let(::JSONObject)
} catch (_: JSONException) {
    null
}

/** Milliseconds are precise enough for every number that crosses the bridge. */
internal fun Double.rounded(): Double = (this * 1000).roundToLong() / 1000.0
