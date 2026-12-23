package prophet.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.datetime.TimeZoneContext

// 用例取自扩展的 vitest，保证两边口径一致
class DomainTest {
    private fun bet(t: Long, change: Int, ticket: Int = 10) = BetEvent(t, change, ticket)
    private fun snap(t: Long, v: Int) = BalancePoint(t, v)
    private fun q(id: String, mine: Int = 0, status: Status = Status.Open, ticket: Int = 10) =
        Question(id, mine = mine, status = status, ticket = ticket)

    @Test
    fun 没有快照时从当前余额倒推() {
        val pts = balanceSeries(emptyList(), listOf(bet(100, 5), bet(200, -10)), snap(300, 1000))
        assertEquals(listOf(1005, 1010, 1000), pts.map { it.v })
        assertEquals(true, pts.all { it.estimated })
    }

    @Test
    fun 有快照时按快照校准() {
        val pts = balanceSeries(listOf(snap(150, 1000), snap(400, 1100)), listOf(bet(100, 5), bet(200, 20), bet(300, -10)), null)
        assertEquals(listOf(995, 1000, 1000, 1020, 1010, 1100), pts.map { it.v })
        assertEquals(listOf(true, true, false, false, false, false), pts.map { it.estimated })
    }

    @Test
    fun 旧快照加回在押门票() {
        val snaps = listOf(snap(100, 1000), snap(110, 990), snap(120, 940), snap(300, 954))
        val bets = listOf(bet(200, 4, 10), bet(210, -50, 50))
        assertEquals(listOf(1000, 1000, 1000, 954), settleSnapshots(snaps, bets).map { it.v })
        assertEquals(listOf(1000, 1000, 1000, 1000, 1004, 954, 954), balanceSeries(snaps, bets, null).map { it.v })
        // 凑不成门票的差额是签到之类，不算在押
        assertEquals(listOf(1000, 1013), settleSnapshots(listOf(snap(100, 1000), snap(300, 1013)), listOf(bet(200, 5))).map { it.v })
    }

    @Test
    fun 在押只算进行中和等待结算的() {
        val list = listOf(
            q("1", 1, Status.Open, 10), q("2", 2, Status.Closed, 50), q("3", 0, Status.Open, 30),
            q("4", 1, Status.Settled, 100), q("5", 1, Status.Cancelled, 20),
        )
        assertEquals(60, pendingStake(list))
    }

    @Test
    fun 截取时把之前的余额折成起点() {
        val p = balanceSeries(emptyList(), listOf(bet(100, 5), bet(200, 5), bet(300, 5)), snap(400, 100))
        assertEquals(listOf(250L to 95, 300L to 100), clipSeries(p, 250).map { it.t to it.v })
        assertEquals(listOf(500L to 100), clipSeries(p, 500).map { it.t to it.v })
    }

    @Test
    fun 称号() {
        fun title(played: Int, won: Int, lost: Int) = playerTitle(Summary(played = played, won = won, lost = lost)).title
        assertEquals("新手", title(19, 100, 0))
        assertEquals(
            listOf("赌神", "赌神", "赌怪", "高手", "赔率厨", "混子", "赌徒", "韭菜", "韭菜"),
            listOf(title(20, 9, 0), title(20, 30, 10), title(20, 29, 10), title(20, 15, 10), title(20, 10, 10), title(20, 8, 10), title(20, 5, 10), title(20, 4, 10), title(20, 0, 0)),
        )
        val s = Summary(played = 4, gain = -3, won = 7, lost = 10)
        assertEquals(listOf("0.70", "-0.75"), listOf(fmt2(s.profitFactor!!), fmt2(s.average!!)))
        assertNull(Summary().profitFactor)
        assertNull(Summary().average)
    }

    @Test
    fun 合并同一道题() {
        val room = Question("1", 7, 100, "主播", "能过吗", listOf("能", "不能"), listOf(30, 70), 10, Status.Closed, mine = 2, openAt = 100, closeAt = 160)
        val history = Question("1", anchorName = "主播", counts = listOf(0, 0), ticket = 10, status = Status.Settled, correct = 2, mine = 2, settledAt = 300, gain = 4)
        val merged = mergeQuestion(room, history)
        assertEquals(room.copy(status = Status.Settled, correct = 2, settledAt = 300, gain = 4), merged)
        // 迟到的旧数据不会把已结算的题打回去
        assertEquals(merged, mergeQuestion(merged, room))
    }

    @Test
    fun 输赢() {
        val base = q("1", mine = 2, status = Status.Settled)
        assertEquals(true, base.copy(gain = 3, correct = 2).won)
        assertEquals(false, base.copy(gain = -3).won)
        assertNull(base.copy(gain = 0, correct = 2).won)
        assertEquals(false, base.copy(correct = 1).won)
        assertNull(base.copy(mine = 0, correct = 1).won)
    }

    @Test
    fun 格式化() {
        assertEquals("340", fmtStake(340, 10, CoinMode.People))
        assertEquals("3400", fmtStake(340, 10, CoinMode.Coins))
        assertEquals("1.4w|1400", fmtStake(1400, 10, CoinMode.Both))
        assertEquals("340", fmtStake(340, 0, CoinMode.Coins))
        assertEquals(listOf("", "02:05", "1:00:01"), listOf(fmtClock(0), fmtClock(125), fmtClock(3601)))
        assertEquals(listOf("-0.5", "0.0", "12.3"), listOf(fmt1(-0.5), fmt1(-0.01), fmt1(12.34)))
        assertEquals(listOf("999", "1,000", "-1,234,567"), listOf(fmtInt(999), fmtInt(1000), fmtInt(-1234567)))
        val cn = TimeZoneContext.System.get("+08:00")
        val now = 1795838400L // 2026-11-28 12:00 东八区
        assertEquals("2026-11-28 12:00:00", fmtTime(now, cn))
        assertEquals(
            listOf("今天", "昨天", "11月25日 周三", "2025年12月31日 周三"),
            listOf(now - 43000, now - 43201, now - 3 * 86400, now - 332 * 86400).map { dayLabel(it, now, cn) },
        )
    }

    // ---------- PvZ ----------

    private fun tag(id: String, session: Long, attempt: Int, t: Long) = PvzTag(id, 7, session, session, attempt, t)

    @Test
    fun 解析关卡页() {
        val table = """[["ShallowReactive",1],{"data":2},["ShallowReactive",3],{"level":4},
            {"id":5,"name":6,"author":7,"map":9,"finishMethod":10,"tags":11,"stats":14},
            22779,"束手束脚",{"id":5,"username":8},"Lexspire","MagicGardenNight","Wave",[12,13],"自选卡","运气关",
            {"plays":15,"likes":16,"dislikes":17,"completions":18,"failures":19,"abandons":20},2341,12,73,70,1054,541]"""
        val html = """<html><script type="application/json" data-nuxt-data="nuxt-app" id="__NUXT_DATA__">$table</script></html>"""
        assertEquals(
            PvzLevel(22779, "束手束脚", "Lexspire", listOf("自选卡", "运气关"), "MagicGardenNight", "Wave", 2341, 12, 73, 70, 1054, 541, 100),
            parsePvzLevelPage(html, 22779, 100),
        )
        assertNull(parsePvzLevelPage(html, 1, 0))
        assertNull(parsePvzLevelPage("<html></html>", 1, 0))
        assertEquals(PvzRates(25.0, 50.0, 25.0), pvzRates(1, 2, 1))
        assertNull(pvzRates(0, 0, 0))
    }

    @Test
    fun 尝试次数按轮编号() {
        val list = listOf(tag("a", 1, 1, 100), tag("b", 1, 1, 104), tag("c", 1, 1, 160), tag("d", 1, 1, 163), tag("e", 1, 1, 220))
        assertEquals(listOf(1, 1, 2, 2, 3), numberAttempts(list).map { it.attempt })
    }

    @Test
    fun 关卡结局() {
        val tags = listOf(tag("a", 100, 1, 100), tag("b", 100, 2, 400), tag("c", 1000, 1, 1000), tag("d", 2000, 1, 2000))
        val results = mapOf("a" to 2, "b" to 1, "c" to 2, "d" to 1)
        fun outcomes(now: Long) = pvzSessions(tags, results, now).map { it.outcome }
        assertEquals(listOf(PvzOutcome.Playing, PvzOutcome.Quit, PvzOutcome.Clear), outcomes(2060))
        assertEquals(PvzOutcome.Clear, outcomes(2000 + 31 * 60).first())
    }

    @Test
    fun 隔太久的题不属于这一关() {
        val list = listOf(100L, 160, 160 + 31 * 60, 160 + 32 * 60).mapIndexed { i, t -> tag("$i", 50, 1, t) }
        assertEquals(listOf("2", "3"), staleTags(list, 50).map { it.prophetId })
    }

    @Test
    fun 扩展的导出文件能读进来再写回去() {
        val text = """{"exportedAt":"x","settings":{},
            "history":[{"uid":9,"id":"1","question":"q","answerA":"能","answerB":"不能","status":3,"correctAnswer":2,"publishTime":300,
              "myAnswer":2,"coinChange":4,"anchorName":"主播","counts":null,"ticket":10}],
            "roomProphets":[{"id":"2","anchorUid":7,"roomId":100,"anchorName":"主播","question":"q","answerA":"能","answerB":"不能","ticket":10,
              "status":3,"correctAnswer":1,"myAnswer":0,"pushTime":100,"publishTime":200,"countDown":150,"samples":[[110,1,2],[120,3,4]]}],
            "balances":[{"uid":9,"t":5,"v":1000}],
            "pvz":{"cur:7":{"level":3,"since":90,"mode":"run"},"level:3":{"id":3,"name":"n","fetchedAt":1},
              "snap:3":[{"t":1,"plays":1,"completions":2,"failures":3,"abandons":4}],
              "tag:7:2":{"prophetId":"2","anchorUid":7,"level":3,"session":90,"attempt":1,"t":100,"info":null}}}"""
        val a = parseArchive(text)
        assertEquals(4, a.history.getValue(9).single().gain)
        assertEquals(listOf(3, 4), a.rooms.single().first.counts)
        assertEquals(PvzCurrent(3, 90), a.pvzCurrent.getValue(7))
        // 导回扩展后仍然是定时记录
        assertTrue("\"mode\":\"run\"" in a.encode("y"))
        assertEquals(a, parseArchive(a.encode("y")))
    }
}
