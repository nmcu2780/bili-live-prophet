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

data class PlayerTitle(val title: String, val comment: String)

/** 根据战绩评定称号 */
fun playerTitle(s: Summary): PlayerTitle {
    if (s.played < TITLE_MIN_GAMES) {
        return PlayerTitle("新手", "先去多打几场再来看看吧。（已结算 ${s.played} / $TITLE_MIN_GAMES 局）")
    }
    val rate = s.wins * 100.0 / s.played
    return when {
        rate >= 95 -> PlayerTitle("赌神", "你无敌了，这么玩谁玩得过你啊。")
        rate >= 80 -> PlayerTitle("赌怪", "我们一般只会用两个字形容这种人，【土块】")
        rate >= 50 && s.gain > 0 -> PlayerTitle("高手", "玩这么多场还能赢，看来你很勇哦")
        rate >= 50 -> PlayerTitle("混子", "蹭局势拿到不少胜率，那收益怎么办呢？")
        rate >= 20 && s.gain > 0 -> PlayerTitle("赔率厨", "老老实实下注，很枯燥吧。")
        rate >= 20 -> PlayerTitle("赌徒", "还好你是在这里玩硬币……")
        else -> PlayerTitle("韭菜", "天台风好冷……")
    }
}
