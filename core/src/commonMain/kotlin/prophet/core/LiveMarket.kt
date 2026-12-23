package prophet.core

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex

/** 一个正在进行预言的直播间；questions 只有没结果的题 */
data class LiveEntry(val live: LiveRoom, val questions: List<Question>) {
    val open get() = questions.any { it.status == Status.Open }
}

data class LiveMarketState(
    val entries: List<LiveEntry> = emptyList(),
    /** 搜到了、但没有在预言的直播间；只有搜索时才列 */
    val idle: List<LiveRoom> = emptyList(),
    /** 这一轮查过多少个直播间 */
    val scanned: Int = 0,
    val scanning: Boolean = false,
    val message: String = "",
)

/**
 * 直播市场：找出正在进行预言的直播间。
 * 平台没有这样的列表，只能一个个查：先查以前开过预言的主播，再按热度往下查正在直播的。
 * 有 keyword 时改成查搜到的直播间。
 */
class LiveMarket(private val market: Market, private val repo: Repository, private val keyword: String = "") {
    private val _state = MutableStateFlow(LiveMarketState())
    val state: StateFlow<LiveMarketState> = _state.asStateFlow()
    private val running = Mutex()
    private val seen = HashSet<Long>()
    private var page = 0

    /** 查下一批；restart 从头来。边查边更新 [state]，取消就停在当前进度 */
    suspend fun scan(restart: Boolean) {
        if (!running.tryLock()) return
        try {
            if (restart) {
                page = 0
                seen.clear()
                _state.value = LiveMarketState()
            }
            _state.update { it.copy(scanning = true, message = "") }
            val rooms = nextRooms()
            if (rooms.isEmpty()) _state.update { it.copy(message = if (keyword.isEmpty() || it.scanned > 0) "没有更多正在直播的直播间了" else "没搜到正在直播的直播间") }
            probeAll(rooms)
        } catch (e: MarketException) {
            _state.update { it.copy(message = "已停止查找：${e.message}") }
        } finally {
            _state.update { it.copy(scanning = false) }
            running.unlock()
        }
    }

    private suspend fun nextRooms(): List<LiveRoom> {
        if (keyword.isNotEmpty()) {
            val found = market.searchLive(keyword, page + 1)
            page++
            return found.filter { seen.add(it.room.roomId) }
        }
        val known = if (page == 0) repo.marketRooms().let { if (it.isEmpty()) emptyList() else market.liveRooms(it) } else emptyList()
        val hot = market.browseLive(page + 1).sortedByDescending { TITLE.containsMatchIn(it.title) }
        page++
        return (known + hot).filter { seen.add(it.room.roomId) }
    }

    /** 几个一起查，每次之间歇一下，免得触发风控；遇到登录失效或风控就整个停下 */
    private suspend fun probeAll(rooms: List<LiveRoom>) = coroutineScope {
        val queue = ArrayDeque(rooms)
        repeat(WORKERS) {
            launch {
                while (true) {
                    val live = queue.removeFirstOrNull() ?: break
                    probe(live)
                    _state.update { it.copy(scanned = it.scanned + 1) }
                    delay(PAUSE_MS)
                }
            }
        }
    }

    private suspend fun probe(live: LiveRoom) {
        val active = try {
            market.fetchRoom(live.room).questions.filter { !it.status.final }
        } catch (e: MarketException) {
            if (e.code in FATAL) throw e
            // 单个直播间查不到：留着原来的，下次再说
            return
        }
        if (active.isNotEmpty()) repo.addMarketRoom(live.room)
        _state.update { s ->
            val others = s.entries.filter { it.live.room.roomId != live.room.roomId }
            val entries = if (active.isEmpty()) others else others + LiveEntry(live, active.sortedBy { it.closeAt })
            val idle = if (keyword.isEmpty()) emptyList() else s.idle.filter { it.room.roomId != live.room.roomId } + listOfNotNull(live.takeIf { active.isEmpty() })
            s.copy(idle = idle, entries = entries.sortedWith(compareByDescending<LiveEntry> { it.open }.thenByDescending { it.live.online }))
        }
    }

    /** 更新已经找到的直播间，预言结束的去掉 */
    suspend fun refresh() {
        try {
            for (e in _state.value.entries) probe(e.live)
        } catch (e: CancellationException) {
            throw e
        } catch (e: MarketException) {
            _state.update { it.copy(message = "更新失败：${e.message}") }
        }
    }

    private companion object {
        const val WORKERS = 4
        const val PAUSE_MS = 150L
        val TITLE = Regex("预言|竞猜")

        /** 没登录、被风控、请求太频繁 */
        val FATAL = setOf(-101, -352, -401, -412, -509, -799)
    }
}
