package prophet.core.bilibili

import io.ktor.client.HttpClient
import io.ktor.client.request.HttpRequestBuilder
import io.ktor.client.request.forms.submitForm
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.parameter
import io.ktor.client.statement.HttpResponse
import io.ktor.client.statement.bodyAsText
import io.ktor.client.statement.request
import io.ktor.http.HttpHeaders
import io.ktor.http.parameters
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import prophet.core.LiveRoom
import prophet.core.Market
import prophet.core.MarketException
import prophet.core.Question
import prophet.core.Room
import prophet.core.RoomSnapshot
import prophet.core.Status
import prophet.core.Watched

private const val LIVE = "https://api.live.bilibili.com"
private const val MAIN = "https://api.bilibili.com"
private const val ELDEN = "$LIVE/xlive/app-ucenter/v1/elden"

/** B 站网页接口要求像浏览器一样的请求头 */
const val USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36"

/** 登录 Cookie */
@Serializable
data class BiliSession(val cookies: Map<String, String>) {
    val uid get() = cookies["DedeUserID"]?.toLongOrNull() ?: 0
    internal val csrf get() = cookies["bili_jct"].orEmpty()
    val valid get() = uid != 0L && csrf.isNotEmpty() && !cookies["SESSDATA"].isNullOrEmpty()
}

internal val json = Json {
    ignoreUnknownKeys = true
    coerceInputValues = true
    isLenient = true
}

/** 像网页一样的请求头，带上登录 Cookie */
internal fun HttpRequestBuilder.browser(session: BiliSession?, extra: Map<String, String> = emptyMap()) {
    header(HttpHeaders.UserAgent, USER_AGENT)
    header(HttpHeaders.Referrer, "https://live.bilibili.com/")
    val cookies = session?.cookies.orEmpty() + extra
    if (cookies.isNotEmpty()) header(HttpHeaders.Cookie, cookies.entries.joinToString("; ") { "${it.key}=${it.value}" })
}

internal suspend fun <T> network(block: suspend () -> T): T = try {
    block()
} catch (e: CancellationException) {
    throw e
} catch (e: Exception) {
    throw MarketException("网络错误：${e.message ?: e::class.simpleName}")
}

/** 取出 data；code ≠ 0 时抛 [MarketException] */
internal suspend fun HttpResponse.data(): JsonElement {
    val body = try {
        json.parseToJsonElement(bodyAsText()).jsonObject
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        throw MarketException("响应解析失败 (http ${status.value})")
    }
    val code = body["code"]?.jsonPrimitive?.intOrNull ?: -1
    if (code != 0) {
        val text = if (code == -101) "登录已失效，请重新登录" else body["message"]?.jsonPrimitive?.contentOrNull?.ifEmpty { null } ?: "请求失败"
        throw MarketException("$text (code $code)", code)
    }
    return body["data"] ?: JsonNull
}

internal inline fun <reified T> JsonElement.decode(): T = try {
    json.decodeFromJsonElement(this)
} catch (_: IllegalArgumentException) {
    throw MarketException("返回的数据认不出（接口可能改版了）")
}

@Serializable
private data class RawText(
    val question: String = "",
    @SerialName("answer_a") val a: String = "",
    @SerialName("answer_b") val b: String = "",
)

@Serializable
private data class RawCount(val a: Int = 0, val b: Int = 0)

@Serializable
private data class RawProphet(
    @SerialName("prophet_id") val id: JsonPrimitive? = null,
    @SerialName("prophet_status") val status: Int = 0,
    @SerialName("smh_spend") val ticket: Int = 0,
    @SerialName("count_down_time") val closeAt: Long = 0,
    @SerialName("correct_answer") val correct: Int = 0,
    @SerialName("publish_time") val publishTime: Long = 0,
    @SerialName("push_time") val pushTime: Long = 0,
    val question: RawText? = null,
    @SerialName("answer_count") val counts: RawCount? = null,
)

@Serializable
private data class RawItem(
    private val prophet: RawProphet? = null,
    @SerialName("my_answer") private val mine: Int = 0,
    @SerialName("smh_num_change") private val change: Int = 0,
    @SerialName("anchor_name") private val anchorName: String = "",
) {
    private fun side(v: Int) = if (v == 1 || v == 2) v else 0

    /** room 为 null 时是「我的历史」里的一条 */
    fun toQuestion(room: Room?): Question? {
        val p = prophet ?: return null
        val id = p.id?.contentOrNull?.takeIf { it.isNotEmpty() && it != "0" } ?: return null
        val status = Status.of(p.status)
        return Question(
            id = id,
            anchorId = room?.anchorId ?: 0,
            roomId = room?.roomId ?: 0,
            anchorName = room?.anchorName ?: anchorName,
            title = p.question?.question.orEmpty(),
            options = listOf(p.question?.a.orEmpty().ifEmpty { "能" }, p.question?.b.orEmpty().ifEmpty { "不能" }),
            counts = p.counts?.let { listOf(it.a, it.b) } ?: if (room != null) listOf(0, 0) else null,
            ticket = p.ticket,
            status = status,
            correct = side(p.correct),
            mine = side(mine),
            openAt = p.pushTime,
            closeAt = p.closeAt,
            settledAt = p.publishTime,
            gain = if (room == null && status.final) change else null,
        )
    }
}

@Serializable
private data class RawRoom(val prophets: List<RawItem>? = null, @SerialName("user_smh_num") val balance: Int? = null)

@Serializable
private data class RawHistory(@SerialName("prophet_history") val list: List<RawItem>? = null)

@Serializable
private data class RoomInit(
    @SerialName("room_id") val roomId: Long,
    val uid: Long,
)

@Serializable
private data class RoomNames(@SerialName("by_room_ids") val rooms: Map<String, Name> = emptyMap()) {
    @Serializable
    data class Name(val uname: String = "")
}

@Serializable
private data class RoomStatus(
    @SerialName("room_id") val roomId: Long,
    val uid: Long,
    val uname: String = "",
    val title: String = "",
    @SerialName("live_status") val liveStatus: Int = 0,
    @SerialName("cover_from_user") val cover: String = "",
    val keyframe: String = "",
    val face: String = "",
    @SerialName("area_v2_name") val area: String = "",
    val online: Int = 0,
) {
    fun toLive() = LiveRoom(Room(roomId, uid, uname), title, cover.ifEmpty { keyframe }, face, area, online)
}

@Serializable
private data class RoomPage(val list: List<Item>? = null) {
    @Serializable
    data class Item(
        val roomid: Long,
        val uid: Long,
        val uname: String = "",
        val title: String = "",
        val cover: String = "",
        val face: String = "",
        @SerialName("area_v2_name") val area: String = "",
        val online: Int = 0,
    )
}

@Serializable
private data class DeviceId(@SerialName("b_3") val buvid3: String)

@Serializable
private data class SearchPage(val result: List<Item>? = null) {
    @Serializable
    data class Item(
        val roomid: Long,
        val uid: Long,
        val uname: String = "",
        val title: String = "",
        @SerialName("user_cover") val cover: String = "",
        @SerialName("cover") val keyframe: String = "",
        @SerialName("uface") val face: String = "",
        @SerialName("cate_name") val area: String = "",
        val tags: String = "",
        val online: Int = 0,
        @SerialName("live_status") val liveStatus: Int = 0,
    ) {
        fun toLive() = LiveRoom(
            Room(roomid, uid, plain(uname)), plain(title), https(cover.ifEmpty { keyframe }), https(face), plain(area), online,
            plain(tags).split(',').filter { it.isNotBlank() },
        )
    }
}

private val EM = Regex("</?em[^>]*>")

/** 搜索结果里命中的字用 em 标签包着，特殊字符是转义过的 */
private fun plain(s: String) = s.replace(EM, "").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'").replace("&amp;", "&")

private fun https(url: String) = if (url.startsWith("//")) "https:$url" else url

@Serializable
private data class WatchHistory(val list: List<Item>? = null) {
    @Serializable
    data class Item(
        val history: Target,
        @SerialName("view_at") val viewAt: Long = 0,
        @SerialName("author_mid") val anchorId: Long = 0,
        @SerialName("author_name") val anchorName: String = "",
    )

    @Serializable
    data class Target(val oid: Long = 0)
}

/**
 * B 站预言：两个选项，单位是硬币，按人数分奖池。接口都是网页端的，用登录 Cookie。
 */
class BilibiliMarket(
    private val http: HttpClient,
    private val session: () -> BiliSession?,
) : Market {
    override val account get() = session()?.uid ?: 0

    private fun login() = session() ?: throw MarketException("还没登录 B 站", -101)

    private fun HttpRequestBuilder.common() = browser(session())

    private suspend fun api(url: String, vararg params: Pair<String, Any>): JsonElement = network {
        http.get(url) {
            common()
            params.forEach { (k, v) -> parameter(k, v) }
        }
    }.data()

    // ---------- 直播间 ----------

    override suspend fun findRoom(input: String): Room? {
        val id = roomIdIn(input) ?: SHORT_LINK.find(input)?.let { link ->
            // 分享出来的短链接会跳转到直播间
            roomIdIn(network { http.get(link.value) { common() } }.request.url.toString())
        } ?: return null
        val init = roomInit(id)
        return Room(init.roomId, init.uid, anchorName(init.roomId))
    }

    private suspend fun roomInit(id: Long): RoomInit = api("$LIVE/room/v1/Room/room_init", "id" to id).decode()

    private suspend fun anchorName(roomId: Long): String {
        val data: RoomNames = api("$LIVE/xlive/web-room/v1/index/getRoomBaseInfo", "req_biz" to "web_room_componet", "room_ids" to roomId).decode()
        return data.rooms.values.firstOrNull()?.uname.orEmpty()
    }

    /** 不用登录，一次查全部 */
    override suspend fun liveRooms(rooms: List<Room>): List<LiveRoom> {
        val data = api("$LIVE/room/v1/Room/get_status_info_by_uids", *rooms.map { "uids[]" to it.anchorId }.toTypedArray())
        // 一个都没查到时 data 是空数组；live_status 为 2 是轮播录像
        return (data as? JsonObject)?.values.orEmpty().map { it.decode<RoomStatus>() }.filter { it.liveStatus == 1 }.map { it.toLive() }
    }

    override suspend fun browseLive(page: Int): List<LiveRoom> {
        val data: RoomPage = api(
            "$LIVE/room/v3/area/getRoomList",
            "platform" to "web", "parent_area_id" to 0, "area_id" to 0, "sort_type" to "online", "page" to page, "page_size" to 99,
        ).decode()
        return data.list.orEmpty().map { LiveRoom(Room(it.roomid, it.uid, it.uname), it.title, it.cover, it.face, it.area, it.online) }
    }

    /** 搜索接口要有设备编号才给查 */
    private var buvid: String? = null

    override suspend fun searchLive(keyword: String, page: Int): List<LiveRoom> {
        val id = buvid ?: api("$MAIN/x/frontend/finger/spi").decode<DeviceId>().buvid3.also { buvid = it }
        val data: SearchPage = network {
            http.get("$MAIN/x/web-interface/search/type") {
                browser(session(), mapOf("buvid3" to id))
                parameter("search_type", "live_room")
                parameter("keyword", keyword)
                parameter("page", page)
            }
        }.data().decode()
        return data.result.orEmpty().filter { it.liveStatus == 1 }.map { it.toLive() }
    }

    override suspend fun lastWatched(): Watched? {
        login()
        val data: WatchHistory = api("$MAIN/x/web-interface/history/cursor", "type" to "live", "ps" to 1).decode()
        val item = data.list?.firstOrNull()?.takeIf { it.history.oid != 0L && it.anchorId != 0L } ?: return null
        return Watched(Room(item.history.oid, item.anchorId, item.anchorName), item.viewAt)
    }

    // ---------- 预言 ----------

    override suspend fun fetchRoom(room: Room): RoomSnapshot {
        val data: RawRoom = api("$ELDEN/get_by_user", "anchor_id" to room.anchorId, "uid" to login().uid, "with_history" to true).decode()
        return RoomSnapshot(data.prophets.orEmpty().mapNotNull { it.toQuestion(room) }, data.balance)
    }

    /** 固定返回最近 100 条；路径里的 hsitory 拼写来自 B 站 */
    override suspend fun fetchHistory(): List<Question> {
        val data: RawHistory = api("$ELDEN/hsitory_user", "uid" to login().uid).decode()
        return data.list.orEmpty().mapNotNull { it.toQuestion(null) }
    }

    override suspend fun join(room: Room, questionId: String, side: Int) {
        val s = login()
        network {
            http.submitForm(
                "$ELDEN/user_join",
                parameters {
                    append("anchor_id", "${room.anchorId}")
                    append("uid", "${s.uid}")
                    append("prophet_id", questionId)
                    append("answer", "$side")
                    append("csrf_token", s.csrf)
                    append("csrf", s.csrf)
                    append("visit_id", "")
                },
            ) { common() }
        }.data()
    }

    /**
     * 门票 × 对面人数 ÷ 己方人数，向下取整。还没下注时要把自己算进己方。
     * 用 459 注真实的赢单核对过，全部一致。
     */
    override fun expectedGain(q: Question, side: Int): Int {
        val counts = q.counts ?: return 0
        val own = counts.getOrElse(side - 1) { 0 }
        val joining = q.status == Status.Open && q.mine == 0
        val winners = if (joining) own + 1 else own
        return if (winners == 0) 0 else (q.ticket.toLong() * (counts.sum() - own) / winners).toInt()
    }
}

private val SHORT_LINK = Regex("""https?://b23\.tv/\w+""")
private val ROOM_LINK = Regex("""live\.bilibili\.com/(?:blanc/|h5/)?(\d+)""")

/** 纯数字，或文字里的直播间链接 */
internal fun roomIdIn(text: String): Long? {
    val t = text.trim()
    return (t.toLongOrNull() ?: ROOM_LINK.find(t)?.groupValues?.get(1)?.toLongOrNull())?.takeIf { it > 0 }
}
