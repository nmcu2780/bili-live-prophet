package prophet.android

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import app.cash.sqldelight.driver.android.AndroidSqliteDriver
import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import prophet.db.ProphetDb
import prophet.ui.DbRepository
import prophet.core.BalancePoint
import prophet.core.Engine
import prophet.core.LiveMarket
import prophet.core.LiveRoom
import prophet.core.Market
import prophet.core.MarketException
import prophet.core.PvzScene
import prophet.core.Question
import prophet.core.QuestionFilter
import prophet.core.Room
import prophet.core.RoomSnapshot
import prophet.core.Status
import prophet.core.Watched
import prophet.core.encode
import prophet.core.parseArchive

private val ROOM = Room(100, 7, "主播")
private val OTHER = Room(200, 8, "另一个主播")

private fun liveOf(room: Room) = LiveRoom(room, "", "", "", "", room.roomId.toInt())

private class FakeMarket : Market {
    override var account = 9L
    var listed = listOf<Question>()
    var history = listOf<Question>()
    var balance = 1000
    var fetches = 0
    var fetchError: MarketException? = null

    /** 各直播间的题不一样时用 */
    var byRoom: Map<Long, List<Question>>? = null
    var joinError: String? = null
    var live = true
    var checks = 0
    var checkError: String? = null
    var watched: Watched? = null

    override suspend fun findRoom(input: String) = when (input) {
        "100" -> ROOM
        else -> null
    }

    override suspend fun liveRooms(rooms: List<Room>): List<LiveRoom> {
        checks++
        checkError?.let { throw MarketException(it) }
        return if (live) rooms.map(::liveOf) else emptyList()
    }

    /** 全站在播的，两个一页 */
    var hot = listOf<LiveRoom>()
    override suspend fun browseLive(page: Int) = hot.chunked(2).getOrElse(page - 1) { emptyList() }

    var found = listOf<LiveRoom>()
    override suspend fun searchLive(keyword: String, page: Int) = if (page == 1) found else emptyList()
    override suspend fun lastWatched() = watched
    override suspend fun fetchRoom(room: Room): RoomSnapshot {
        fetches++
        fetchError?.let { throw it }
        return RoomSnapshot(byRoom?.let { it[room.roomId].orEmpty() } ?: listed, balance)
    }

    override suspend fun fetchHistory() = history
    override suspend fun join(room: Room, questionId: String, side: Int) {
        joinError?.let { throw MarketException(it) }
        listed = listed.map { if (it.id == questionId) it.copy(mine = side) else it }
        balance -= listed.first { it.id == questionId }.ticket
    }

    override fun expectedGain(q: Question, side: Int) = 0
}

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(application = Application::class)
class EngineTest {
    private val start = 1_000_000L
    private val market = FakeMarket()
    private val open = Question("1", 7, 100, "主播", "能过吗", listOf("能", "不能"), listOf(30, 70), 10, Status.Open, openAt = start, closeAt = start + 60)

    private class Env(val engine: Engine, val repo: DbRepository, val now: () -> Long)

    private fun TestScope.env(): Env {
        val now = { start + currentTime / 1000 }
        val context = ApplicationProvider.getApplicationContext<Application>()
        val repo = DbRepository(ProphetDb(AndroidSqliteDriver(ProphetDb.Schema, context, null)), { 0 }, UnconfinedTestDispatcher(testScheduler))
        val http = HttpClient(MockEngine { respond("", io.ktor.http.HttpStatusCode.NotFound) })
        return Env(Engine(market, repo, PvzScene(http, repo, now), backgroundScope, now), repo, now)
    }

    @Test
    fun 下注到结算() = runTest(UnconfinedTestDispatcher()) {
        val e = env()
        market.listed = listOf(open)
        e.engine.start()
        e.engine.openRoom("100")
        assertEquals(listOf(open), e.engine.state.value.questions)

        assertTrue(e.engine.join(open, 2))
        assertEquals(2, e.engine.state.value.questions.single().mine)
        // 门票已扣，但走势记的是结算后的余额，不下凹
        assertEquals(990, e.engine.state.value.coins)
        assertEquals(listOf(BalancePoint(start, 1000)), e.repo.balances(9))

        // 结算后题目从列表里消失，结果从历史补回来
        advanceTimeBy(100_000)
        market.listed = emptyList()
        market.balance = 1004
        market.history = listOf(
            Question("1", anchorName = "主播", counts = listOf(0, 0), ticket = 10, status = Status.Settled, correct = 2, mine = 2, settledAt = e.now(), gain = 4),
        )
        e.engine.poll()
        val settled = e.engine.state.value.questions.single()
        assertEquals(listOf(Status.Settled, 4, listOf(30, 70)), listOf(settled.status, settled.gain, settled.counts))
        assertEquals(4, e.repo.summary(9, QuestionFilter(mineOnly = true)).gain)
        assertEquals(listOf(1000, 1004), e.repo.balances(9).map { it.v })
        // 换个账号看不到我的注
        assertEquals(0, e.repo.summary(8, QuestionFilter(mineOnly = true)).total)
    }

    @Test
    fun 下注失败显示原因() = runTest(UnconfinedTestDispatcher()) {
        val e = env()
        market.listed = listOf(open)
        e.engine.start()
        e.engine.openRoom("100")
        market.joinError = "硬币不足"
        assertFalse(e.engine.join(open, 1))
        assertEquals("参与失败：硬币不足", e.engine.state.value.message)
        assertFalse(e.engine.state.value.busy)
    }

    @Test
    fun 追踪只在开播时拉题目并记人数变化() = runTest(UnconfinedTestDispatcher()) {
        val e = env()
        market.listed = listOf(open)
        market.live = false
        e.engine.start()
        e.engine.track(ROOM)
        e.engine.watch(tracked = true, current = false)
        advanceTimeBy(59_000)
        assertEquals(listOf(1, 0), listOf(market.checks, market.fetches))
        assertEquals("未开播", e.engine.state.value.track.getValue(100).text)

        // 下一次查询发现开播了：每 10 秒拉一次
        market.live = true
        advanceTimeBy(6_000)
        market.listed = listOf(open.copy(counts = listOf(31, 80)))
        advanceTimeBy(20_000)
        assertEquals(3, market.fetches)
        assertEquals(listOf(listOf(30, 70), listOf(31, 80)), e.repo.samples("1").map { it.counts })

        // 下播：补拉一次就停
        market.live = false
        e.engine.checkLive()
        assertEquals(4, market.fetches)
        advanceTimeBy(50_000)
        assertEquals(4, market.fetches)

        e.engine.untrack(100)
        val checks = market.checks
        advanceTimeBy(300_000)
        assertEquals(checks, market.checks)
        assertTrue(e.engine.state.value.track.isEmpty())
    }

    @Test
    fun 查询失败时不影响正在进行的记录() = runTest(UnconfinedTestDispatcher()) {
        val e = env()
        market.listed = listOf(open)
        e.engine.start()
        e.engine.track(ROOM)
        e.engine.watch(tracked = true, current = false)
        market.checkError = "断网"
        e.engine.checkLive()
        assertEquals("查询开播状态失败：断网", e.engine.state.value.track.getValue(100).error)
        val before = market.fetches
        advanceTimeBy(10_100)
        assertEquals(before + 1, market.fetches)
        market.checkError = null
        e.engine.checkLive()
        assertEquals("直播中 · 记录中", e.engine.state.value.track.getValue(100).text)
    }

    @Test
    fun 跟着观看历史切换直播间() = runTest(UnconfinedTestDispatcher()) {
        val e = env()
        market.live = false
        e.engine.start()
        e.engine.openRoom("100")
        fun room() = e.engine.state.value.room!!.roomId

        // 早就看过的不算
        market.watched = Watched(OTHER, start - 500)
        advanceTimeBy(30_000)
        e.engine.followWatched()
        assertEquals(100, room())

        // 刚查过，但点开面板会立刻再查
        market.watched = Watched(OTHER, e.now())
        e.engine.followWatched()
        assertEquals(100, room())
        e.engine.refresh()
        assertEquals(200, room())

        // 手动换回来后，历史里那条只是时间在变，不会被拉走
        e.engine.openRoom("100")
        market.watched = Watched(OTHER, e.now() + 60)
        advanceTimeBy(90_000)
        e.engine.followWatched()
        assertEquals(100, room())

        // 关掉开关就不再跟
        e.engine.updateSettings { it.copy(followWatched = false) }
        market.watched = Watched(ROOM, e.now())
        advanceTimeBy(30_000)
        e.engine.followWatched()
        market.watched = Watched(OTHER, e.now())
        advanceTimeBy(30_000)
        e.engine.followWatched()
        assertEquals(100, room())
    }

    @Test
    fun 显示全部预言() = runTest(UnconfinedTestDispatcher()) {
        val e = env()
        val other = open.copy(id = "2", status = Status.Settled, correct = 1, openAt = start - 600)
        val old = other.copy(id = "3", openAt = start - 13 * 3600)
        market.listed = listOf(open, other, old)
        e.engine.start()
        e.engine.openRoom("100")
        assertEquals(listOf("1"), e.engine.state.value.questions.map { it.id })
        e.engine.updateSettings { it.copy(showAll = true) }
        assertEquals(listOf("1", "2"), e.engine.state.value.questions.map { it.id })
        e.engine.updateSettings { it.copy(showAll = false) }
        assertEquals(listOf("1"), e.engine.state.value.questions.map { it.id })
    }

    @Test
    fun 关卡次数和过期清理() = runTest(UnconfinedTestDispatcher()) {
        val e = env()
        e.engine.start()
        e.engine.openRoom("100")
        e.engine.setPvzEnabled(7, true)
        e.engine.setPvzLevel(22779)
        assertEquals("官网没有 #22779 这个关卡", e.engine.state.value.pvzMessage)

        suspend fun round(id: Int, afterMs: Long) {
            advanceTimeBy(afterMs)
            market.listed = listOf(open.copy(id = "$id", openAt = e.now()), open.copy(id = "$id-b", openAt = e.now()))
            e.engine.poll()
        }
        round(1, 60_000)
        round(2, 60_000)
        assertEquals(2, e.engine.state.value.pvz!!.attempt)
        // 半小时没开题：这一关结束了，新题不算进去
        round(3, 31 * 60_000)
        assertEquals(null, e.engine.state.value.pvz!!.current)
        assertEquals(4, e.repo.pvzTags(7).size)
    }

    @Test
    fun 直播市场先查见过的再按热度找() = runTest(UnconfinedTestDispatcher()) {
        val e = env()
        val c = Room(300, 9, "丙")
        val d = Room(400, 10, "丁")
        market.listed = listOf(open)
        e.engine.start()
        e.engine.openRoom("100") // 见过有预言的直播间
        market.hot = listOf(liveOf(ROOM), liveOf(OTHER), liveOf(c), liveOf(d))
        val done = open.copy(status = Status.Settled)
        market.byRoom = mapOf(100L to listOf(open), 200L to listOf(done), 300L to listOf(open.copy(status = Status.Closed)), 400L to listOf(open, done))

        val live = LiveMarket(market, e.repo)
        fun found() = live.state.value.entries.map { it.live.room.roomId }
        live.scan(restart = true)
        assertEquals(listOf(100L), found())
        assertEquals("同一个直播间不重复查", 2, live.state.value.scanned)
        live.scan(restart = false)
        // 还能下注的在前，等结算的在后
        assertEquals(listOf(400L, 100L, 300L), found())
        assertEquals(1, live.state.value.entries.first().questions.size)
        live.scan(restart = false)
        assertTrue(live.state.value.message.isNotEmpty())
        assertFalse(live.state.value.scanning)

        market.byRoom = mapOf(100L to listOf(open))
        live.refresh()
        assertEquals(listOf(100L), found())
        // 找到过的记住了，下次先查
        assertEquals(setOf(100L, 300L, 400L), e.repo.marketRooms().map { it.roomId }.toSet())
    }

    @Test
    fun 直播市场搜索列出没在预言的() = runTest(UnconfinedTestDispatcher()) {
        val e = env()
        market.found = listOf(liveOf(ROOM), liveOf(OTHER))
        market.hot = listOf(liveOf(Room(300, 9, "丙")))
        market.byRoom = mapOf(100L to listOf(open))
        val live = LiveMarket(market, e.repo, "主播")
        live.scan(restart = true)
        assertEquals(listOf(100L), live.state.value.entries.map { it.live.room.roomId })
        assertEquals(listOf(200L), live.state.value.idle.map { it.room.roomId })
        // 刷新时预言结束了，挪到下面去，不会两边都有
        market.byRoom = emptyMap()
        live.refresh()
        assertEquals(emptyList<Any>(), live.state.value.entries)
        assertEquals(listOf(200L, 100L), live.state.value.idle.map { it.room.roomId })

        market.found = emptyList()
        val none = LiveMarket(market, e.repo, "没有的")
        none.scan(restart = true)
        assertEquals("没搜到正在直播的直播间", none.state.value.message)
    }

    @Test
    fun 直播市场遇到风控就停() = runTest(UnconfinedTestDispatcher()) {
        val e = env()
        market.hot = listOf(liveOf(ROOM), liveOf(OTHER))
        market.fetchError = MarketException("被拦截", -352)
        val live = LiveMarket(market, e.repo)
        live.scan(restart = true)
        assertEquals("已停止查找：被拦截", live.state.value.message)
        assertEquals(1, market.fetches)
        assertFalse(live.state.value.scanning)
        // 单个直播间出错不影响其他的
        market.fetchError = MarketException("超时")
        live.scan(restart = true)
        assertEquals(2, live.state.value.scanned)
        assertEquals("", live.state.value.message)
    }

    @Test
    fun 导出再导入得到同样的数据() = runTest(UnconfinedTestDispatcher()) {
        val e = env()
        market.listed = listOf(open.copy(mine = 1), open.copy(id = "2", openAt = start + 5))
        market.history = listOf(
            Question("0", anchorName = "别的主播", options = listOf("能", "不能"), ticket = 10, status = Status.Settled, correct = 2, mine = 1, settledAt = 50, gain = -10),
        )
        e.engine.start()
        e.engine.openRoom("100")
        val archive = parseArchive(e.repo.export().encode("t"))
        val all = QuestionFilter()
        val before = e.repo.questions(9, all, 10)
        assertEquals(listOf("2", "1", "0"), before.map { it.id })
        assertEquals(listOf("1"), e.repo.questions(9, all, 1, 1).map { it.id })

        e.repo.clear()
        assertEquals(0, e.repo.stats(9).questions)
        // 导两次也不会重复
        repeat(2) { e.repo.import(archive) }
        assertEquals(before, e.repo.questions(9, all, 10))
        assertEquals(1, e.repo.samples("1").size)
        assertEquals(listOf("主播" to 2, "别的主播" to 1), e.repo.anchors(9, false).map { it.name to it.count })
        assertEquals(listOf(BalancePoint(start, 1010)), e.repo.balances(9))
    }
}
