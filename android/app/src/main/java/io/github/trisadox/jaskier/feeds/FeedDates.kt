package io.github.trisadox.jaskier.feeds

import java.time.DateTimeException
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.ZoneOffset

/** Reads publication dates, including the sloppy ones. Like `Date.parse`, a time without a zone is local. */
object FeedDates {
    private val RFC_822 = Regex(
        """(\d{1,2})[\s-]+([A-Za-z]{3})[A-Za-z.]*[\s-]+(\d{4}|\d{2})""" +
            """(?:[\s,T]+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?)?\s*(?:(?:GMT|UTC)(?=[+-]))?([+-]\d{2}:?\d{2}|[A-Za-z]{1,5})?""",
    )
    private val MONTHS = listOf("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec")
    private val ZONES = mapOf(
        "EST" to -5, "EDT" to -4, "CST" to -6, "CDT" to -5, "MST" to -7, "MDT" to -6, "PST" to -8, "PDT" to -7,
    )

    /** Epoch milliseconds, or null when [text] is not a date. */
    fun parse(text: String): Long? = try {
        rfc822(text) ?: iso8601(text.trim())
    } catch (_: DateTimeException) {
        null
    }

    private fun rfc822(text: String): Long? {
        val (day, name, year, hour, minute, second, zone) = RFC_822.find(text)?.destructured ?: return null
        val month = MONTHS.indexOf(name.lowercase()) + 1
        if (month == 0) return null
        val fullYear = year.toInt().let { if (it >= 100) it else if (it < 70) it + 2000 else it + 1900 }
        val date = LocalDate.of(fullYear, month, day.toInt())
        val time = LocalTime.of(number(hour), number(minute), number(second).coerceAtMost(59))
        return LocalDateTime.of(date, time).atZone(zone(zone)).toInstant().toEpochMilli()
    }

    private fun number(text: String) = text.toIntOrNull() ?: 0

    private fun zone(text: String): ZoneId = when {
        text.isEmpty() -> ZoneId.systemDefault()
        text[0] == '+' || text[0] == '-' -> ZoneOffset.of(text)
        else -> ZoneOffset.ofHours(ZONES[text.uppercase()] ?: 0)
    }

    private fun iso8601(text: String): Long = when {
        text.length <= 10 -> LocalDate.parse(text).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli()
        text.last() == 'Z' || text.drop(10).any { it == '+' || it == '-' } ->
            OffsetDateTime.parse(text.replace(' ', 'T')).toInstant().toEpochMilli()
        else -> LocalDateTime.parse(text.replace(' ', 'T')).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli()
    }
}
