package prophet.core

import kotlinx.serialization.Serializable

/** 一个可以开预言的直播间（主播） */
@Serializable
data class Room(val roomId: Long, val anchorId: Long, val anchorName: String)

enum class Status(val label: String) {
    NotStarted("未开始"),
    Open("进行中"),
    Closed("等待结算"),
    Settled("已结束"),
    Cancelled("已取消");

    val final get() = this == Settled || this == Cancelled

    companion object {
        fun of(code: Int) = entries.getOrElse(code) { NotStarted }
    }
}

/**
 * 一道题，和平台无关：选项可以有任意多个。
 * 选项编号从 1 开始，[mine] 和 [correct] 里 0 表示没选 / 没开奖。时间都是秒。
 */
@Serializable
data class Question(
    val id: String,
    val anchorId: Long = 0,
    val roomId: Long = 0,
    val anchorName: String = "",
    val title: String = "",
    val options: List<String> = emptyList(),
    /** 每个选项的投注人数；旧记录可能没有 */
    val counts: List<Int>? = null,
    val ticket: Int = 0,
    val status: Status = Status.NotStarted,
    val correct: Int = 0,
    val mine: Int = 0,
    val openAt: Long = 0,
    val closeAt: Long = 0,
    val settledAt: Long = 0,
    /** 我的余额变化；没参与或还没结算为 null */
    val gain: Int? = null,
) {
    /** 排序和按天分组用的时间 */
    val time get() = firstNonZero(openAt, settledAt, closeAt)

    fun option(side: Int) = options.getOrElse(side - 1) { "" }

    /** 赚 / 亏：已知收益按正负，不知道收益时按押对押错；没参与或没结算为 null */
    val won: Boolean?
        get() = when {
            gain != null -> if (gain == 0) null else gain > 0
            mine == 0 || status != Status.Settled || correct == 0 -> null
            else -> mine == correct
        }
}

/** 某一刻的投注人数；只在人数变化时记一条 */
@Serializable
data class Sample(val t: Long, val counts: List<Int>)

internal fun firstNonZero(vararg v: Long) = v.firstOrNull { it != 0L } ?: 0L

/**
 * 同一道题的新旧两份合并。题目会从不同接口来（直播间列表、我的历史），各自缺一部分字段：
 * 新的为准，新的没有的字段沿用旧的；已经有结果的题不会退回未结算。
 */
fun mergeQuestion(old: Question?, fresh: Question): Question {
    if (old == null) return fresh
    val regress = old.status.final && !fresh.status.final
    return fresh.copy(
        anchorId = firstNonZero(fresh.anchorId, old.anchorId),
        roomId = firstNonZero(fresh.roomId, old.roomId),
        anchorName = fresh.anchorName.ifEmpty { old.anchorName },
        title = fresh.title.ifEmpty { old.title },
        options = fresh.options.ifEmpty { old.options },
        // 历史接口在开奖前给的人数是 0 : 0，没有参考价值
        counts = fresh.counts?.takeIf { it.sum() > 0 || old.counts == null } ?: old.counts,
        ticket = if (fresh.ticket != 0) fresh.ticket else old.ticket,
        status = if (regress) old.status else fresh.status,
        correct = if (fresh.correct != 0) fresh.correct else old.correct,
        mine = if (fresh.mine != 0) fresh.mine else old.mine,
        openAt = firstNonZero(fresh.openAt, old.openAt),
        closeAt = firstNonZero(fresh.closeAt, old.closeAt),
        settledAt = firstNonZero(fresh.settledAt, old.settledAt),
        gain = fresh.gain ?: old.gain,
    )
}
