package rig

import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * Formats dates and times the way the TypeScript rig does (`Date.toLocaleString` / `toLocaleDateString` with Intl options),
 * through the platform's own locale data. Options it does not know fail loudly instead of printing something near.
 */
class JvmIntl(private val locale: String, private val zone: ZoneId) : Intl {
    private val DATE_FIELDS = setOf("weekday", "year", "month", "day")
    private val TIME_FIELDS = setOf("hour", "minute", "second")
    private val KNOWN = DATE_FIELDS + TIME_FIELDS + setOf("hour12", "locale")
    private val BARE_DATE = Regex("^\\d{4}-\\d{2}-\\d{2}$")

    override fun dateTime(value: Any, options: Map<String, Any?>): String {
        val has = options.keys.any { it in DATE_FIELDS || it in TIME_FIELDS }
        val o = if (has) options else options + mapOf("year" to "numeric", "month" to "numeric", "day" to "numeric", "hour" to "numeric", "minute" to "numeric", "second" to "numeric")
        return format(value, o, utcForBareDate = false)
    }

    override fun date(value: Any, options: Map<String, Any?>): String {
        val o = if (options.keys.any { it in DATE_FIELDS }) options else options + mapOf("year" to "numeric", "month" to "numeric", "day" to "numeric")
        return format(value, o, utcForBareDate = true)
    }

    private fun format(value: Any, o: Map<String, Any?>, utcForBareDate: Boolean): String {
        for (k in o.keys) if (k !in KNOWN) throw IllegalArgumentException("ctx.intl: the option '$k' is not supported on this target")
        val loc = Locale.forLanguageTag((o["locale"] as String?) ?: locale)
        val bare = value is String && BARE_DATE.matches(value.trim())
        val at = parse(value, if (bare && utcForBareDate) ZoneOffset.UTC else zone) ?: return "Invalid Date"
        // Newer CLDR writes a narrow no-break space before AM and PM. Browsers keep an ordinary space (they patch it back), and the
        // recorded specs have the ordinary one, so the app does too.
        return DateTimeFormatter.ofPattern(pattern(o, loc), loc).format(at).replace('\u202f', ' ')
    }

    private fun check(o: Map<String, Any?>, k: String, vararg ok: String) {
        val v = o[k] as String? ?: return
        if (v !in ok) throw IllegalArgumentException("ctx.intl: $k '$v' is not supported on this target")
    }

    /**
     * The locale's own pattern for the fields asked for (CLDR, through the JDK), then widened or narrowed to what was asked:
     * the JDK only knows each skeleton in one width.
     */
    private fun pattern(o: Map<String, Any?>, loc: Locale): String {
        check(o, "weekday", "short", "long", "narrow")
        check(o, "year", "numeric", "2-digit")
        check(o, "month", "numeric", "2-digit", "short", "long", "narrow")
        check(o, "day", "numeric", "2-digit")
        check(o, "hour", "numeric", "2-digit")
        check(o, "minute", "numeric", "2-digit")
        check(o, "second", "numeric", "2-digit")
        val hour12 = o["hour12"] as? Boolean
        val sb = StringBuilder()
        // The JDK wants the letters in CLDR's own order: year, month, weekday, day.
        if (o["year"] != null) sb.append("y")
        if (o["month"] != null) sb.append(if (o["month"] == "numeric" || o["month"] == "2-digit") "M" else "MMM")
        if (o["weekday"] != null) sb.append("E")
        if (o["day"] != null) sb.append("d")
        if (o["hour"] != null) sb.append(when (hour12) { true -> "h"; false -> "H"; null -> "j" })
        if (o["minute"] != null) sb.append("m")
        if (o["second"] != null) sb.append("s")
        val base = java.time.format.DateTimeFormatterBuilder.getLocalizedDateTimePattern(sb.toString(), java.time.chrono.IsoChronology.INSTANCE, loc)
        val withHour = o["hour"] != null
        fun width(letter: Char): Int? = when (letter) {
            'E', 'c' -> when (o["weekday"]) { "long" -> 4; "narrow" -> 5; else -> 3 }
            'y', 'u' -> if (o["year"] == "2-digit") 2 else 1
            'M', 'L' -> when (o["month"]) { "numeric" -> 1; "2-digit" -> 2; "long" -> 4; "narrow" -> 5; else -> 3 }
            'd' -> if (o["day"] == "2-digit") 2 else 1
            'h', 'H', 'K', 'k' -> if (o["hour"] == "2-digit") 2 else null
            'm' -> if (o["minute"] == "2-digit" || withHour) 2 else 1
            's' -> if (o["second"] == "2-digit" || withHour) 2 else 1
            else -> null
        }
        val out = StringBuilder()
        var i = 0
        var quoted = false
        while (i < base.length) {
            val c = base[i]
            if (c == '\'') { quoted = !quoted; out.append(c); i++; continue }
            if (quoted || !c.isLetter()) { out.append(c); i++; continue }
            var j = i
            while (j < base.length && base[j] == c) j++
            val w = width(c)
            out.append(if (w == null) base.substring(i, j) else c.toString().repeat(w))
            i = j
        }
        return out.toString()
    }

    /** What `new Date(value)` makes of it, shown in `zoneFor`. null when it is not a date at all. */
    private fun parse(value: Any, zoneFor: ZoneId): ZonedDateTime? = try {
        when (value) {
            is ZonedDateTime -> value.withZoneSameInstant(zoneFor)
            is Number -> Instant.ofEpochMilli(value.toLong()).atZone(zoneFor)
            is String -> {
                val t = value.trim()
                val s = if (BARE_DATE.matches(t)) t else t.replace(Regex("^(\\d{4}-\\d{2}-\\d{2}) "), "$1T").replace(Regex("T(.*[0-9])([+-]\\d{2})$"), "T$1$2:00")
                when {
                    BARE_DATE.matches(s) -> LocalDate.parse(s).atStartOfDay(ZoneOffset.UTC).withZoneSameInstant(zoneFor)
                    Regex("(Z|[+-]\\d{2}:\\d{2})$").containsMatchIn(s) -> OffsetDateTime.parse(s).toInstant().atZone(zoneFor)
                    else -> LocalDateTime.parse(s).atZone(zoneFor)
                }
            }
            else -> null
        }
    } catch (e: Exception) { null }
}
