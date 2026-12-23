package prophet.core.bilibili

import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.client.request.forms.FormDataContent
import io.ktor.http.HttpHeaders
import io.ktor.http.headersOf
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlin.time.Instant
import kotlinx.coroutines.test.runTest
import prophet.core.LiveRoom
import prophet.core.MarketException
import prophet.core.Question
import prophet.core.Room
import prophet.core.Status
import prophet.core.Watched

class BilibiliTest {
    @Test
    fun 从分享文字认房间号() {
        assertEquals(23L, roomIdIn(" 23 "))
        assertEquals(6L, roomIdIn("【直播】来看 https://live.bilibili.com/6?share_source=copy 吧"))
        assertEquals(7L, roomIdIn("https://live.bilibili.com/h5/7"))
        assertNull(roomIdIn("https://www.bilibili.com/video/BV1"))
        assertNull(roomIdIn("0"))
    }

    private val session = BiliSession(mapOf("DedeUserID" to "9", "bili_jct" to "c", "SESSDATA" to "a%2Cb"))
    private val room = Room(100, 7, "主播")

    private fun market(session: BiliSession? = this.session, body: (String) -> String): Pair<BilibiliMarket, MockEngine> {
        val engine = MockEngine { respond(body(it.url.toString())) }
        return BilibiliMarket(HttpClient(engine)) { session } to engine
    }

    @Test
    fun 直播间列表() = runTest {
        val (m, engine) = market {
            """{"code":0,"data":{"user_smh_num":120,"prophets":[{"my_answer":2,"prophet":{"prophet_id":123,"prophet_status":1,"smh_spend":10,
               "count_down_time":1700000000,"correct_answer":0,"question":{"question":"能赢吗","answer_a":"能","answer_b":"不能"},
               "answer_count":{"a":3,"b":5}}},{"prophet":{}},{"my_answer":7,"prophet":{"prophet_id":"x","correct_answer":-1,"question":null}}]}}"""
        }
        val snap = m.fetchRoom(room)
        assertEquals(120, snap.balance)
        assertEquals(
            Question("123", 7, 100, "主播", "能赢吗", listOf("能", "不能"), listOf(3, 5), 10, Status.Open, mine = 2, closeAt = 1700000000),
            snap.questions[0],
        )
        assertEquals(listOf(0, 0), snap.questions[1].let { listOf(it.mine, it.correct) })
        assertEquals(2, snap.questions.size)
        // Cookie 原样带上，不能把百分号编码解开
        assertTrue("SESSDATA=a%2Cb" in engine.requestHistory.single().headers[HttpHeaders.Cookie]!!)
    }

    @Test
    fun 历史只有结算了才有收益() = runTest {
        fun item(id: Int, status: Int) =
            """{"my_answer":1,"smh_num_change":-20,"anchor_name":"主播","prophet":{"prophet_id":$id,"prophet_status":$status,"publish_time":17}}"""
        val (m, _) = market { """{"code":0,"data":{"prophet_history":[${item(1, 3)},${item(2, 1)}]}}""" }
        assertEquals(listOf(-20, null), m.fetchHistory().map { it.gain })
    }

    @Test
    fun 错误码变成异常() = runTest {
        val (m, _) = market { """{"code":-101,"message":"账号未登录"}""" }
        assertEquals(-101, assertFailsWith<MarketException> { m.fetchHistory() }.code)
        val (html, _) = market { "<html>" }
        assertFailsWith<MarketException> { html.fetchHistory() }
        val (anon, engine) = market(session = null) { "{}" }
        assertFailsWith<MarketException> { anon.join(room, "1", 1) }
        assertTrue(engine.requestHistory.isEmpty())
    }

    @Test
    fun 猜对收益() {
        val (m, _) = market { "" }
        fun gain(own: Int, other: Int, status: Status, mine: Int = 0) =
            m.expectedGain(Question("1", counts = listOf(other, own), ticket = 50, status = status, mine = mine), 2)
        // 封盘后和真实赢单一致
        assertEquals(listOf(168, 50, 356, 18), listOf(gain(80, 270, Status.Settled), gain(254, 254, Status.Closed), gain(53, 378, Status.Settled), gain(269, 97, Status.Closed)))
        // 下注前要算上自己，下注后人数里已经有自己
        assertEquals(166, gain(80, 270, Status.Open))
        assertEquals(168, gain(80, 270, Status.Open, mine = 2))
        assertEquals(0, gain(0, 9, Status.Closed))
        assertEquals(0, m.expectedGain(Question("1", counts = null, ticket = 10), 1))
    }

    @Test
    fun 批量查开播() = runTest {
        val (m, engine) = market(session = null) {
            """{"code":0,"data":{"7":{"room_id":100,"uid":7,"live_status":1,"uname":"主播","title":"t","cover_from_user":"","keyframe":"k","area_v2_name":"区","online":5},"8":{"room_id":200,"uid":8,"live_status":2},"9":{"room_id":300,"uid":9,"live_status":0}}}"""
        }
        assertEquals(listOf(LiveRoom(room, "t", "k", "", "区", 5)), m.liveRooms(listOf(room, Room(200, 8, ""), Room(300, 9, ""))))
        assertEquals(listOf("7", "8", "9"), engine.requestHistory.single().url.parameters.getAll("uids[]"))
        val (none, _) = market { """{"code":0,"data":[]}""" }
        assertEquals(emptyList(), none.liveRooms(listOf(room)))
    }

    @Test
    fun 官方市场列表() = runTest {
        val engine = MockEngine {
            respond(
                """{"code":0,"data":{"has_more":true,"list":[
                {"card_type":2,"group":{"id":4,"title":"专题","description":"d","banner":"b","card_banner":"c","display_text":"n","preview_predicts":[{"id":1,"options":null}]}},
                {"card_type":1,"predict":{"id":267,"title":"谁赢","classify_id":1,"state":3,"options":[{"opt_idx":1,"opt_desc":"甲","percent":"64","is_answer":true},{"opt_idx":2,"opt_desc":"乙","percent":"36","is_answer":false}],"display_text":"奖池"}},
                {"card_type":9}]}}""",
            )
        }
        val predict = PlazaPredict(267, "谁赢", "奖池", PlazaState.Settled, listOf(PlazaOption(1, "甲", 64, true), PlazaOption(2, "乙", 36, false)))
        val page = BiliPlaza(HttpClient(engine)) { null }.list(1, PlazaState.Open, PlazaOrder.Closing, 2, listOf(predict))
        assertEquals(PlazaPage(listOf(PlazaTopic(4, "专题", "n", "d", "c"), predict), true), page)
        val form = (engine.requestHistory.single().body as FormDataContent).formData
        assertEquals(listOf("1", "3", "1", "2", "267"), listOf("classify_id", "order_type", "state_filter", "page", "displayed_list").map { form[it] })
    }

    private fun plaza(session: BiliSession? = this.session, body: String): Pair<BiliPlaza, MockEngine> {
        val engine = MockEngine { respond(body) }
        return BiliPlaza(HttpClient(engine)) { session } to engine
    }

    @Test
    fun 官方预测详情() = runTest {
        fun body(state: Int) = """{"code":0,"data":{"title":"t","state":$state,"options":[{"opt_idx":1,"opt_desc":"会","percent":93,"coin_cnt":98404677,"is_answer":true}],
            "total_coin":105884197,"people_cnt":"8.6万","close_time":"12月25日 18:30","settle_text":"节目收官后","coin_balance":10577.2,
            "user_bets":[{"opt_idx":1,"coins":10,"gain":-1000},{"opt_idx":1,"coins":20,"gain":155}],"total_gain":-845,"extra":null}}"""
        val open = plaza(body = body(1)).first.detail(201)
        assertEquals(listOf(PlazaOption(1, "会", 93, true)), open.options)
        assertEquals(listOf("105884197", "8.6万", "10577.2"), listOf(open.pool, open.people, "${open.balance}"))
        assertEquals(listOf(null, null), open.bets.map { it.gain })
        assertEquals(listOf(-10.0, 1.55), plaza(body = body(3)).first.detail(201).bets.map { it.gain })
        // 没投过时是 null
        assertEquals(emptyList(), plaza(body = """{"code":0,"data":{"state":1,"options":[],"user_bets":null}}""").first.detail(1).bets)
    }

    @Test
    fun 官方预测投注() = runTest {
        val (ok, engine) = plaza(body = """{"code":0,"data":{"options":[]}}""")
        ok.bet(201, 2, 50)
        val req = engine.requestHistory.single()
        val form = (req.body as FormDataContent).formData
        assertEquals(mapOf("predict_id" to "201", "opt_idx" to "2", "coins" to "50", "csrf" to "c"), form.names().associateWith { form[it] })
        assertTrue(req.url.toString().endsWith("/predict/bet"))
        assertFailsWith<IllegalArgumentException> { ok.bet(201, 2, 5001) }
        assertFailsWith<IllegalArgumentException> { ok.bet(201, 2, 0) }
        assertEquals(1, engine.requestHistory.size)

        val risk = assertFailsWith<MarketException> { plaza(body = """{"code":-352,"message":"风控校验失败"}""").first.bet(1, 1, 1) }
        assertTrue("B 站 App" in risk.message!!)
        val (anon, none) = plaza(session = null, body = "{}")
        assertFailsWith<MarketException> { anon.bet(1, 1, 1) }
        assertTrue(none.requestHistory.isEmpty())
    }

    @Test
    fun 预测市场我的数据() = runTest {
        val http = HttpClient(
            MockEngine {
                val u = it.url.toString()
                respond(
                    when {
                        "mine/overview" in u -> """{"code":0,"data":{"balance":"unknown","half_year_profit":"-12.5","accuracy":-1}}"""
                        "mine/coin/records" in u -> """{"code":0,"data":{"half_year_profit":-12.5,"total_cost":100,"total_award":"87.5","list":[]}}"""
                        else -> {
                            assertEquals("1", it.url.parameters["type"])
                            """{"code":0,"data":{"page":{"num":2,"size":20,"total":21},"list":[
                               {"predict_id":5,"title":"甲","show_status":3,"pool_coins":"863.4万","close_time":100,"answer_time":200,"total_profit":"-10","options":[{"opt_desc":"会","profit":-10}]},
                               {"predict_id":6,"title":"乙","show_status":1,"pool_coins":12,"close_time":300,"total_profit":0,"options":[{"opt_desc":"不会","profit":0}]}]}}"""
                        }
                    },
                )
            },
        )
        val plaza = BiliPlaza(http) { session }
        assertEquals(PlazaMine(null, -12.5, null, 100.0, 87.5), plaza.mine())
        val r = plaza.records(PlazaRecordType.Settled, 2)
        assertEquals(21, r.total)
        assertEquals(PlazaRecord(5, "甲", PlazaState.Settled, "863.4万", 200, -10.0, listOf("会" to -10.0)), r.list[0])
        // 没开奖的收益是 0，不能当成不赚不亏
        assertEquals(PlazaRecord(6, "乙", PlazaState.Open, "12", 300, null, listOf("不会" to null)), r.list[1])
    }

    @Test
    fun 预测市场的时间没有年份() {
        val now = Instant.parse("2026-12-23T12:00:00Z").epochSeconds
        fun at(note: String, open: Boolean) = plazaTime(note, open, now).let { if (it == 0L) "" else "${Instant.fromEpochSeconds(it)}" }
        assertEquals("2026-12-25T10:30:00Z", at("硬币奖池：1.0亿　12月25日 18:30封盘", true))
        assertEquals("2026-11-15T00:09:00Z", at("硬币奖池：2.4亿　11月15日 08:09开奖", false))
        // 跨年：明年才封盘，去年开的奖
        assertEquals("2027-01-02T16:00:00Z", at("1月3日 00:00封盘", true))
        assertEquals("2025-12-30T16:00:00Z", at("12月31日 00:00开奖", false))
        // 到点了但状态还没变
        assertEquals("2026-12-23T11:00:00Z", at("12月23日 19:00封盘", true))
        assertEquals("", at("已开奖", false))
        val p = PlazaPredict(1, "t", "硬币奖池：863.4万　12月24日 00:00封盘", PlazaState.Open, listOf(PlazaOption(1, "甲", 80, false), PlazaOption(2, "乙", 0, false))).toPredict(now)
        assertEquals("863.4万", p.pool)
        assertEquals(listOf(25, null), p.options.map { it.gainPer100 })
    }

    @Test
    fun 搜索直播间() = runTest {
        val (m, engine) = market {
            if ("finger/spi" in it) """{"code":0,"data":{"b_3":"dev","b_4":"x"}}"""
            else if ("page=2" in it) """{"code":0,"data":{"numResults":1}}"""
            else """{"code":0,"data":{"result":[
                {"roomid":100,"uid":7,"uname":"主播","title":"打<em class=\"keyword\">怀旧</em> A&amp;B","user_cover":"//i0/c.jpg","uface":"//i0/f.jpg","cate_name":"<em class=\"keyword\">怀旧</em>游戏","tags":"FC,<em class=\"keyword\">怀旧</em>","online":9,"live_status":1},
                {"roomid":101,"uid":8,"live_status":0}]}}"""
        }
        val live = m.searchLive("怀旧", 1).single()
        assertEquals(LiveRoom(room, "打怀旧 A&B", "https://i0/c.jpg", "https://i0/f.jpg", "怀旧游戏", 9, listOf("FC", "怀旧")), live)
        assertEquals(emptyList(), m.searchLive("怀旧", 2))
        // 设备编号只取一次
        assertEquals(3, engine.requestHistory.size)
        assertTrue("buvid3=dev" in engine.requestHistory[1].headers[HttpHeaders.Cookie]!!)
        assertTrue(listOf("主", "100", "fc", "a&b", "怀旧游戏").all(live::matches))
        assertTrue(!live.matches("别的"))
    }

    @Test
    fun 最近打开的直播间() = runTest {
        val (m, _) = market { """{"code":0,"data":{"cursor":{},"list":[{"title":"t","author_name":"主播","author_mid":7,"history":{"oid":100,"business":"live"},"view_at":1700}]}}""" }
        assertEquals(Watched(room, 1700), m.lastWatched())
        val (none, _) = market { """{"code":0,"data":{"list":[]}}""" }
        assertNull(none.lastWatched())
    }

    @Test
    fun 扫码登录取原始Cookie() = runTest {
        var code = 86101
        val http = HttpClient(
            MockEngine {
                if (it.url.encodedPath.endsWith("generate")) respond("""{"code":0,"data":{"url":"u","qrcode_key":"k"}}""")
                else respond(
                    """{"code":0,"data":{"code":$code,"message":""}}""",
                    headers = headersOf(
                        HttpHeaders.SetCookie,
                        listOf("SESSDATA=a%2Cb%2A1; Path=/; HttpOnly", "bili_jct=c; Path=/", "DedeUserID=9; Path=/"),
                    ),
                )
            },
        )
        val login = QrLogin(http)
        val qr = login.create()
        assertEquals(QrState.Waiting, login.poll(qr))
        code = 86038
        assertEquals(QrState.Expired, login.poll(qr))
        code = 0
        val done = assertIs<QrState.Done>(login.poll(qr))
        assertEquals("a%2Cb%2A1", done.session.cookies["SESSDATA"])
        assertEquals(9, done.session.uid)

        // iOS 上几个 Cookie 会合成一行
        val merged = HttpClient(
            MockEngine {
                if (it.url.encodedPath.endsWith("generate")) respond("""{"code":0,"data":{"url":"u","qrcode_key":"k"}}""")
                else respond(
                    """{"code":0,"data":{"code":0}}""",
                    headers = headersOf(
                        HttpHeaders.SetCookie,
                        "SESSDATA=a%2Cb%2A1; Path=/; Expires=Wed, 23 Jun 2027 08:00:00 GMT; HttpOnly, bili_jct=c; Path=/,DedeUserID=9; Expires=Wed, 23 Jun 2027 08:00:00 GMT",
                    ),
                )
            },
        )
        val session = assertIs<QrState.Done>(QrLogin(merged).run { poll(create()) }).session
        assertEquals(mapOf("SESSDATA" to "a%2Cb%2A1", "bili_jct" to "c", "DedeUserID" to "9"), session.cookies)
    }
}
