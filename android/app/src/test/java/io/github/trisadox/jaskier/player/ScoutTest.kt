package io.github.trisadox.jaskier.player

import io.github.trisadox.jaskier.util.list
import java.io.ByteArrayOutputStream
import java.io.File
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

/** The same cases as in tests/seams.test.ts. */
class ScoutTest {
    private val cases = JSONObject(File("../../tests/cases/seams.json").readText()).list("cases")

    private fun stitch(case: JSONObject, rate: Int): ByteArray {
        val recordings = case.getJSONObject("recordings")
        val made = recordings.keys().asSequence().associateWith {
            val recording = recordings.getJSONObject(it)
            Forge.forge(it, recording.getInt("frames"), recording.optString("encoder"), rate)
        }
        val file = ByteArrayOutputStream()
        for (part in case.getJSONArray("parts").rows()) {
            made.getValue(part.getString(0)).subList(part.getInt(1), part.getInt(2)).forEach(file::write)
        }
        val other = ByteArray(208).apply { byteArrayOf(-1, -5, 80).copyInto(this) }
        if (case.optBoolean("bitRates")) repeat(2) { file.write(other) }
        return file.toByteArray()
    }

    @Test
    fun `finds the same as its counterpart in TypeScript`() {
        for (case in cases) {
            val rate = case.optInt("rate", 44100)
            fun seconds(frames: Int) = frames * 1152.0 / rate
            val file = stitch(case, rate)
            val from = Math.round(seconds(case.optInt("start")) * Forge.KBPS * 125).toInt()
            val until = case.optInt("until")
            val to = if (until > 0) Math.round(seconds(until) * Forge.KBPS * 125).toInt() else file.size
            val scout = Scout(from.toLong(), if (from > 0) 0 else -1)
            for (i in from until to step 50_000) scout.feed(file, i, minOf(50_000, to - i))
            if (until == 0) scout.end()
            val got = scout.judge(seconds(case.optInt("told")), file.size.toLong()).inserts
            val wanted = case.getJSONArray("expect").rows()
                .map { "%.1f-%.1f".format(seconds(it.getInt(0)), seconds(it.getInt(1))) }
            assertEquals(case.getString("name"), wanted, got.map { "%.1f-%.1f".format(it.from, it.to) })
        }
    }

    private fun JSONArray.rows() = List(length()) { getJSONArray(it) }
}
