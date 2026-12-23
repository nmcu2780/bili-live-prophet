package prophet.core

import kotlinx.coroutines.flow.StateFlow

/** 按我的结果筛选 */
enum class Outcome(val label: String) { All("全部"), Win("仅盈利"), Loss("仅亏损"), Skipped("未参与") }

/** 题目筛选；时间是 [from, to)，单位秒 */
data class QuestionFilter(
    val anchorName: String? = null,
    val mineOnly: Boolean = false,
    val from: Long = 0,
    val to: Long = Long.MAX_VALUE,
    val outcome: Outcome = Outcome.All,
)

data class AnchorCount(val name: String, val count: Int)

data class StorageStats(val bytes: Long, val questions: Int, val mine: Int, val balances: Int, val pvzTags: Int)

/** 本机数据。列表都由存储层筛选、分页和汇总，不把整库读进内存。account 决定「我的」是谁的 */
interface Repository {
    /** 数据每变一次加 1，界面据此重新查询 */
    val version: StateFlow<Long>

    suspend fun loadSettings(): Settings
    suspend fun saveSettings(s: Settings)

    /** 按 [mergeQuestion] 并入，人数变了就追加一条采样；只写有变化的 */
    suspend fun upsert(account: Long, questions: List<Question>, nowSec: Long)
    suspend fun questions(account: Long, filter: QuestionFilter, limit: Int, offset: Int = 0): List<Question>
    suspend fun summary(account: Long, filter: QuestionFilter): Summary
    suspend fun anchors(account: Long, mineOnly: Boolean): List<AnchorCount>

    /** 有记录的日子里最早的一刻（秒），没有记录为 null */
    suspend fun firstTime(account: Long, filter: QuestionFilter): Long?

    /** 某主播 since 之后、还没结果的题 */
    suspend fun unresolved(account: Long, anchorId: Long, since: Long): List<Question>

    /** 见过有预言的直播间，最近的在前 */
    suspend fun marketRooms(): List<Room>
    suspend fun addMarketRoom(room: Room)
    suspend fun samples(questionId: String): List<Sample>

    /** 已结算的注，按时间升序 */
    suspend fun bets(account: Long): List<BetEvent>
    suspend fun balances(account: Long): List<BalancePoint>

    /** 和上一条快照不同才写 */
    suspend fun addBalance(account: Long, point: BalancePoint)

    /** 按题号覆盖；我投过什么不受影响 */
    suspend fun savePredicts(list: List<Predict>)

    /** 我参与过的预测；题目本身没存过时一起存下 */
    suspend fun savePredictBets(account: Long, list: List<Predict>)

    /** 只看 [QuestionFilter] 的时间和结果 */
    suspend fun predicts(account: Long, filter: QuestionFilter, limit: Int): List<Predict>
    suspend fun predictCount(account: Long, filter: QuestionFilter): Int

    /** 上次把官方市场全部取完的时间（秒）；没取过为 0 */
    suspend fun predictsSyncedAt(): Long
    suspend fun setPredictsSyncedAt(sec: Long)

    suspend fun pvzCurrent(anchorId: Long): PvzCurrent?
    suspend fun savePvzCurrent(anchorId: Long, cur: PvzCurrent?)
    suspend fun pvzLevel(id: Long): PvzLevel?

    /** 存下关卡数据；计数和上次不同时追加到变化曲线 */
    suspend fun savePvzLevel(level: PvzLevel)
    suspend fun pvzSnaps(levelId: Long, from: Long, to: Long): List<PvzSnap>

    /** anchorId 为 null 时读全部 */
    suspend fun pvzTags(anchorId: Long?): List<PvzTag>
    suspend fun updatePvzTags(save: List<PvzTag>, remove: List<PvzTag>)

    /** 题目 id -> 开奖结果 */
    suspend fun results(ids: Collection<String>): Map<String, Int>

    suspend fun stats(account: Long): StorageStats
    suspend fun export(): Archive
    suspend fun import(archive: Archive)

    /** 清空记录，保留设置 */
    suspend fun clear()
}
