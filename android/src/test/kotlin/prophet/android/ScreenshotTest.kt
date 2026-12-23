package prophet.android

import android.app.Application
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.click
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.pinch
import androidx.compose.ui.test.performClick
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import prophet.ui.TotalContent
import prophet.ui.boardTabs
import prophet.ui.Form
import prophet.ui.FormFilter
import prophet.ui.FormRow
import prophet.ui.LevelContent
import prophet.ui.LiveMarketContent
import prophet.ui.OfficialContent
import prophet.ui.LoginContent
import prophet.ui.MainFrame
import prophet.ui.Page
import prophet.ui.PredictDetailContent
import prophet.ui.ProphetActions
import prophet.ui.ProphetContent
import prophet.ui.ProphetTheme
import prophet.ui.PlazaContent
import prophet.ui.PlazaSummary
import prophet.ui.PluginContent
import prophet.ui.PluginData
import prophet.ui.SettingsActions
import prophet.ui.SettingsContent
import prophet.ui.SettingsUi
import prophet.ui.TotalData
import prophet.core.AnchorCount
import prophet.core.Outcome
import prophet.core.Winner
import prophet.core.Predict
import prophet.core.PredictBet
import prophet.core.PredictOption
import prophet.core.Plugin
import prophet.core.PluginField
import prophet.core.BetEvent
import prophet.core.ChartRange
import prophet.core.CoinMode
import prophet.core.LiveEntry
import prophet.core.LiveMarketState
import prophet.core.LiveRoom
import prophet.core.LiveState
import prophet.core.PvzCurrent
import prophet.core.PvzLevel
import prophet.core.PvzOutcome
import prophet.core.PvzSession
import prophet.core.PvzSnap
import prophet.core.PvzView
import prophet.core.Question
import prophet.core.Room
import prophet.core.Settings
import prophet.core.Status
import prophet.core.StorageStats
import prophet.core.Summary
import prophet.core.TrackState
import prophet.core.balanceView
import prophet.core.bilibili.PlazaBet
import prophet.core.bilibili.PlazaMine
import prophet.core.bilibili.PlazaDetail
import prophet.core.bilibili.PlazaOption
import prophet.core.bilibili.PlazaOrder
import prophet.core.bilibili.PlazaPredict
import prophet.core.bilibili.PlazaState
import prophet.core.bilibili.PlazaTag
import prophet.core.bilibili.PlazaTopic

/** 用虚构数据渲染每个页面。图片在 android/build/outputs/roborazzi，用 recordRoborazziDebug 生成 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class)
class ScreenshotTest {
    @get:Rule
    val compose = createComposeRule()

    private val app = androidx.test.core.app.ApplicationProvider.getApplicationContext<Application>()
    private val now = System.currentTimeMillis() / 1000
    private val room = Room(10001, 7, "示例主播")
    private val level = PvzLevel(22779, "束手束脚", "Lexspire", listOf("自选卡", "运气关"), "", "", 2341, 12, 73, 70, 1054, 541, now)
    private val joined = mutableListOf<Pair<String, Int>>()

    private fun q(id: String, title: String, counts: List<Int>, status: Status = Status.Open, ticket: Int = 10) = Question(
        id, 7, 10001, "示例主播", title, listOf("能", "不能"), counts, ticket, status, openAt = now - 60, closeAt = now + 149,
    )

    private val questions = listOf(
        q("1", "这局能不能吃鸡？", listOf(182, 341)),
        q("2", "这局能不能拿到 MVP？", listOf(96, 410), Status.Closed, 50).copy(mine = 2),
        q("3", "上一局能不能进决赛圈？", listOf(420, 180), Status.Settled, 100).copy(correct = 1, mine = 1, gain = 43),
    )
    private val state = LiveState(9, room, 3260, questions, track = mapOf(10001L to TrackState(checked = true, live = true)))
    private val settings = Settings(room = room, tracked = listOf(room, Room(10002, 8, "另一个主播")), pvzAnchors = setOf(7))

    private val actions = object : ProphetActions {
        override val shareTarget = true
        override fun refresh() = Unit
        override suspend fun join(q: Question, side: Int) = true.also { joined += q.id to side }
        override suspend fun openRoom(input: String) = "没认出直播间：请填房间号或直播间链接"
        override fun expectedGain(q: Question, side: Int) = 12
        override fun setPvzLevel(level: Long) = Unit
        override fun resetPvz() = Unit
        override fun clearPvz() = Unit
        override fun refreshPvz(level: Long) = Unit
    }

    private fun show(name: String, dark: Boolean = true, content: @Composable () -> Unit) {
        // 倒计时会让时钟一直有事可做
        compose.mainClock.autoAdvance = false
        compose.setContent { ProphetTheme(dark) { Surface { content() } } }
        compose.mainClock.advanceTimeBy(800)
        shot(name)
    }

    private fun clickFirst(text: String) = compose.onAllNodesWithText(text).onFirst().performClick()

    private fun shot(name: String) = compose.onRoot().captureRoboImage("build/outputs/roborazzi/$name.png")

    @Composable
    private fun Prophet(state: LiveState, settings: Settings) = MainFrame(Page.Prophet, true, {}) {
        ProphetContent(state, settings, actions, {}, {}, { p, room -> PluginContent(p, room, "张三", PluginData(listOf("胜率" to "51.5%", "段位" to null), now)) {} })
    }

    @Test
    fun 预言_点选项要确认() {
        show("prophet") { Prophet(state, settings) }
        clickFirst("能")
        compose.mainClock.advanceTimeBy(800)
        shot("prophet-confirm")
        assertEquals(emptyList<Any>(), joined)
        compose.onNodeWithText("确认").performClick()
        compose.mainClock.advanceTimeBy(100)
        assertEquals(listOf("1" to 1), joined)
    }

    @Test
    fun 预言_跳过确认() {
        show("prophet-light", dark = false) { Prophet(state, settings.copy(skipConfirm = true)) }
        clickFirst("能")
        compose.mainClock.advanceTimeBy(100)
        assertEquals(listOf("1" to 1), joined)
    }

    @Test
    fun 预言_关卡卡片() = show("prophet-pvz") {
        Prophet(state.copy(pvz = PvzView(PvzCurrent(22779, now - 900), level, 4)), settings)
    }

    private val plugin = Plugin("战绩查询", "查主播的战绩", "昵称", "https://api.example.com/u?q={input}", fields = listOf(PluginField("胜率", "rate")))

    @Test
    fun 预言_自定义插件() = show("prophet-plugin") { Prophet(state, settings.addPlugin(plugin).setPlugin(plugin.name, 7, "张三")) }

    @Test
    fun 预言_未登录() = show("prophet-anonymous") { Prophet(LiveState(), Settings()) }

    @Test
    @Config(qualifiers = "+land")
    fun 预言_多选项() = show("prophet-options") {
        val many = q("9", "这局第几名？", listOf(40, 25, 20, 15)).copy(options = listOf("第一", "前三", "前十", "其他"))
        Prophet(state.copy(questions = listOf(many)), settings)
    }

    /** 每天晚上打一场，其他时间没有数据 */
    private fun sessions(): List<BetEvent> {
        val r = java.util.Random(7)
        return (0 until 6).flatMap { day ->
            (0 until 25).map { i -> BetEvent(now - (6 - day) * 86400L + i * 240, if (r.nextInt(10) < 7) 4 + r.nextInt(30) else -50, 50) }
        }
    }

    private val form = Form(
        (questions.asReversed() + q("4", "这关能不能过？", listOf(22, 90), Status.Settled).copy(correct = 2, openAt = now - 9000)).map { FormRow.Live(it) } + listOf(
            FormRow.Plaza(Predict(1, "哪支队伍能取胜？", listOf(PredictOption("甲队", 64, true), PredictOption("乙队", 36)), Status.Settled, "863.4万", now - 90000, listOf(PredictBet("甲队", 45.5)), 45.5)),
            FormRow.Plaza(Predict(2, "谁能拿到年度第一？", listOf(PredictOption("选手一", 52), PredictOption("选手二", 30), PredictOption("其他", 18)), Status.Open, "221.8万", now + 90000, listOf(PredictBet("其他", null)))),
        ),
        Summary(4, 2, 1, 2, 2, 33), 2,
    ) {}

    private val plaza = PlazaSummary(PlazaMine(3260.4, 128.5, 62.5, 1200.0, 1328.5))

    @Composable
    private fun Board(onRoom: (String?) -> Unit = {}, onFilter: (FormFilter) -> Unit = {}) {
        val s = Summary(101, 101, 40, 101, 59, 720, 1340, 620)
        var filter by remember { mutableStateOf(FormFilter()) }
        var room by remember { mutableStateOf<String?>(null) }
        MainFrame(Page.Board, true, {}) {
            TotalContent(
                TotalData(balanceView(emptyList(), sessions(), 3260, 50, ChartRange.Week, now), s, Summary(6, 6, 2, 6, 4, 32)),
                ChartRange.Week, {}, listOf(AnchorCount("示例主播", 320), AnchorCount("另一个主播", 96)), room, {
                    room = it
                    onRoom(it)
                },
                Summary(320, 300, 140, 68, 41, 612, 900, 288, 1700, 96, -50, 298, 253, 1240), plaza, {},
                filter, {
                    filter = it
                    onFilter(it)
                },
                listOf(10, 11, 50), form, CoinMode.People, { _, side -> side * 7 }, track = { Text("直播中 · 记录中") }, detail = { Text("详情${it.id}") },
            )
        }
    }

    @Test
    fun 总数据_点图看某个时刻() {
        show("board-total") { Board() }
        compose.onNodeWithContentDescription("余额走势", substring = true).performTouchInput { click(center) }
        compose.mainClock.advanceTimeBy(600)
        shot("board-total-cursor")
        compose.onNodeWithContentDescription("余额走势", substring = true).performTouchInput {
            pinch(center - Offset(50f, 0f), center - Offset(250f, 0f), center + Offset(50f, 0f), center + Offset(250f, 0f))
        }
        compose.mainClock.advanceTimeBy(600)
        shot("board-total-zoom")
        compose.onNodeWithText("复位").performClick()
    }

    @Test
    @Config(qualifiers = "w412dp-h3400dp")
    fun 展板_统计和表单() {
        var room: String? = ""
        var filter = FormFilter()
        fun click(text: String, index: Int = 0) {
            compose.onAllNodesWithText(text)[index].performClick()
            compose.mainClock.advanceTimeBy(1000)
        }
        show("board") { Board({ room = it }) { filter = it } }
        click("称号")
        compose.onNodeWithText("韭菜").assertExists()
        click("称号")

        // 默认是全部直播间，没有追踪开关
        compose.onNodeWithText("直播中 · 记录中").assertDoesNotExist()
        click("全部直播间（416 题）")
        shot("board-dropdown")
        click("另一个主播（96 题）")
        assertEquals("另一个主播", room)
        compose.onNodeWithText("直播中 · 记录中").assertExists()
        click("另一个主播（96 题）")
        click("全部直播间（416 题）")
        assertEquals(null, room)

        // 筛选：下拉框、日期、结果，互不影响
        click("全部直播间和官方市场")
        click("官方市场", index = 0)
        assertEquals(FormFilter(plazaOnly = true), filter)
        click("仅亏损")
        assertEquals(FormFilter(plazaOnly = true, outcome = Outcome.Loss), filter)

        click("更多筛选")
        // 第一个是直播间统计里的字
        click("人多的赢", index = 1)
        assertEquals(FormFilter(plazaOnly = true, outcome = Outcome.Loss, winner = Winner.Hot), filter)
        // 官方市场没有门票
        compose.onNodeWithText("门票").assertDoesNotExist()
        click("清除筛选")
        assertEquals(FormFilter(), filter)
        click("50")
        assertEquals(FormFilter(ticket = 50), filter)
        shot("board-filters")
        click("清除筛选")
        click("收起筛选")

        // 没参与的题也有两边的盈利
        compose.onAllNodesWithText("+7").onFirst().assertExists()
        click("谁能拿到年度第一？")
        compose.onNodeWithText("详情2").assertExists()
    }

    @Test
    fun 官方市场子模块() {
        val list = form.rows.filterIsInstance<FormRow.Plaza>().map { it.p }
        show("board-plaza") { MainFrame(Page.Board, true, {}) { PlazaContent(plaza, list, "", {}) { Text("详情${it.id}") } } }
        compose.onNodeWithText("已开奖").performClick()
        compose.mainClock.advanceTimeBy(1000)
        compose.onNodeWithText("谁能拿到年度第一？").assertDoesNotExist()
        compose.onNodeWithText("哪支队伍能取胜？").performClick()
        compose.mainClock.advanceTimeBy(1000)
        compose.onNodeWithText("详情1").assertExists()
    }

    @Test
    @Config(qualifiers = "w412dp-h1300dp")
    fun 直播市场() = show("market-live") {
        fun live(id: Long, name: String, title: String) = LiveRoom(Room(id, id, name), title, "", "", "怀旧游戏", 67840)
        val state = LiveMarketState(
            listOf(LiveEntry(live(1, "示例主播", "今晚冲关"), questions.take(2)), LiveEntry(live(2, "另一个主播", "随便玩玩"), questions.subList(1, 2))), scanned = 99,
        )
        MainFrame(Page.Market, true, {}) { LiveMarketContent(state, CoinMode.People, "", false, {}, {}, {}, {}, {}) }
    }

    @Test
    fun 直播市场_先筛已找到的再搜全部() {
        fun live(id: Long, name: String, area: String) = LiveRoom(Room(id, id, name), "标题$id", "", "", area, 6784)
        val state = LiveMarketState(listOf(LiveEntry(live(1, "示例主播", "怀旧游戏"), questions.take(1)), LiveEntry(live(2, "另一个主播", "网游"), questions.take(1))), listOf(live(3, "没预言的主播", "怀旧游戏")), 3)
        var input by mutableStateOf("怀旧")
        var searching by mutableStateOf(false)
        show("market-filter") {
            MainFrame(Page.Market, true, {}) { LiveMarketContent(state, CoinMode.People, input, searching, { input = it }, { searching = true }, {}, {}, {}) }
        }
        compose.onNodeWithText("示例主播").assertExists()
        compose.onNodeWithText("另一个主播").assertDoesNotExist()
        compose.onNodeWithText("搜索全部直播间").performClick()
        compose.mainClock.advanceTimeBy(1000)
        assertEquals(true, searching)
        compose.onNodeWithText("搜到 3 个直播间，2 个在预言").assertExists()
    }

    @Test
    @Config(qualifiers = "w412dp-h1300dp")
    fun 官方市场_展开投注要确认() {
        var bets = 0
        show("market-official") {
        val tags = listOf("全部", "游戏", "体育", "文娱", "科技").mapIndexed { i, n -> PlazaTag(i, n) }
        val cards = listOf(
            PlazaTopic(4, "示例专题", "总硬币奖池：1.3亿　参与人数：86.1万", "一起来猜后续走向", ""),
            PlazaPredict(1, "哪支队伍能取胜？", "硬币奖池：863.4万　12月24日 00:00封盘", PlazaState.Open, listOf(PlazaOption(1, "甲队", 64, false), PlazaOption(2, "乙队", 36, false))),
            PlazaPredict(2, "谁能拿到年度第一？", "硬币奖池：221.8万　已开奖", PlazaState.Settled, listOf(PlazaOption(1, "选手一", 52, true), PlazaOption(2, "选手二", 30, false), PlazaOption(3, "其他", 18, false))),
        )
        MainFrame(Page.Market, true, {}) {
            OfficialContent(tags, 0, PlazaState.Open, PlazaOrder.Hot, null, cards, false, "", {}, {}, {}, {}, {
                var option by remember { mutableStateOf<Int?>(null) }
                var coins by remember { mutableStateOf("10") }
                var confirming by remember { mutableStateOf(false) }
                val d = PlazaDetail(PlazaState.Open, it.options, "8634210", "1.2万", "12月24日 00:00", "比赛结束后", 3260.4, listOf(PlazaBet(1, 20, null)))
                PredictDetailContent(d, option, coins, 15.6, confirming, false, "", { o -> option = o }, { c -> coins = c }, { c -> confirming = c }, { bets++ }, {})
            }, {}, {})
        }
        }
        compose.onNodeWithText("哪支队伍能取胜？").performClick()
        compose.mainClock.advanceTimeBy(1000)
        compose.onNodeWithText("参与预测").assertIsNotEnabled()
        clickFirst("乙队")
        clickFirst("100")
        compose.mainClock.advanceTimeBy(600)
        shot("market-official-open")
        compose.onNodeWithText("参与预测").performClick()
        compose.mainClock.advanceTimeBy(600)
        shot("market-official-confirm")
        assertEquals(0, bets)
        compose.onNodeWithText("确认投入").performClick()
        compose.mainClock.advanceTimeBy(100)
        assertEquals(1, bets)
    }

    @Test
    fun 打开PvZ插件展板才有关卡() {
        assertEquals(listOf("总数据", "官方市场", "关卡"), boardTabs(settings).map { it.label })
        assertEquals(listOf("总数据", "官方市场"), boardTabs(settings.copy(pvzAnchors = emptySet())).map { it.label })
    }

    @Test
    fun 关卡() = show("board-level") {
        val list = listOf(
            PvzSession(7, 22779, now - 900, now - 30, 4, PvzOutcome.Playing, level),
            PvzSession(7, 22011, now - 9000, now - 2000, 11, PvzOutcome.Quit, level.copy(id = 22011, name = "寸步难行")),
            PvzSession(7, 21877, now - 20000, now - 9500, 3, PvzOutcome.Clear, level.copy(id = 21877, name = "晴天")),
        )
        val snaps = (0 until 30).map { PvzSnap(now - 900 + it * 30, 2341 + it * 3, 70 + it / 6, 1054 + it * 2, 541 + it) }
        LevelContent(list, list[0], snaps, {}, {})
    }

    @Test
    @Config(qualifiers = "w412dp-h1700dp")
    fun 设置_添加插件要先看清楚() {
        var saved = settings
        val none = object : SettingsActions {
            override fun login() = Unit
            override fun logout() = Unit
            override fun setBall(on: Boolean) = Unit
            override fun update(change: (Settings) -> Settings) {
                saved = change(saved)
            }

            override fun setPvz(anchorId: Long, on: Boolean) = Unit
            override fun levels() = Unit
            override suspend fun readPlugin(text: String) = plugin to ""
            override fun openPluginFile(onText: (String?) -> Unit) = onText("{}")
            override fun export() = Unit
            override fun import() = Unit
            override fun clear() = Unit
        }
        show("settings") {
            SettingsContent(SettingsUi(state, settings.addPlugin(plugin.copy(name = "已有的插件")), true, StorageStats(1_340_000, 1520, 412, 230, 96), ""), none)
        }
        compose.onNodeWithText("显示预言历史").assertDoesNotExist()
        fun click(text: String) {
            compose.onNodeWithText(text).performClick()
            compose.mainClock.advanceTimeBy(1000)
        }
        click("添加插件")
        click("选文件")
        click("下一步")
        compose.onNodeWithText("会访问 api.example.com", substring = true).assertExists()
        shot("settings-plugin")
        assertEquals(0, saved.plugins.size)
        click("添加")
        assertEquals(listOf(plugin), saved.plugins)
        compose.onNodeWithText("添加插件").assertExists()
    }

    @Test
    fun 登录() = show("login") { LoginContent("https://example.com/qr", "", AndroidPlatform(app, Prefs(app))::qr, {}, {}, {}, {}) }
}
