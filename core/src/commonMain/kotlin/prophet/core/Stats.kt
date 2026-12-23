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
    /** 赢的注一共赚了多少、输的注一共亏了多少（都是正数） */
    val won: Int = 0,
    val lost: Int = 0,
    /** 参与且已开奖的题一共花了多少门票 */
    val staked: Int = 0,
    /** 单独一注最多赚、最多亏多少；没有盈亏为 0 */
    val best: Int = 0,
    val worst: Int = 0,
    /** 分得出人多人少、已开奖的题；其中人多的一边赢的 */
    val sided: Int = 0,
    val hotWins: Int = 0,
    /** 平均每题多少人投注；不知道为 null */
    val people: Int? = null,
) {
    val rate get() = pct(wins, played)

    /**
     * 盈亏比：总共赢的 ÷ 总共输的，大于 1 就是赚。没输过为无穷大，没有盈亏为 null。
     * 不用「平均每次赢 ÷ 平均每次输」：预言常常是胜率高、每次赢得少，那样算赚钱的人也会小于 1。
     */
    val profitFactor: Double? get() = if (lost > 0) won.toDouble() / lost else if (won > 0) Double.POSITIVE_INFINITY else null

    /** 平均每注赚多少 */
    val average: Double? get() = if (played > 0) gain.toDouble() / played else null
}

const val TITLE_MIN_GAMES = 20

/** condition：怎么获得，给用户看；from：盈亏比至少多少 */
class PlayerTitle(val title: String, val condition: String, val comment: String, internal val from: Double)

/** 从上往下，符合哪个算哪个 */
val PLAYER_TITLES = listOf(
    PlayerTitle("赌神", "盈亏比 3 以上", "你无敌了，这么玩谁玩得过你啊。", 3.0),
    PlayerTitle("赌怪", "盈亏比 2–3", "我们一般只会用两个字形容这种人，【土块】", 2.0),
    PlayerTitle("高手", "盈亏比 1.5–2", "玩这么多场还能赢，看来你很勇哦", 1.5),
    PlayerTitle("赔率厨", "盈亏比 1–1.5", "老老实实下注，很枯燥吧。", 1.0),
    PlayerTitle("混子", "盈亏比 0.8–1", "蹭来蹭去差一点回本，那收益怎么办呢？", 0.8),
    PlayerTitle("赌徒", "盈亏比 0.5–0.8", "还好你是在这里玩硬币……", 0.5),
    PlayerTitle("韭菜", "盈亏比不到 0.5", "天台风好冷……", 0.0),
)

/** 根据盈亏比评定称号 */
fun playerTitle(s: Summary): PlayerTitle {
    if (s.played < TITLE_MIN_GAMES) {
        return PlayerTitle("新手", "结算不到 $TITLE_MIN_GAMES 局", "先去多打几场再来看看吧。（已结算 ${s.played} / $TITLE_MIN_GAMES 局）", 0.0)
    }
    val factor = s.profitFactor ?: 0.0
    return PLAYER_TITLES.first { factor >= it.from }
}
