package prophet.core

import kotlinx.serialization.Serializable

@Serializable
data class Settings(
    val coinMode: CoinMode = CoinMode.People,
    /** 点选项直接下注，不再确认 */
    val skipConfirm: Boolean = false,
    /** 当前直播间的预言全部列出，包括已结束和没参与的；关着时只列进行中的和我刚结算的一轮 */
    val showAll: Boolean = false,
    /** 当前直播间 */
    val room: Room? = null,
    /** 什么时候切到这个直播间的（秒） */
    val roomAt: Long = 0,
    /** 跟着账号的观看历史切换直播间 */
    val followWatched: Boolean = true,
    val tracked: List<Room> = emptyList(),
    /** 打开了 PvZ 插件的主播 */
    val pvzAnchors: Set<Long> = emptySet(),
    /** 用户自己加的插件 */
    val plugins: List<Plugin> = emptyList(),
    /** 插件名 -> 打开了它的主播和给这个主播填的内容 */
    val pluginInputs: Map<String, Map<Long, String>> = emptyMap(),
) {
    /** 同名的换成新的，位置和各直播间填的内容不变 */
    fun addPlugin(p: Plugin) =
        copy(plugins = if (plugins.any { it.name == p.name }) plugins.map { if (it.name == p.name) p else it } else plugins + p)

    fun removePlugin(name: String) = copy(plugins = plugins.filter { it.name != name }, pluginInputs = pluginInputs - name)

    /** input 为 null 时关掉 */
    fun setPlugin(name: String, anchorId: Long, input: String?): Settings {
        val rooms = pluginInputs[name].orEmpty()
        return copy(pluginInputs = pluginInputs + (name to if (input == null) rooms - anchorId else rooms + (anchorId to input)))
    }
}
