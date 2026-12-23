package prophet.core

import io.ktor.client.HttpClient
import io.ktor.client.request.get
import io.ktor.client.statement.bodyAsText
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** 界面上「当前关卡」卡片的内容 */
data class PvzView(val current: PvzCurrent?, val level: PvzLevel?, val attempt: Int)

/** PvZ 场景：取关卡数据，给新开的题记下关卡和第几次尝试 */
class PvzScene(private val http: HttpClient, private val repo: Repository, private val nowSec: () -> Long) {
    private val lock = Mutex()
    private val fetchedAt = HashMap<Long, Long>()

    suspend fun view(anchorId: Long): PvzView {
        val cur = repo.pvzCurrent(anchorId) ?: return PvzView(null, null, 0)
        val attempt = repo.pvzTags(anchorId).filter { it.session == cur.since && it.level == cur.level }.maxOfOrNull { it.attempt }
        return PvzView(cur, repo.pvzLevel(cur.level), attempt ?: 0)
    }

    suspend fun fetchLevel(id: Long): PvzLevel {
        // 失败也记时间，免得每次刷新都打一次官网
        fetchedAt[id] = nowSec()
        val res = http.get(pvzLevelUrl(id))
        when (val code = res.status.value) {
            200 -> Unit
            404 -> throw MarketException("官网没有 #$id 这个关卡")
            else -> throw MarketException("官网返回 HTTP $code")
        }
        val level = parsePvzLevelPage(res.bodyAsText(), id, nowSec())
            ?: throw MarketException("官网页面里没找到 #$id 的关卡数据（可能改版了）")
        repo.savePvzLevel(level)
        return level
    }

    /** 每次拉到题目时调用；后台和界面都会来，按顺序处理 */
    suspend fun observe(room: Room, questions: List<Question>) = lock.withLock {
        val cur = repo.pvzCurrent(room.anchorId) ?: return@withLock
        var info = repo.pvzLevel(cur.level)
        val now = nowSec()
        if (now - (fetchedAt[cur.level] ?: info?.fetchedAt ?: 0) > REFRESH_SEC) {
            info = try {
                fetchLevel(cur.level)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                info
            }
        }

        val saved = repo.pvzTags(room.anchorId).filter { it.session == cur.since }
        val known = saved.mapTo(HashSet()) { it.prophetId }
        val added = questions.filter { it.openAt >= cur.since && it.id !in known }.map {
            PvzTag(it.id, room.anchorId, cur.level, cur.since, 0, it.openAt, info)
        }
        if (added.isEmpty()) return@withLock
        val stale = staleTags(saved + added, cur.since)
        val valid = numberAttempts((saved + added) - stale.toSet())
        val before = saved.associateBy { it.prophetId }
        repo.updatePvzTags(
            save = valid.filter { before[it.prophetId] != it },
            remove = stale.filter { it.prophetId in known },
        )
        // 新题已经不属于这一关：清掉关卡号，等用户填新的
        if (added.any { it in stale }) repo.savePvzCurrent(room.anchorId, null)
    }

    private companion object {
        const val REFRESH_SEC = 45
    }
}
