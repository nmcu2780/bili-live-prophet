package prophet.core.bilibili

import io.ktor.client.HttpClient
import io.ktor.client.request.forms.submitForm
import io.ktor.client.request.get
import io.ktor.client.request.parameter
import io.ktor.http.Parameters
import io.ktor.http.encodeURLParameter
import io.ktor.http.parameters
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonPrimitive
import prophet.core.MarketException

// 官方「哔哩哔哩预测广场」：站内统一开的预测，和直播间预言是两套东西：
// 投多少硬币自己定，猜对的人按投入数量和时间瓜分整个奖池。

@Serializable
data class PlazaTag(@SerialName("classify_id") val id: Int, val name: String)

enum class PlazaState(val label: String) { All("全部"), Open("进行中"), Closed("已封盘"), Settled("已开奖") }

/** code：接口里的编号 */
enum class PlazaOrder(val label: String, internal val code: Int) { Hot("最热", 0), Closing("即将封盘", 3), People("人数最多", 2), Pool("奖池最高", 1) }

sealed interface PlazaCard {
    val id: Long
    val title: String

    /** 接口拼好的一句话：奖池、封盘时间等 */
    val note: String
}

data class PlazaTopic(override val id: Long, override val title: String, override val note: String, val description: String, val banner: String) : PlazaCard

data class PlazaOption(val index: Int, val name: String, val percent: Int, val answer: Boolean)

data class PlazaPredict(
    override val id: Long, override val title: String, override val note: String, val state: PlazaState, val options: List<PlazaOption>,
) : PlazaCard

/** 我投的一注；gain：开奖后的净收益，没开奖为 null */
data class PlazaBet(val option: Int, val coins: Int, val gain: Double?)

/** 一道预测的详情；要登录 */
data class PlazaDetail(
    val state: PlazaState,
    val options: List<PlazaOption>,
    val pool: String,
    val people: String,
    val closeText: String,
    val settleText: String,
    val balance: Double,
    val bets: List<PlazaBet>,
)

/** 我在预测市场的总成绩；balance、accuracy 没有时为 null */
data class PlazaMine(
    val balance: Double?,
    /** 近半年盈亏 */
    val profit: Double,
    /** 准确率，百分比 */
    val accuracy: Double?,
    val invested: Double,
    val returned: Double,
)

enum class PlazaRecordType(val label: String) { All("全部"), Settled("已开奖"), Unsettled("未开奖") }

/** 我参与过的一道预测；time：开奖时间，没开奖是封盘时间。profit 都是净收益，没开奖为 null */
data class PlazaRecord(
    val id: Long, val title: String, val state: PlazaState, val pool: String, val time: Long, val profit: Double?,
    val options: List<Pair<String, Double?>>,
)

data class PlazaRecords(val list: List<PlazaRecord>, val total: Int)

data class PlazaPage(val cards: List<PlazaCard>, val more: Boolean)

@Serializable
private data class RawTags(val list: List<PlazaTag> = emptyList())

@Serializable
private data class RawPage(val list: List<RawCard>? = null, @SerialName("has_more") val more: Boolean = false)

@Serializable
private data class RawCard(val predict: RawPredict? = null, val group: RawGroup? = null) {
    fun toCard(): PlazaCard? = when {
        predict != null -> PlazaPredict(
            predict.id, predict.title, predict.note, PlazaState.entries.getOrElse(predict.state) { PlazaState.All },
            predict.options.orEmpty().map { it.toOption() },
        )
        group != null -> PlazaTopic(group.id, group.title, group.note, group.description, group.cardBanner.ifEmpty { group.banner })
        else -> null
    }
}

@Serializable
private data class RawPredict(
    val id: Long, val title: String = "", val state: Int = 0, val options: List<RawOption>? = null,
    @SerialName("display_text") val note: String = "",
)

@Serializable
private data class RawOption(
    @SerialName("opt_idx") val index: Int = 0,
    @SerialName("opt_desc") val name: String = "",
    val percent: String = "0",
    @SerialName("is_answer") val answer: Boolean = false,
) {
    fun toOption() = PlazaOption(index, name, percent.toDoubleOrNull()?.toInt() ?: 0, answer)
}

/** 详情和投注的返回；投注的返回里只有变了的那几项 */
@Serializable
private data class RawDetail(
    val state: Int = 0,
    val options: List<RawOption>? = null,
    @SerialName("total_coin") val pool: String = "",
    @SerialName("people_cnt") val people: String = "",
    @SerialName("close_time") val closeText: String = "",
    @SerialName("settle_text") val settleText: String = "",
    @SerialName("coin_balance") val balance: Double = 0.0,
    @SerialName("user_bets") val bets: List<RawBet>? = null,
)

@Serializable
private data class RawBet(@SerialName("opt_idx") val option: Int = 0, val coins: Double = 0.0, val gain: Double = 0.0)

@Serializable
private data class RawEstimate(val predicted: Double = 0.0)

// 「我的」页的数字，页面上当成数字或文字都行，这里也都收

private fun JsonPrimitive?.number() = this?.content?.toDoubleOrNull()

@Serializable
private data class RawOverview(
    val balance: JsonPrimitive? = null, @SerialName("half_year_profit") val profit: JsonPrimitive? = null, val accuracy: JsonPrimitive? = null,
)

@Serializable
private data class RawCoins(@SerialName("total_cost") val cost: JsonPrimitive? = null, @SerialName("total_award") val award: JsonPrimitive? = null)

@Serializable
private data class RawRecords(val list: List<RawRecord>? = null, val page: RawTotal = RawTotal())

@Serializable
private data class RawTotal(val total: Int = 0)

@Serializable
private data class RawRecord(
    @SerialName("predict_id") val id: Long,
    val title: String = "",
    @SerialName("show_status") val status: Int = 1,
    @SerialName("pool_coins") val pool: JsonPrimitive? = null,
    @SerialName("close_time") val closeAt: Long = 0,
    @SerialName("answer_time") val answerAt: Long = 0,
    @SerialName("total_profit") val profit: JsonPrimitive? = null,
    val options: List<Option>? = null,
) {
    @Serializable
    data class Option(@SerialName("opt_desc") val name: String = "", val profit: JsonPrimitive? = null)

    fun toRecord(): PlazaRecord {
        val state = PlazaState.entries.getOrNull(status)?.takeIf { it != PlazaState.All } ?: PlazaState.Open
        val done = state == PlazaState.Settled
        return PlazaRecord(
            id, title, state, pool?.content.orEmpty(), if (done) answerAt else closeAt, profit.number().takeIf { done },
            options.orEmpty().map { o -> o.name to o.profit.number().takeIf { done } },
        )
    }
}

@Serializable
private data class RawGroup(
    val id: Long, val title: String = "", val description: String = "", val banner: String = "",
    @SerialName("card_banner") val cardBanner: String = "", @SerialName("display_text") val note: String = "",
)

class BiliPlaza(private val http: HttpClient, private val session: () -> BiliSession?) {
    suspend fun tags(): List<PlazaTag> = network { http.get("$BASE/tags") { browser(session()) } }.data().decode<RawTags>().list

    /** page 从 1 开始；shown：已经显示过的，接口据此去重 */
    suspend fun list(tag: Int, state: PlazaState, order: PlazaOrder, page: Int, shown: List<PlazaCard>) = fetch(
        parameters {
            append("scene", "1")
            append("classify_id", "$tag")
            append("order_type", "${order.code}")
            paging(state, page, shown)
        },
    )

    /** 一个专题里的预测 */
    suspend fun topic(id: Long, state: PlazaState, page: Int, shown: List<PlazaCard>) = fetch(
        parameters {
            append("scene", "2")
            append("group_id", "$id")
            paging(state, page, shown)
        },
    )

    suspend fun detail(id: Long): PlazaDetail {
        val d: RawDetail = network {
            http.get("$BASE/detail") {
                browser(session())
                parameter("predict_id", id)
            }
        }.data().decode()
        val state = PlazaState.entries.getOrElse(d.state) { PlazaState.All }
        return PlazaDetail(
            state, d.options.orEmpty().map { it.toOption() }, d.pool, d.people, d.closeText, d.settleText, d.balance,
            // 接口里收益的单位是 1/100 硬币
            d.bets.orEmpty().map { PlazaBet(it.option, it.coins.toInt(), if (state == PlazaState.Settled) it.gain / 100 else null) },
        )
    }

    suspend fun mine(): PlazaMine {
        val o: RawOverview = mineApi("overview").decode()
        val c: RawCoins = mineApi("coin/records", "pn" to 1, "ps" to 1).decode()
        return PlazaMine(
            o.balance.number(), o.profit.number() ?: 0.0, o.accuracy.number()?.takeIf { it >= 0 }, c.cost.number() ?: 0.0, c.award.number() ?: 0.0,
        )
    }

    /** page 从 1 开始 */
    suspend fun records(type: PlazaRecordType, page: Int): PlazaRecords {
        val raw: RawRecords = mineApi("records", "type" to type.ordinal, "pn" to page, "ps" to PAGE_SIZE).decode()
        return PlazaRecords(raw.list.orEmpty().map { it.toRecord() }, raw.page.total)
    }

    private suspend fun mineApi(path: String, vararg params: Pair<String, Int>) = network {
        http.get("$BASE/mine/$path") {
            browser(session())
            params.forEach { (k, v) -> parameter(k, v) }
        }
    }.data()

    /** 投 coins 个硬币、猜对时预计拿到多少（含本金）；只是按现在的奖池估的 */
    suspend fun estimate(id: Long, option: Int, coins: Int): Double = network {
        http.get("$BASE/calc") {
            browser(session())
            parameter("predict_id", id)
            parameter("opt_idx", option)
            parameter("coins", coins)
        }
    }.data().decode<RawEstimate>().predicted

    /** 投注，不能撤回。没有抛异常才是成功；网络错误时不确定成没成，要重新取详情看 */
    suspend fun bet(id: Long, option: Int, coins: Int) {
        require(coins in 1..MAX_COINS)
        val s = session() ?: throw MarketException("还没登录 B 站", -101)
        val form = parameters {
            append("predict_id", "$id")
            append("opt_idx", "$option")
            append("coins", "$coins")
            append("csrf", s.csrf)
        }
        try {
            network { http.submitForm("$BASE/bet", form) { browser(s) } }.data()
        } catch (e: MarketException) {
            if (e.code == -352 || e.code == -401) throw MarketException("B 站要求人机验证，这一注请到 B 站 App 里投", e.code)
            throw e
        }
    }

    private fun io.ktor.http.ParametersBuilder.paging(state: PlazaState, page: Int, shown: List<PlazaCard>) {
        append("state_filter", "${state.ordinal}")
        append("displayed_list", shown.filterIsInstance<PlazaPredict>().joinToString(",") { "${it.id}" })
        append("page", "$page")
        append("page_size", "$PAGE_SIZE")
    }

    private suspend fun fetch(params: Parameters): PlazaPage {
        val raw: RawPage = network { http.submitForm("$BASE/list", params) { browser(session()) } }.data().decode()
        return PlazaPage(raw.list.orEmpty().mapNotNull { it.toCard() }, raw.more)
    }

    companion object {
        /** 每个选项最多投这么多 */
        const val MAX_COINS = 5000
        internal const val PAGE_SIZE = 20

        private const val BASE = "https://api.bilibili.com/x/act-community/predict"

        /** 官方页面里这道预测的详情 */
        fun url(predictId: Long) =
            "https://www.bilibili.com/blackboard/era/FrfMUTqjlci54bkq.html?navhide=1&tabType=predictDetail&predictId=$predictId"
    }
}

/** 在 B 站 App 里打开 */
fun biliLiveLink(roomId: Long) = "bilibili://live/$roomId"
fun biliBrowserLink(url: String) = "bilibili://browser?url=${url.encodeURLParameter()}"
