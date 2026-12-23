package prophet.core

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.int
import kotlinx.serialization.json.long

/** 全部本机数据，用于导入导出；文件格式和浏览器扩展的「导出 JSON」相同，两边可以互相导入 */
data class Archive(
    /** 账号 -> 我参与过的题 */
    val history: Map<Long, List<Question>> = emptyMap(),
    /** 直播间记录的题和人数采样 */
    val rooms: List<Pair<Question, List<Sample>>> = emptyList(),
    val balances: Map<Long, List<BalancePoint>> = emptyMap(),
    val pvzCurrent: Map<Long, PvzCurrent> = emptyMap(),
    val pvzLevels: List<PvzLevel> = emptyList(),
    val pvzSnaps: Map<Long, List<PvzSnap>> = emptyMap(),
    val pvzTags: List<PvzTag> = emptyList(),
)

@Serializable
private data class HistoryItem(
    val uid: Long,
    val id: String,
    val question: String = "",
    val answerA: String = "",
    val answerB: String = "",
    val status: Int = 0,
    val correctAnswer: Int = 0,
    val publishTime: Long = 0,
    val myAnswer: Int = 0,
    val coinChange: Int = 0,
    val anchorName: String = "",
    val counts: Counts? = null,
    val ticket: Int = 0,
)

@Serializable
private data class Counts(val a: Int, val b: Int)

@Serializable
private data class RoomItem(
    val id: String,
    val anchorUid: Long,
    val roomId: Long = 0,
    val anchorName: String = "",
    val question: String = "",
    val answerA: String = "",
    val answerB: String = "",
    val ticket: Int = 0,
    val status: Int = 0,
    val correctAnswer: Int = 0,
    val myAnswer: Int = 0,
    val pushTime: Long = 0,
    val publishTime: Long = 0,
    val countDown: Long = 0,
    val samples: List<JsonArray> = emptyList(),
)

/** 扩展里要选「收集」还是「跑盘」；手机版一直记录，对应跑盘 */
@Serializable
private data class ExtensionCurrent(val level: Long, val since: Long, val mode: String = "run")

@Serializable
private data class BalanceItem(val uid: Long, val t: Long, val v: Int)

private val json = Json {
    ignoreUnknownKeys = true
    encodeDefaults = true
}

/** 解析导出文件；格式不对抛 [IllegalArgumentException] */
fun parseArchive(text: String): Archive {
    val root = json.parseToJsonElement(text) as? JsonObject ?: throw IllegalArgumentException("不是导出文件")
    require("history" in root && "roomProphets" in root) { "不是预言数据的导出文件" }
    val history = json.decodeFromJsonElement<List<HistoryItem>>(root.getValue("history"))
    val rooms = json.decodeFromJsonElement<List<RoomItem>>(root.getValue("roomProphets"))
    val balances = root["balances"]?.let { json.decodeFromJsonElement<List<BalanceItem>>(it) } ?: emptyList()
    val pvz = root["pvz"] as? JsonObject ?: JsonObject(emptyMap())
    fun part(prefix: String) = pvz.entries.filter { it.key.startsWith(prefix) }.map { it.key.removePrefix(prefix) to it.value }
    return Archive(
        history = history.groupBy({ it.uid }) {
            val status = Status.of(it.status)
            Question(
                id = it.id,
                anchorName = it.anchorName,
                title = it.question,
                options = listOf(it.answerA, it.answerB),
                counts = it.counts?.let { c -> listOf(c.a, c.b) },
                ticket = it.ticket,
                status = status,
                correct = it.correctAnswer,
                mine = it.myAnswer,
                settledAt = it.publishTime,
                gain = it.coinChange.takeIf { _ -> status.final },
            )
        },
        rooms = rooms.map {
            val samples = it.samples.map { s -> Sample((s[0] as JsonPrimitive).long, s.drop(1).map { n -> (n as JsonPrimitive).int }) }
            Question(
                id = it.id,
                anchorId = it.anchorUid,
                roomId = it.roomId,
                anchorName = it.anchorName,
                title = it.question,
                options = listOf(it.answerA, it.answerB),
                counts = samples.lastOrNull()?.counts,
                ticket = it.ticket,
                status = Status.of(it.status),
                correct = it.correctAnswer,
                openAt = it.pushTime,
                closeAt = it.countDown,
                settledAt = it.publishTime,
            ) to samples
        },
        balances = balances.groupBy({ it.uid }) { BalancePoint(it.t, it.v) },
        pvzCurrent = part("cur:").associate { (k, v) -> k.toLong() to json.decodeFromJsonElement<PvzCurrent>(v) },
        pvzLevels = part("level:").map { (_, v) -> json.decodeFromJsonElement<PvzLevel>(v) },
        pvzSnaps = part("snap:").associate { (k, v) -> k.toLong() to json.decodeFromJsonElement<List<PvzSnap>>(v) },
        pvzTags = part("tag:").map { (_, v) -> json.decodeFromJsonElement<PvzTag>(v) },
    )
}

fun Archive.encode(exportedAt: String): String {
    val pvz = buildMap<String, JsonElement> {
        pvzCurrent.forEach { (k, v) -> put("cur:$k", ExtensionCurrent(v.level, v.since).let(json::encodeToJsonElement)) }
        pvzLevels.forEach { put("level:${it.id}", json.encodeToJsonElement(it)) }
        pvzSnaps.forEach { (k, v) -> put("snap:$k", json.encodeToJsonElement(v)) }
        pvzTags.forEach { put("tag:${it.anchorUid}:${it.prophetId}", json.encodeToJsonElement(it)) }
    }
    val root = JsonObject(
        mapOf(
            "exportedAt" to JsonPrimitive(exportedAt),
            "history" to json.encodeToJsonElement(
                history.flatMap { (uid, list) ->
                    list.map {
                        HistoryItem(
                            uid, it.id, it.title, it.option(1), it.option(2), it.status.ordinal, it.correct,
                            it.settledAt, it.mine, it.gain ?: 0, it.anchorName,
                            it.counts?.let { c -> Counts(c.getOrElse(0) { 0 }, c.getOrElse(1) { 0 }) }, it.ticket,
                        )
                    }
                },
            ),
            "roomProphets" to json.encodeToJsonElement(
                rooms.map { (q, samples) ->
                    RoomItem(
                        q.id, q.anchorId, q.roomId, q.anchorName, q.title, q.option(1), q.option(2), q.ticket,
                        q.status.ordinal, q.correct, q.mine, q.openAt, q.settledAt, q.closeAt,
                        samples.map { s -> JsonArray(listOf(JsonPrimitive(s.t)) + s.counts.map { JsonPrimitive(it) }) },
                    )
                },
            ),
            "balances" to json.encodeToJsonElement(balances.flatMap { (uid, l) -> l.map { BalanceItem(uid, it.t, it.v) } }),
            "pvz" to JsonObject(pvz),
        ),
    )
    return root.toString()
}
