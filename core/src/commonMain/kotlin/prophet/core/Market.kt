package prophet.core

data class RoomSnapshot(val questions: List<Question>, val balance: Int?)

/** 正在直播的直播间 */
data class LiveRoom(
    val room: Room, val title: String, val cover: String, val face: String, val area: String, val online: Int,
    /** 主播自己写的标签；只有搜索接口给 */
    val tags: List<String> = emptyList(),
) {
    /** 主播名、标题、房间号、分区或标签里有 text */
    fun matches(text: String) =
        (listOf(room.anchorName, title, "${room.roomId}", area) + tags).any { it.contains(text.trim(), ignoreCase = true) }
}

/** 账号最近打开过的直播间；at：打开的时间（秒） */
data class Watched(val room: Room, val at: Long)

/** 平台返回了错误；[code] 是平台的错误码 */
class MarketException(message: String, val code: Int? = null) : Exception(message)

/**
 * 一个预言平台。登录态由实现自己持有，上层只看得到账号编号。
 * 失败都抛 [MarketException]。
 */
interface Market {
    /** 当前账号；没登录为 0 */
    val account: Long

    /** 从房间号、直播间链接或分享文字里认出直播间；认不出返回 null */
    suspend fun findRoom(input: String): Room?

    /** 这些直播间里正在直播的 */
    suspend fun liveRooms(rooms: List<Room>): List<LiveRoom>

    /** 全站正在直播的，按热度；page 从 1 开始，没有更多时为空 */
    suspend fun browseLive(page: Int): List<LiveRoom>

    /** 按主播名、标题、房间号、分区和标签搜正在直播的；page 从 1 开始 */
    suspend fun searchLive(keyword: String, page: Int): List<LiveRoom>

    /** 当前账号最近打开的直播间；没有返回 null */
    suspend fun lastWatched(): Watched?

    suspend fun fetchRoom(room: Room): RoomSnapshot

    /** 我最近参与过的题 */
    suspend fun fetchHistory(): List<Question>

    suspend fun join(room: Room, questionId: String, side: Int)

    /** 押 side 猜对时额外得到多少。封盘前按当前人数估算，封盘后人数不再变，就是准数 */
    fun expectedGain(q: Question, side: Int): Int
}
