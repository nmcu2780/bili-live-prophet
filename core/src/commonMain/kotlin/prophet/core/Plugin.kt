package prophet.core

import io.ktor.client.HttpClient
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpHeaders
import io.ktor.http.encodeURLParameter
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import prophet.core.bilibili.USER_AGENT

// 用户自己加的插件：一段 JSON，说明从哪个网址取哪几项数据，在预言页显示成一张卡片。
// 只有数据没有代码；请求不带任何登录信息。格式说明在 docs/plugins.md。

/** 取一项数据：json 是「data.list.0.name」这样的路径，regex 取第一个括号里的内容，二选一 */
@Serializable
data class PluginField(val label: String, val json: String = "", val regex: String = "", val suffix: String = "")

/** name 同时是编号，同名的算同一个插件的新版本 */
@Serializable
data class Plugin(
    val name: String,
    val description: String = "",
    /** 要用户填的内容叫什么；空着就不用填 */
    val input: String = "",
    /** 可以用 {input}、{room}、{anchor} */
    val url: String,
    /** 点卡片标题打开的网页，占位符同上 */
    val link: String = "",
    /** 多少秒取一次 */
    val refresh: Int = 60,
    val fields: List<PluginField>,
) {
    val host get() = HOST.find(url)?.groupValues?.get(1).orEmpty()

    fun fill(template: String, room: Room, value: String) = template.replace("{input}", value.trim().encodeURLParameter())
        .replace("{room}", "${room.roomId}").replace("{anchor}", "${room.anchorId}")

    internal companion object {
        /** 域名必须写死，不能由填的内容决定 */
        val HOST = Regex("^https://([A-Za-z0-9.-]+)(?::\\d+)?(?:[/?]|$)")
        const val MIN_REFRESH = 10
    }
}

private val json = Json { ignoreUnknownKeys = true }

/** 格式不对抛 [IllegalArgumentException]，message 可以直接给用户看 */
fun parsePlugin(text: String): Plugin {
    val p = try {
        json.decodeFromString<Plugin>(text)
    } catch (_: IllegalArgumentException) {
        throw IllegalArgumentException("不是插件：要有 name、url 和 fields，格式见说明")
    }
    require(p.name.isNotBlank()) { "插件没有名字" }
    require(p.host.isNotEmpty()) { "url 要以 https:// 开头，并且写明域名" }
    require(p.link.isEmpty() || Plugin.HOST.containsMatchIn(p.link)) { "link 要以 https:// 开头，并且写明域名" }
    require(p.refresh >= Plugin.MIN_REFRESH) { "refresh 最少 ${Plugin.MIN_REFRESH} 秒" }
    require(p.fields.isNotEmpty()) { "插件没有要显示的数据（fields）" }
    for (f in p.fields) {
        require(f.json.isEmpty() != f.regex.isEmpty()) { "「${f.label}」要写 json 或 regex 其中一个" }
        if (f.regex.isNotEmpty()) {
            try {
                val _ = Regex(f.regex)
            } catch (_: Exception) {
                throw IllegalArgumentException("「${f.label}」的正则写错了")
            }
        }
    }
    return p
}

/** 取出每一项；找不到的为 null */
fun Plugin.extract(body: String): List<Pair<String, String?>> {
    val root = if (fields.any { it.json.isNotEmpty() }) {
        // 网页可能被当成一个没加引号的字符串而不报错，所以还要看类型
        try {
            json.parseToJsonElement(body)
        } catch (_: IllegalArgumentException) {
            JsonNull
        }.takeIf { it is JsonObject || it is JsonArray } ?: throw MarketException("返回的不是 JSON")
    } else {
        JsonNull
    }
    return fields.map { f ->
        val value = if (f.json.isNotEmpty()) root.at(f.json) else Regex(f.regex).find(body)?.let { it.groupValues.getOrElse(1) { _ -> it.value } }
        f.label to value?.trim()?.take(200)?.ifEmpty { null }?.let { it + f.suffix }
    }
}

private fun JsonElement.at(path: String): String? {
    val end = path.split('.').fold(this as JsonElement?) { e, key ->
        when (e) {
            is JsonObject -> e[key]
            is JsonArray -> key.toIntOrNull()?.let(e::getOrNull)
            else -> null
        }
    }
    return (end as? JsonPrimitive)?.takeIf { it !is JsonNull }?.content
}

class PluginSource(private val http: HttpClient) {
    /** 粘贴的内容，或者放着插件内容的网址；失败抛 [IllegalArgumentException] 或 [MarketException] */
    suspend fun read(textOrUrl: String): Plugin {
        val text = textOrUrl.trim()
        return parsePlugin(if (text.startsWith("https://")) fetch(text) else text)
    }

    suspend fun load(plugin: Plugin, room: Room, input: String) = plugin.extract(fetch(plugin.fill(plugin.url, room, input)))

    private suspend fun fetch(url: String): String = try {
        val res = http.get(url) { header(HttpHeaders.UserAgent, USER_AGENT) }
        if (res.status.value != 200) throw MarketException("网站返回 HTTP ${res.status.value}")
        res.bodyAsText()
    } catch (e: CancellationException) {
        throw e
    } catch (e: MarketException) {
        throw e
    } catch (e: Exception) {
        throw MarketException("网络错误：${e.message ?: e::class.simpleName}")
    }
}
