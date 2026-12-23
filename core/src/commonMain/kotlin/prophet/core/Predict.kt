package prophet.core

import kotlin.math.roundToInt
import kotlinx.serialization.Serializable

/** percent：这个选项占奖池的百分比，不知道时为 null */
@Serializable
data class PredictOption(val name: String, val percent: Int?, val answer: Boolean = false) {
    /**
     * 猜对时每投 100 币大约净赚多少：猜对的人按投入瓜分整个奖池。
     * 实际还看投得早晚，越早分得越多，所以只是大概。
     */
    val gainPer100 get() = percent?.takeIf { it > 0 }?.let { (10_000.0 / it).roundToInt() - 100 }
}

/** 我投的一个选项；profit：净收益，没开奖为 null */
@Serializable
data class PredictBet(val name: String, val profit: Double?)

/** 我参与过的一道官方市场的题。time：开奖时间，没开奖是封盘时间 */
data class Predict(
    val id: Long, val title: String, val options: List<PredictOption>, val status: Status, val pool: String, val time: Long,
    /** 我投过的选项 */
    val bets: List<PredictBet> = emptyList(), val profit: Double? = null,
)
