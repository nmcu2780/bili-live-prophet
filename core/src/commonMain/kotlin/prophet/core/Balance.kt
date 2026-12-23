package prophet.core

import kotlinx.serialization.Serializable

// 余额走势。余额只在记录时才知道（快照），历史给出每一注的时间和变化；第一张快照之前用收益倒推，标为「估算」。
// 下注时门票先扣、结算时才算输赢：走势只看结算后的余额，在押的门票算作还在余额里。

@Serializable
data class BalancePoint(val t: Long, val v: Int)

data class BetEvent(val t: Long, val change: Int, val ticket: Int)

data class SeriesPoint(val t: Long, val v: Int, val estimated: Boolean)

/** 已下注、还没结算的门票 */
fun pendingStake(questions: List<Question>) =
    questions.filter { it.mine > 0 && (it.status == Status.Open || it.status == Status.Closed) }.sumOf { it.ticket }

private const val PENDING_WINDOW = 3 * 3600

/** tickets 里能否挑出几个加起来正好等于 target */
private fun subsetSum(tickets: List<Int>, target: Int): Boolean {
    if (target > 100_000) return false
    val can = BooleanArray(target + 1)
    can[0] = true
    for (t in tickets) {
        if (t <= 0) continue
        for (s in target downTo t) if (can[s - t]) can[s] = true
    }
    return can[target]
}

/**
 * 扩展旧版本的快照记的是接口原始余额，下注后、结算前会少掉在押门票。从后往前推每张快照当时在押多少，
 * 正好等于之后几小时内结算的某几注门票之和才加回去（否则多半是签到等其他收支）。
 */
fun settleSnapshots(snaps: List<BalancePoint>, bets: List<BetEvent>): List<BalancePoint> {
    val out = snaps.toMutableList()
    var pendingNext = 0
    for (i in snaps.size - 2 downTo 0) {
        val a = snaps[i]
        val b = snaps[i + 1]
        val p = b.v - a.v - bets.filter { it.t > a.t && it.t <= b.t }.sumOf { it.change } + pendingNext
        pendingNext =
            if (p > 0 && subsetSum(bets.filter { it.t > a.t && it.t <= a.t + PENDING_WINDOW }.map { it.ticket }, p)) p else 0
        if (pendingNext != 0) out[i] = a.copy(v = a.v + pendingNext)
    }
    return out
}

/**
 * 合成余额序列（时间升序），第一个点是第一件事发生前的余额。
 * 有快照时遇到一注加上收益，遇到快照校准到快照值；没有快照时以 latest（当前余额）为终点倒推，全部算估算。
 */
fun balanceSeries(snaps: List<BalancePoint>, bets: List<BetEvent>, latest: BalancePoint?): List<SeriesPoint> {
    val sorted = bets.sortedBy { it.t }
    val points = settleSnapshots(snaps.sortedBy { it.t }, sorted)
    val anchor = points.firstOrNull() ?: latest ?: return emptyList()
    val hasSnaps = points.isNotEmpty()

    var v = anchor.v - sorted.filter { !hasSnaps || it.t <= anchor.t }.sumOf { it.change }
    val t0 = minOf(sorted.firstOrNull()?.t ?: anchor.t, anchor.t)
    val out = mutableListOf(SeriesPoint(t0, v, !hasSnaps || t0 < anchor.t))
    var bi = 0
    var si = 0
    while (bi < sorted.size || si < points.size) {
        val b = sorted.getOrNull(bi)
        val s = points.getOrNull(si)
        if (b != null && (s == null || b.t <= s.t)) {
            v += b.change
            out += SeriesPoint(b.t, v, !hasSnaps || b.t <= anchor.t)
            bi++
        } else if (s != null) {
            v = s.v
            out += SeriesPoint(s.t, v, false)
            si++
        }
    }
    return out
}

/** 只保留 from 之后的点；之前的余额折成 from 时刻的起点 */
fun clipSeries(points: List<SeriesPoint>, from: Long): List<SeriesPoint> {
    val firstIn = points.indexOfFirst { it.t >= from }
    if (firstIn == 0) return points
    val before = (if (firstIn == -1) points.lastOrNull() else points[firstIn - 1]) ?: return emptyList()
    return listOf(before.copy(t = from)) + if (firstIn == -1) emptyList() else points.drop(firstIn)
}

enum class ChartRange(val label: String, private val days: Int?) {
    Today("今日", 0), Week("7 天", 7), Month("30 天", 30), All("全部", null);

    /** 起点（秒）；null = 全部 */
    fun from(nowSec: Long): Long? = when (days) {
        null -> null
        0 -> localTime(nowSec).date.startSec()
        else -> nowSec - days * 86400L
    }
}

/** 余额面板要显示的数 */
data class BalanceView(
    /** 当前实际余额 */
    val current: Int?,
    /** 今日变化（按结算后的余额） */
    val today: Int,
    val todayPct: Double?,
    val pending: Int,
    val points: List<SeriesPoint>,
)

fun balanceView(
    snaps: List<BalancePoint>,
    bets: List<BetEvent>,
    coins: Int?,
    pending: Int,
    range: ChartRange,
    nowSec: Long,
): BalanceView {
    val latest = coins?.let { BalancePoint(nowSec, it + pending) }
    val all = balanceSeries(snaps, bets, latest)
    val dayStart = localTime(nowSec).date.startSec()
    val start = (all.lastOrNull { it.t < dayStart } ?: all.firstOrNull())?.v
    val now = latest?.v ?: all.lastOrNull()?.v
    val today = if (start != null && now != null) now - start else 0
    var points = range.from(nowSec)?.let { clipSeries(all, it) } ?: all
    points.lastOrNull()?.let { if (it.t < nowSec) points = points + SeriesPoint(nowSec, now ?: it.v, false) }
    return BalanceView(coins ?: all.lastOrNull()?.v, today, start?.takeIf { it > 0 }?.let { today * 100.0 / it }, pending, points)
}
