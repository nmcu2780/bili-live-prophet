package prophet.core

import kotlin.math.roundToInt

fun pct(part: Int, total: Int) = if (total == 0) 0 else (part * 100.0 / total).roundToInt()

/** 一批题的汇总；由存储层用 SQL 聚合出来 */
data class Summary(
    val total: Int = 0,
    /** 已开奖 */
    val decided: Int = 0,
    /** 第一个选项赢的题数 */
    val firstWins: Int = 0,
    /** 我参与且已开奖 */
    val played: Int = 0,
    val wins: Int = 0,
    val gain: Int = 0,
) {
    val rate get() = pct(wins, played)
}

const val TITLE_MIN_GAMES = 20

/** condition：怎么获得，给用户看 */
class PlayerTitle(val title: String, val condition: String, val comment: String, internal val matches: (rate: Double, gain: Int) -> Boolean)

/** 从上往下，符合哪个算哪个 */
val PLAYER_TITLES = listOf(
    PlayerTitle("赌神", "胜率 95% 以上", "你无敌了，这么玩谁玩得过你啊。") { rate, _ -> rate >= 95 },
    PlayerTitle("赌怪", "胜率 80%–95%", "我们一般只会用两个字形容这种人，【土块】") { rate, _ -> rate >= 80 },
    PlayerTitle("高手", "胜率 50%–80%，总收益是正的", "玩这么多场还能赢，看来你很勇哦") { rate, gain -> rate >= 50 && gain > 0 },
    PlayerTitle("混子", "胜率 50%–80%，但没赚到", "蹭局势拿到不少胜率，那收益怎么办呢？") { rate, _ -> rate >= 50 },
    PlayerTitle("赔率厨", "胜率 20%–50%，总收益是正的", "老老实实下注，很枯燥吧。") { rate, gain -> rate >= 20 && gain > 0 },
    PlayerTitle("赌徒", "胜率 20%–50%，但没赚到", "还好你是在这里玩硬币……") { rate, _ -> rate >= 20 },
    PlayerTitle("韭菜", "胜率不到 20%", "天台风好冷……") { _, _ -> true },
)

/** 根据战绩评定称号 */
fun playerTitle(s: Summary): PlayerTitle {
    if (s.played < TITLE_MIN_GAMES) {
        return PlayerTitle("新手", "结算不到 $TITLE_MIN_GAMES 局", "先去多打几场再来看看吧。（已结算 ${s.played} / $TITLE_MIN_GAMES 局）") { _, _ -> false }
    }
    val rate = s.wins * 100.0 / s.played
    return PLAYER_TITLES.first { it.matches(rate, s.gain) }
}
