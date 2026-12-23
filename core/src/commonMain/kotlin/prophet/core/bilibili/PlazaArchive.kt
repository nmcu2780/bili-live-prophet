package prophet.core.bilibili

import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import prophet.core.MarketException
import prophet.core.Predict
import prophet.core.PredictBet
import prophet.core.PredictOption
import prophet.core.Repository
import prophet.core.Status

private fun PlazaState.status() = when (this) {
    PlazaState.Settled -> Status.Settled
    PlazaState.Closed -> Status.Closed
    else -> Status.Open
}

/** 把我参与过的官方市场的题收集到本机，展板才能和直播间的题一起筛选 */
class PlazaArchive(private val plaza: BiliPlaza, private val repo: Repository, private val nowSec: () -> Long) {
    private val _message = MutableStateFlow("")

    /** 正在收集或出错时的说明；平时为空 */
    val message: StateFlow<String> = _message.asStateFlow()
    private val running = Mutex()
    private var doneAt = 0L
    private var doneFor = 0L

    /** force：不管上次什么时候取的 */
    suspend fun sync(account: Long, force: Boolean = false) {
        if (account == 0L || !running.tryLock()) return
        try {
            val now = nowSec()
            if (!force && doneFor == account && now - doneAt < FRESH_SEC) return
            _message.value = ""
            var page = 1
            while (page <= MAX_PAGES) {
                val r = plaza.records(PlazaRecordType.All, page)
                repo.savePredicts(account, r.list.map { complete(it) })
                if (r.list.isEmpty() || page * BiliPlaza.PAGE_SIZE >= r.total) break
                _message.value = "正在收集我参与的官方市场题目，已取 ${page * BiliPlaza.PAGE_SIZE} / ${r.total} 道"
                page++
                delay(PAUSE_MS)
            }
            doneAt = now
            doneFor = account
            _message.value = ""
        } catch (e: MarketException) {
            _message.value = "收集官方市场时出错：${e.message}"
        } finally {
            running.unlock()
        }
    }

    /** 记录里只有我投过的选项，其他选项和占比要取详情；开过奖的不会再变，取过就不用再取 */
    private suspend fun complete(r: PlazaRecord): Predict {
        val saved = repo.predict(r.id)?.takeIf { p -> p.options.all { it.percent != null } }
        val options = if (saved != null && saved.status == Status.Settled) {
            saved.options
        } else {
            delay(PAUSE_MS)
            try {
                plaza.detail(r.id).options.map { PredictOption(it.name, it.percent, it.answer) }
            } catch (e: MarketException) {
                if (e.code in FATAL) throw e
                // 单独一道取不到（比如下架了）：先用手上有的
                emptyList()
            }.ifEmpty { saved?.options ?: r.options.map { PredictOption(it.first, null) } }
        }
        return Predict(r.id, r.title, options, r.state.status(), r.pool, r.time, r.options.map { PredictBet(it.first, it.second) }, r.profit)
    }

    private companion object {
        const val PAUSE_MS = 200L
        const val MAX_PAGES = 50
        const val FRESH_SEC = 60

        /** 没登录、被风控、请求太频繁 */
        val FATAL = setOf(-101, -352, -401, -412, -509, -799)
    }
}
