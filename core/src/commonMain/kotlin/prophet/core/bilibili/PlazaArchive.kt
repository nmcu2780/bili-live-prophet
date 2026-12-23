package prophet.core.bilibili

import kotlin.time.Duration.Companion.days
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.datetime.LocalDateTime
import kotlinx.datetime.UtcOffset
import kotlinx.datetime.asTimeZone
import kotlinx.datetime.toInstant
import prophet.core.MarketException
import prophet.core.Predict
import prophet.core.PredictBet
import prophet.core.PredictOption
import prophet.core.Repository
import prophet.core.Status
import prophet.core.localTime

private val CHINA = UtcOffset(hours = 8)
private val WHEN = Regex("(\\d+)月(\\d+)日 (\\d+):(\\d+)")
private val POOL = Regex("奖池：([^\\s　]+)")

private fun PlazaState.status() = when (this) {
    PlazaState.Settled -> Status.Settled
    PlazaState.Closed -> Status.Closed
    else -> Status.Open
}

/** 列表里的时间没有年份：还没封盘的取今后最近的一次，其他取过去最近的一次。认不出为 0 */
internal fun plazaTime(note: String, open: Boolean, nowSec: Long): Long {
    val (month, day, hour, minute) = (WHEN.find(note) ?: return 0).destructured
    val year = localTime(nowSec, CHINA.asTimeZone()).year
    val times = (year - 1..year + 1).mapNotNull {
        try {
            LocalDateTime(it, month.toInt(), day.toInt(), hour.toInt(), minute.toInt()).toInstant(CHINA).epochSeconds
        } catch (_: IllegalArgumentException) {
            null
        }
    }
    // 封盘、开奖前后状态可能晚一点更新
    val slack = 1.days.inWholeSeconds
    return (if (open) times.firstOrNull { it >= nowSec - slack } else times.lastOrNull { it <= nowSec + slack }) ?: 0
}

internal fun PlazaPredict.toPredict(nowSec: Long) = Predict(
    id, title, options.map { PredictOption(it.name, it.percent, it.answer) }, state.status(), POOL.find(note)?.groupValues?.get(1).orEmpty(),
    plazaTime(note, state == PlazaState.Open, nowSec),
)

private fun PlazaRecord.toPredict() = Predict(
    id, title, options.map { PredictOption(it.first, null) }, state.status(), pool, time, options.map { PredictBet(it.first, it.second) }, profit,
)

/** 把官方市场的题收集到本机，展板才能和直播间的题一起筛选 */
class PlazaArchive(private val plaza: BiliPlaza, private val repo: Repository, private val nowSec: () -> Long) {
    private val _message = MutableStateFlow("")

    /** 正在收集或出错时的说明；平时为空 */
    val message: StateFlow<String> = _message.asStateFlow()
    private val running = Mutex()
    private var mineAt = 0L
    private var mineOf = 0L

    /** account 为 0 时只取公开的题。force：不管上次什么时候取的 */
    suspend fun sync(account: Long, force: Boolean = false) {
        if (!running.tryLock()) return
        try {
            _message.value = ""
            val now = nowSec()
            // 先取自己参与的，最想看到
            if (account != 0L && (force || mineOf != account || now - mineAt > MINE_SEC)) {
                syncMine(account)
                mineAt = now
                mineOf = account
            }
            if (force || now - repo.predictsSyncedAt() > ALL_SEC) {
                syncAll(now)
                repo.setPredictsSyncedAt(now)
            }
            _message.value = ""
        } catch (e: MarketException) {
            _message.value = "收集官方市场时出错：${e.message}"
        } finally {
            running.unlock()
        }
    }

    private suspend fun syncMine(account: Long) {
        var page = 1
        while (page <= MAX_PAGES) {
            val r = plaza.records(PlazaRecordType.All, page)
            repo.savePredictBets(account, r.list.map { it.toPredict() })
            if (r.list.isEmpty() || page * BiliPlaza.PAGE_SIZE >= r.total) break
            page++
            delay(PAUSE_MS)
        }
    }

    private suspend fun syncAll(now: Long) {
        val shown = mutableListOf<PlazaCard>()
        for (page in 1..MAX_PAGES) {
            _message.value = "正在收集官方市场的题目，已取 ${shown.count { it is PlazaPredict }} 道"
            val r = plaza.list(0, PlazaState.All, PlazaOrder.Hot, page, shown)
            repo.savePredicts(r.cards.filterIsInstance<PlazaPredict>().map { it.toPredict(now) })
            shown += r.cards
            if (!r.more || r.cards.isEmpty()) break
            delay(PAUSE_MS)
        }
    }

    private companion object {
        const val PAUSE_MS = 200L
        const val MAX_PAGES = 150
        const val MINE_SEC = 60
        const val ALL_SEC = 6 * 3600
    }
}
