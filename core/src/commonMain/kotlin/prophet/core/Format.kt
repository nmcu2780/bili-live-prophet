package prophet.core

import kotlin.math.abs
import kotlin.math.roundToLong
import kotlin.time.Instant
import kotlinx.datetime.DatePeriod
import kotlinx.datetime.LocalDate
import kotlinx.datetime.LocalDateTime
import kotlinx.datetime.TimeZone
import kotlinx.datetime.TimeZoneContext
import kotlinx.datetime.atStartOfDayIn
import kotlinx.datetime.isoDayNumber
import kotlinx.datetime.minus
import kotlinx.datetime.number
import kotlinx.datetime.plus
import kotlinx.datetime.toLocalDateTime

private fun pad(n: Int) = n.toString().padStart(2, '0')

fun localTime(sec: Long, tz: TimeZone = TimeZoneContext.System.currentTimeZone()): LocalDateTime =
    Instant.fromEpochSeconds(sec).toLocalDateTime(tz)

/** 这一天零点（秒） */
fun LocalDate.startSec(tz: TimeZone = TimeZoneContext.System.currentTimeZone()) = atStartOfDayIn(tz).epochSeconds

fun LocalDate.next() = plus(DatePeriod(days = 1))
fun LocalDate.previous() = minus(DatePeriod(days = 1))

/** 秒 -> YYYY-MM-DD HH:mm:ss */
fun fmtTime(sec: Long, tz: TimeZone = TimeZoneContext.System.currentTimeZone()): String {
    if (sec == 0L) return ""
    val d = localTime(sec, tz)
    return "${d.date} ${pad(d.hour)}:${pad(d.minute)}:${pad(d.second)}"
}

/** 秒 -> MM-DD HH:mm */
fun fmtShort(sec: Long, tz: TimeZone = TimeZoneContext.System.currentTimeZone()) = fmtTime(sec, tz).drop(5).take(11)

/** 剩余秒数 -> mm:ss，超过一小时 h:mm:ss；到点了返回空串 */
fun fmtClock(left: Long): String {
    if (left <= 0) return ""
    val mmss = "${pad((left % 3600 / 60).toInt())}:${pad((left % 60).toInt())}"
    return if (left >= 3600) "${left / 3600}:$mmss" else mmss
}

fun fmtSigned(n: Int) = if (n > 0) "+$n" else "$n"

/** 保留一位小数 */
fun fmt1(v: Double): String {
    val t = (abs(v) * 10).roundToLong()
    return "${if (v < 0 && t > 0) "-" else ""}${t / 10}.${t % 10}"
}

/** 最多一位小数，整数不带小数点 */
fun fmtNum(v: Double) = fmt1(v).removeSuffix(".0")

fun fmtSigned(v: Double) = if (v > 0) "+${fmtNum(v)}" else fmtNum(v)

/** 保留两位小数 */
fun fmt2(v: Double): String {
    val t = (abs(v) * 100).roundToLong()
    return "${if (v < 0 && t > 0) "-" else ""}${t / 100}.${pad((t % 100).toInt())}"
}

/** 千分位 */
fun fmtInt(n: Long): String {
    val s = abs(n).toString().reversed().chunked(3).joinToString(",").reversed()
    return if (n < 0) "-$s" else s
}

/** 一万以上显示「1.4w」 */
fun fmtCount(n: Int): String = if (n < 10_000) "$n" else "${fmt1(n / 10_000.0).removeSuffix(".0")}w"

fun fmtBytes(n: Long) = when {
    n < 1024 -> "$n B"
    n < 1024 * 1024 -> "${fmt1(n / 1024.0)} KB"
    else -> "${fmt1(n / 1024.0 / 1024.0)} MB"
}

/** 分隔线上的日期：今天 / 昨天 / 11月28日 周五（跨年时带年份） */
fun dayLabel(sec: Long, nowSec: Long, tz: TimeZone = TimeZoneContext.System.currentTimeZone()): String {
    if (sec == 0L) return "时间未知"
    val d = localTime(sec, tz).date
    val today = localTime(nowSec, tz).date
    if (d == today) return "今天"
    if (d == today.minus(DatePeriod(days = 1))) return "昨天"
    val year = if (d.year == today.year) "" else "${d.year}年"
    return "$year${d.month.number}月${d.day}日 周${"一二三四五六日"[d.dayOfWeek.isoDayNumber - 1]}"
}

/** 投注量的显示方式 */
enum class CoinMode(val label: String) { People("人数"), Coins("硬币"), Both("硬币|人数") }

/** 一边的投注量；门票未知时只能显示人数 */
fun fmtStake(people: Int, ticket: Int, mode: CoinMode): String {
    if (mode == CoinMode.People || ticket == 0) return fmtCount(people)
    val coins = fmtCount(people * ticket)
    return if (mode == CoinMode.Coins) coins else "$coins|${fmtCount(people)}"
}
