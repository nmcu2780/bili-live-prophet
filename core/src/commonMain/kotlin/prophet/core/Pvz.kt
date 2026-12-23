package prophet.core

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.longOrNull

// 场景插件「PvZ 杂交版」：主播玩创意工坊关卡，用户填关卡号，从官网关卡页取数据，每轮题目记下当时的关卡和第几次尝试。

@Serializable
data class PvzLevel(
    val id: Long,
    val name: String = "",
    val author: String = "",
    val tags: List<String> = emptyList(),
    val map: String = "",
    val finishMethod: String = "",
    val plays: Int = 0,
    val likes: Int = 0,
    val dislikes: Int = 0,
    val completions: Int = 0,
    val failures: Int = 0,
    val abandons: Int = 0,
    /** 取到数据的时间（秒） */
    val fetchedAt: Long = 0,
) {
    val rates get() = pvzRates(completions, failures, abandons)
}

@Serializable
data class PvzSnap(val t: Long, val plays: Int, val completions: Int, val failures: Int, val abandons: Int) {
    val rates get() = pvzRates(completions, failures, abandons)
}

/** 主播当前在打的关卡（用户填的）。since：这一段从什么时候开始，换关或重置次数时更新 */
@Serializable
data class PvzCurrent(val level: Long, val since: Long)

/** 一道题当时的关卡信息 */
@Serializable
data class PvzTag(
    val prophetId: String,
    val anchorUid: Long,
    val level: Long,
    /** 属于哪一段（PvzCurrent.since） */
    val session: Long,
    /** 这一段里第几次尝试（同一轮的题相同） */
    val attempt: Int,
    val t: Long,
    val info: PvzLevel? = null,
)

/** 百分比 */
data class PvzRates(val clear: Double, val fail: Double, val abandon: Double)

fun pvzRates(completions: Int, failures: Int, abandons: Int): PvzRates? {
    val n = completions.toDouble() + failures + abandons
    return if (n == 0.0) null else PvzRates(completions / n * 100, failures / n * 100, abandons / n * 100)
}

/** 同一轮的题之间最多隔多久 */
const val PVZ_ROUND_SEC = 30

/** 这么久没开新题，就算已经不在打这一关了 */
const val PVZ_IDLE_SEC = 30 * 60

fun pvzLevelUrl(id: Long) = "https://www.pvzhe.com/levels/$id"

// ---------- 解析关卡页 ----------
// 页面是 Nuxt 渲染的，数据在 __NUXT_DATA__ 脚本里，格式是 devalue：一个大数组，对象和数组里的值是数组下标。

fun parsePvzLevelPage(html: String, id: Long, nowSec: Long): PvzLevel? {
    val marker = html.indexOf("id=\"__NUXT_DATA__\"")
    if (marker < 0) return null
    val start = html.indexOf('>', marker) + 1
    val end = html.indexOf("</script>", start)
    if (start == 0 || end < 0) return null
    val table = runCatching { Json.parseToJsonElement(html.substring(start, end)) }.getOrNull() as? JsonArray ?: return null

    fun at(ref: JsonElement?): JsonElement? =
        (ref as? JsonPrimitive)?.takeIf { !it.isString }?.intOrNull?.let { table.getOrNull(it) }

    fun str(ref: JsonElement?) = (at(ref) as? JsonPrimitive)?.takeIf { it.isString }?.content ?: ""

    val o = table.firstNotNullOfOrNull { e ->
        (e as? JsonObject)?.takeIf {
            "stats" in it && "name" in it && (at(it["id"]) as? JsonPrimitive)?.takeIf { p -> p !is JsonNull }?.longOrNull == id
        }
    } ?: return null
    val stats = at(o["stats"]) as? JsonObject
    fun num(key: String) = (at(stats?.get(key)) as? JsonPrimitive)?.intOrNull ?: 0
    return PvzLevel(
        id = id,
        name = str(o["name"]),
        author = str((at(o["author"]) as? JsonObject)?.get("username")),
        tags = (at(o["tags"]) as? JsonArray)?.map(::str)?.filter { it.isNotEmpty() } ?: emptyList(),
        map = str(o["map"]),
        finishMethod = str(o["finishMethod"]),
        plays = num("plays"),
        likes = num("likes"),
        dislikes = num("dislikes"),
        completions = num("completions"),
        failures = num("failures"),
        abandons = num("abandons"),
        fetchedAt = nowSec,
    )
}

// ---------- 尝试次数和结局 ----------

/** 超过 [PVZ_IDLE_SEC] 才开的题，连同之后的题，都不属于从 since 开始的这一段；返回这些题 */
fun staleTags(tags: List<PvzTag>, since: Long): List<PvzTag> {
    val sorted = tags.sortedBy { it.t }
    var last = since
    for ((i, t) in sorted.withIndex()) {
        if (t.t - last > PVZ_IDLE_SEC) return sorted.drop(i)
        last = t.t
    }
    return emptyList()
}

/** 按时间给一段里的题编号（第几次尝试） */
fun numberAttempts(tags: List<PvzTag>): List<PvzTag> {
    var attempt = 0
    var last = Long.MIN_VALUE / 2
    return tags.sortedBy { it.t }.map {
        if (it.t - last > PVZ_ROUND_SEC) attempt++
        last = it.t
        if (it.attempt == attempt) it else it.copy(attempt = attempt)
    }
}

enum class PvzOutcome(val label: String) { Clear("过关"), Quit("放弃"), Playing("进行中") }

data class PvzSession(
    val anchorId: Long,
    val level: Long,
    val since: Long,
    val end: Long,
    val attempts: Int,
    val outcome: PvzOutcome,
    val info: PvzLevel?,
)

/**
 * 主播打过的每一段，新的在前。一段结束（开了新的一段，或太久没开新题）时，最后一轮开第一个选项（「能」）算过关，
 * 其他算放弃 / 换关。
 */
fun pvzSessions(tags: List<PvzTag>, results: Map<String, Int>, nowSec: Long): List<PvzSession> {
    val latest = tags.groupBy { it.anchorUid }.mapValues { (_, l) -> l.maxOf { it.session } }
    return tags.groupBy { it.anchorUid to it.session }.values.map { group ->
        val list = group.sortedBy { it.t }
        val last = list.last()
        val result = list.filter { it.attempt == last.attempt }.firstNotNullOfOrNull { results[it.prophetId] }
        PvzSession(
            anchorId = last.anchorUid,
            level = last.level,
            since = last.session,
            end = last.t,
            attempts = last.attempt,
            outcome = when {
                latest[last.anchorUid] == last.session && nowSec - last.t <= PVZ_IDLE_SEC -> PvzOutcome.Playing
                result == 1 -> PvzOutcome.Clear
                else -> PvzOutcome.Quit
            },
            info = last.info ?: list.firstNotNullOfOrNull { it.info },
        )
    }.sortedByDescending { it.since }
}
