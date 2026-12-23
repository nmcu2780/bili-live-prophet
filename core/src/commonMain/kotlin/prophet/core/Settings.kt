package prophet.core

import kotlinx.serialization.Serializable

@Serializable
data class Settings(
    val coinMode: CoinMode = CoinMode.People,
    /** 点选项直接下注，不再确认 */
    val skipConfirm: Boolean = false,
    /** 当前预言下面列出我的预言历史 */
    val showHistory: Boolean = false,
    /** 当前直播间的预言全部列出，包括已结束和没参与的；关着时只列进行中的和我刚结算的一轮 */
    val showAll: Boolean = false,
    /** 当前直播间 */
    val room: Room? = null,
    /** 什么时候切到这个直播间的（秒） */
    val roomAt: Long = 0,
    /** 跟着账号的观看历史切换直播间 */
    val followWatched: Boolean = true,
    val tracked: List<Room> = emptyList(),
    /** 打开了 PvZ 场景插件的主播 */
    val pvzAnchors: Set<Long> = emptySet(),
)
