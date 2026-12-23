package prophet.core

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** 一个直播间的开播和记录状态；checked：最近一次查询成功了 */
data class TrackState(val checked: Boolean = false, val live: Boolean = false, val error: String = "") {
    val text
        get() = when {
            error.isNotEmpty() -> error
            live -> "直播中 · 记录中"
            checked -> "未开播"
            else -> "正在查询…"
        }
}

data class LiveState(
    val account: Long = 0,
    val room: Room? = null,
    val coins: Int? = null,
    /** 当前直播间的题：没结果的在前，后面是刚结算、我参与过的 */
    val questions: List<Question> = emptyList(),
    val loading: Boolean = false,
    /** 正在提交下注 */
    val busy: Boolean = false,
    val message: String = "",
    val track: Map<Long, TrackState> = emptyMap(),
    /** 当前主播打开了 PvZ 插件才有 */
    val pvz: PvzView? = null,
    val pvzMessage: String = "",
) {
    val open get() = questions.filter { it.status == Status.Open }
}

/**
 * 业务编排：当前直播间、下注、后台追踪。界面只读 [state] 和 [settings]，动作都从这里走。
 * 每分钟用一次请求查所有直播间开播没有，开播的才定时拉题目。
 */
class Engine(
    private val market: Market,
    private val repo: Repository,
    private val scene: PvzScene,
    private val scope: CoroutineScope,
    private val nowSec: () -> Long,
) {
    private val _state = MutableStateFlow(LiveState())
    val state: StateFlow<LiveState> = _state.asStateFlow()
    private val _settings = MutableStateFlow(Settings())
    val settings: StateFlow<Settings> = _settings.asStateFlow()

    private val settingsLock = Mutex()
    private val fetchLock = Mutex()
    private var historyAt = 0L
    private var roomFetchedAt = 0L
    private var refreshing: Job? = null

    /** 定时查开播状态 */
    private var watcher: Job? = null
    private var watched = emptySet<Long>()
    private val checkLock = Mutex()

    /** 开播的直播间各有一个定时拉题目的任务 */
    private val pollers = HashMap<Long, Job>()
    private var follower: Job? = null

    /** 观看历史里上次看到的那条；没有新打开直播间就不切，手动选的直播间不会被盖掉 */
    private var lastWatched: Watched? = null
    private var followedAt = 0L
    private var watchTracked = false
    private var watchCurrent = false

    suspend fun start() {
        val s = repo.loadSettings()
        _settings.value = s
        _state.update { it.copy(account = market.account, room = s.room) }
        reloadPvz()
    }

    /** 登录或退出之后调用 */
    fun accountChanged() {
        _state.update { LiveState(account = market.account, room = it.room, pvz = it.pvz) }
        historyAt = 0
        restartWatchers()
        if (market.account != 0L) refresh()
    }

    // ---------- 设置和直播间 ----------

    suspend fun updateSettings(change: (Settings) -> Settings) {
        settingsLock.withLock {
            val next = change(_settings.value)
            if (next == _settings.value) return
            repo.saveSettings(next)
            val showAllChanged = next.showAll != _settings.value.showAll
            _settings.value = next
            if (showAllChanged) refresh()
        }
        syncWatchers()
    }

    /** 认出并切换到这个直播间；失败抛 [MarketException] */
    suspend fun openRoom(input: String): Room {
        val room = resolve(input)
        openRoom(room)
        return room
    }

    suspend fun openRoom(room: Room) = switchTo(room, nowSec())

    private suspend fun switchTo(room: Room, at: Long) {
        updateSettings { it.copy(room = room, roomAt = at) }
        _state.update { it.copy(room = room, questions = emptyList(), message = "") }
        reloadPvz()
        refresh()
    }

    /** 你在 B 站 App 里打开了别的直播间就跟过去：看账号的观看历史里最新的一条直播。force：不管刚刚查没查过 */
    suspend fun followWatched(force: Boolean = false) {
        val s = _settings.value
        val now = nowSec()
        if (!s.followWatched || market.account == 0L || !force && now - followedAt < FOLLOW_SEC - 2) return
        followedAt = now
        try {
            val w = market.lastWatched() ?: return
            // 同一个直播间：看着的时候时间可能小幅刷新，跳了一大截才是重新打开
            val opened = lastWatched.let { it == null || it.room.roomId != w.room.roomId || w.at - it.at > REOPEN_SEC }
            lastWatched = w
            if (!opened || w.at <= s.roomAt || w.room.roomId == s.room?.roomId) return
            switchTo(w.room, w.at)
        } catch (_: MarketException) {
            // 查不到就留在原来的直播间，下次再试
        }
    }

    suspend fun track(room: Room) =
        updateSettings { s -> if (s.tracked.any { it.roomId == room.roomId }) s else s.copy(tracked = s.tracked + room) }

    suspend fun untrack(roomId: Long) = updateSettings { s -> s.copy(tracked = s.tracked.filter { it.roomId != roomId }) }

    private suspend fun resolve(input: String) =
        market.findRoom(input) ?: throw MarketException("没认出直播间：请填房间号或直播间链接")

    // ---------- 拉取 ----------

    /** 手动刷新：题目、余额和历史 */
    fun refresh() {
        if (refreshing?.isActive == true) return
        refreshing = scope.launch {
            _state.update { it.copy(loading = true) }
            try {
                followWatched(force = true)
                fetchCurrent(force = true)
                if (market.account != 0L) guarded("获取历史失败") { syncHistory(force = true) }
            } finally {
                _state.update { it.copy(loading = false) }
            }
        }
    }

    /** 面板开着时定时调用；后台刚拉过就跳过 */
    suspend fun poll() {
        followWatched()
        fetchCurrent(force = false)
    }

    private suspend fun fetchCurrent(force: Boolean) {
        if (market.account == 0L) return
        val room = _state.value.room ?: return
        if (!force && nowSec() - roomFetchedAt < LIVE_POLL_SEC - 2) return
        guarded("获取预言失败") {
            fetch(room)
            _state.update { it.copy(message = "") }
        }
    }

    private suspend fun guarded(what: String, block: suspend () -> Unit) {
        try {
            block()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _state.update { it.copy(message = "$what：${e.message ?: e::class.simpleName}") }
        }
    }

    private suspend fun fetch(room: Room) = fetchLock.withLock {
        val account = market.account
        val snap = market.fetchRoom(room)
        val now = nowSec()
        repo.upsert(account, snap.questions, now)
        snap.balance?.let { repo.addBalance(account, BalancePoint(now, it + pendingStake(snap.questions))) }

        // 我参与过的题一结算就从列表里消失，结果要去我的历史里找
        val listed = snap.questions.mapTo(HashSet()) { it.id }
        val missing = repo.unresolved(account, room.anchorId, now - 6 * 3600).any { it.mine > 0 && it.id !in listed }
        val gainMissing = snap.questions.any { it.mine > 0 && it.status == Status.Settled }
        if (missing || gainMissing) syncHistory(force = false)

        if (room.anchorId in _settings.value.pvzAnchors) scene.observe(room, snap.questions)

        if (_state.value.room?.anchorId == room.anchorId) {
            roomFetchedAt = now
            val done = if (_settings.value.showAll) {
                repo.questions(account, QuestionFilter(room.anchorName, from = now - SESSION_SEC), limit = 200).filter { it.status.final }
            } else {
                val recent = repo.questions(account, QuestionFilter(room.anchorName, mineOnly = true, from = now - RECENT_SEC), limit = 6)
                    .filter { it.status == Status.Settled }
                // 只留最近一轮（同一轮的题前后几秒开出）
                recent.firstOrNull()?.let { first -> recent.filter { first.time - it.time <= PVZ_ROUND_SEC } }.orEmpty()
            }
            val questions = snap.questions.filter { !it.status.final }.sortedBy { it.closeAt } + done
            _state.update { if (it.room?.anchorId == room.anchorId) it.copy(questions = questions, coins = snap.balance ?: it.coins) else it }
            reloadPvz()
        }
    }

    private suspend fun syncHistory(force: Boolean) {
        val now = nowSec()
        if (!force && now - historyAt < 15) return
        historyAt = now
        repo.upsert(market.account, market.fetchHistory(), now)
    }

    // ---------- 下注 ----------

    /** 成功返回 true；失败原因写进 message */
    suspend fun join(question: Question, side: Int): Boolean {
        val room = _state.value.room ?: return false
        val claimed = _state.value.let { !it.busy && _state.compareAndSet(it, it.copy(busy = true, message = "")) }
        if (!claimed) return false
        var error = ""
        try {
            market.join(room, question.id, side)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = "参与失败：${e.message}"
        } finally {
            _state.update { it.copy(busy = false) }
        }
        fetchCurrent(force = true)
        if (error.isNotEmpty()) _state.update { it.copy(message = error) }
        return error.isEmpty()
    }

    // ---------- PvZ ----------

    private suspend fun reloadPvz() {
        val anchor = _state.value.room?.anchorId
        val view = if (anchor != null && anchor in _settings.value.pvzAnchors) scene.view(anchor) else null
        _state.update { if (it.room?.anchorId == anchor) it.copy(pvz = view) else it }
    }

    suspend fun setPvzEnabled(anchorId: Long, on: Boolean) {
        updateSettings { it.copy(pvzAnchors = if (on) it.pvzAnchors + anchorId else it.pvzAnchors - anchorId) }
        reloadPvz()
    }

    /** 换关：从第 1 次尝试算起，并取一次关卡数据 */
    suspend fun setPvzLevel(level: Long) {
        savePvz(PvzCurrent(level, nowSec()))
        refreshPvz(level)
    }

    suspend fun resetPvzAttempts() = _state.value.pvz?.current?.let { savePvz(it.copy(since = nowSec())) }

    suspend fun clearPvz() = savePvz(null)

    private suspend fun savePvz(cur: PvzCurrent?) {
        val anchor = _state.value.room?.anchorId ?: return
        repo.savePvzCurrent(anchor, cur)
        reloadPvz()
    }

    suspend fun refreshPvz(level: Long) {
        _state.update { it.copy(pvzMessage = "正在取关卡数据…") }
        val error = try {
            scene.fetchLevel(level)
            ""
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            e.message ?: "取关卡数据失败"
        }
        _state.update { it.copy(pvzMessage = error) }
        reloadPvz()
    }

    // ---------- 后台追踪 ----------

    /**
     * 决定盯哪些直播间。tracked：追踪列表；current：当前直播间（悬浮球显示着、屏幕亮着时）。
     */
    fun watch(tracked: Boolean, current: Boolean) {
        watchTracked = tracked
        watchCurrent = current
        syncWatchers()
    }

    private fun restartWatchers() {
        watcher?.cancel()
        watcher = null
        syncWatchers()
    }

    private fun targets(): List<Room> {
        if (market.account == 0L) return emptyList()
        val s = _settings.value
        return (s.tracked.filter { watchTracked } + listOfNotNull(s.room.takeIf { watchCurrent })).distinctBy { it.roomId }
    }

    private fun syncWatchers() {
        val want = targets().mapTo(HashSet()) { it.roomId }
        for (id in pollers.keys - want) pollers.remove(id)?.cancel()
        _state.update { it.copy(track = it.track.filterKeys(want::contains)) }
        val added = (want - watched).isNotEmpty()
        watched = want
        if (want.isEmpty()) {
            watcher?.cancel()
            watcher = null
        } else if (watcher?.isActive != true || added) {
            // 有新直播间就马上查一次
            watcher?.cancel()
            watcher = scope.launch {
                while (true) {
                    checkLive()
                    delay(CHECK_SEC * 1000)
                }
            }
        }

        val follow = watchCurrent && market.account != 0L
        if (!follow) follower?.cancel()
        if (follow && follower?.isActive != true) {
            follower = scope.launch {
                while (true) {
                    followWatched()
                    delay(FOLLOW_SEC * 1000)
                }
            }
        }
    }

    /** 查一次开播状态，开始或停止拉题目。熄屏后定时器会停，由系统闹钟来调 */
    suspend fun checkLive() = checkLock.withLock {
        val rooms = targets()
        if (rooms.isEmpty()) return@withLock
        val live = try {
            market.liveRooms(rooms).mapTo(HashSet()) { it.room.roomId }
        } catch (e: MarketException) {
            rooms.forEach { r -> setTrack(r) { it.copy(checked = false, error = "查询开播状态失败：${e.message}") } }
            return@withLock
        }
        // 查询期间列表可能变了
        for (room in rooms.filter { it.roomId in watched }) {
            val on = room.roomId in live
            setTrack(room) { TrackState(checked = true, live = on, error = if (on && it.checked) it.error else "") }
            if (on && pollers[room.roomId]?.isActive != true) {
                pollers[room.roomId] = scope.launch {
                    while (true) {
                        record(room)
                        delay(pollSec(room) * 1000)
                    }
                }
            } else if (!on) {
                pollers.remove(room.roomId)?.let {
                    it.cancel()
                    // 刚下播：再拉一次，拿到最后几题的结果
                    record(room)
                }
            }
        }
    }

    private fun setTrack(room: Room, change: (TrackState) -> TrackState) =
        _state.update { it.copy(track = it.track + (room.roomId to change(it.track[room.roomId] ?: TrackState()))) }

    private suspend fun record(room: Room) {
        val error = try {
            fetch(room)
            ""
        } catch (e: MarketException) {
            "记录失败：${e.message}"
        }
        if (room.roomId in watched) setTrack(room) { it.copy(error = error) }
    }

    /** 追踪的直播间要采人数变化；只是看着的直播间，没有题在开时可以慢一点 */
    private fun pollSec(room: Room): Long {
        val s = _state.value
        val tracked = _settings.value.tracked.any { it.roomId == room.roomId }
        return if (tracked || s.questions.any { !it.status.final }) LIVE_POLL_SEC else IDLE_POLL_SEC
    }

    private companion object {
        const val LIVE_POLL_SEC = 10L
        const val IDLE_POLL_SEC = 20L
        const val RECENT_SEC = 15 * 60
        const val CHECK_SEC = 60L
        const val FOLLOW_SEC = 8L
        const val REOPEN_SEC = 120

        /** 「全部预言」往前列多久 */
        const val SESSION_SEC = 12 * 3600
    }
}
