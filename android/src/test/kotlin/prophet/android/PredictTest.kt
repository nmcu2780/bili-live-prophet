package prophet.android

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import app.cash.sqldelight.driver.android.AndroidSqliteDriver
import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import kotlin.time.Instant
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import prophet.core.Outcome
import prophet.core.PredictBet
import prophet.core.Question
import prophet.core.QuestionFilter
import prophet.core.Settings
import prophet.core.Status
import prophet.core.Summary
import prophet.core.Phase
import prophet.core.Predict
import prophet.core.PredictOption
import prophet.core.Winner
import prophet.core.bilibili.BiliPlaza
import prophet.core.bilibili.BiliSession
import prophet.core.bilibili.PlazaArchive
import prophet.db.ProphetDb
import prophet.ui.DbRepository

@RunWith(RobolectricTestRunner::class)
@Config(application = Application::class)
class PredictTest {
    private val context = ApplicationProvider.getApplicationContext<Application>()
    private fun repo(name: String? = null) = DbRepository(ProphetDb(AndroidSqliteDriver(ProphetDb.Schema, context, name)), { 0 }, Dispatchers.Unconfined)
    private val now = Instant.parse("2026-12-23T12:00:00Z").epochSeconds
    private fun of(o: Outcome) = QuestionFilter(outcome = o)

    @Test
    fun 旧版的库升级后数据还在() = runTest {
        // 2.0.0 的库：没有官方市场的表，版本号是 1
        context.openOrCreateDatabase("old.db", 0, null).use { db ->
            for (t in listOf("question", "bet", "sample", "balance", "pvz_snap", "pvz_tag", "kv")) {
                val sql = java.io.File("../ui/sqldelight/prophet/db/Prophet.sq").readText()
                db.execSQL(Regex("CREATE TABLE $t \\([\\s\\S]*?;").find(sql)!!.value)
            }
            db.execSQL("INSERT INTO kv VALUES ('settings', '{\"skipConfirm\":true,\"showHistory\":true}')")
            db.version = 1
        }
        val r = repo("old.db")
        assertEquals(Settings(skipConfirm = true), r.loadSettings())
        assertEquals(0, r.predicts(9, QuestionFilter()).size)
    }

    @Test
    fun 收集我参与的官方市场题并筛选() = runTest {
        var status = 1
        val details = mutableListOf<String>()
        val http = HttpClient(
            MockEngine {
                if (it.url.encodedPath.endsWith("mine/records")) respond(
                    """{"code":0,"data":{"page":{"total":3},"list":[
                      {"predict_id":1,"title":"一","show_status":3,"answer_time":${now - 100},"total_profit":12.5,"options":[{"opt_desc":"甲","profit":12.5}]},
                      {"predict_id":2,"title":"二","show_status":$status,"close_time":${now + 100},"answer_time":${now + 200},"total_profit":-3,"options":[{"opt_desc":"乙","profit":-3}]},
                      {"predict_id":9,"title":"下架了的","show_status":3,"answer_time":${now - 900},"total_profit":-5,"options":[{"opt_desc":"乙","profit":-5}]}]}}""",
                ) else {
                    val id = it.url.parameters["predict_id"]!!
                    details += id
                    respond(
                        if (id == "9") """{"code":-404,"message":"不存在"}"""
                        else """{"code":0,"data":{"state":3,"options":[{"opt_idx":1,"opt_desc":"甲","percent":"80","is_answer":true},{"opt_idx":2,"opt_desc":"乙","percent":"20"}]}}""",
                    )
                }
            },
        )
        val r = repo()
        val archive = PlazaArchive(BiliPlaza(http) { BiliSession(emptyMap()) }, r) { now }
        archive.sync(9)
        assertEquals("", archive.message.value)
        suspend fun ids(o: Outcome, account: Long = 9) = r.predicts(account, of(o)).map { it.id }
        assertEquals(listOf(2L, 1, 9), ids(Outcome.All))
        assertEquals(listOf(1L), ids(Outcome.Win))
        // 没开奖的那道不算亏
        assertEquals(listOf(9L), ids(Outcome.Loss))
        assertEquals(emptyList<Long>(), ids(Outcome.Skipped))
        assertEquals("别的账号看不到", emptyList<Long>(), ids(Outcome.All, 8))
        val one = r.predicts(9, of(Outcome.Win)).single()
        // 没投的选项也有
        assertEquals(listOf("甲" to 25, "乙" to 400), one.options.map { it.name to it.gainPer100 })
        assertEquals(listOf(PredictBet("甲", 12.5)), one.bets)
        assertEquals(listOf("乙" to null), r.predicts(9, of(Outcome.Loss)).single().options.map { it.name to it.percent })

        // 刚取过就不再取；开过奖、取全了的不再取详情
        details.clear()
        archive.sync(9)
        assertEquals(emptyList<String>(), details)
        status = 3
        archive.sync(9, force = true)
        assertEquals(listOf("2", "9"), details)
        assertEquals(listOf(2L, 9), ids(Outcome.Loss))
        details.clear()
        archive.sync(9, force = true)
        assertEquals(listOf("9"), details)
        r.clear()
        assertEquals(emptyList<Long>(), ids(Outcome.All))
    }

    @Test
    fun 直播间的题按结果筛选() = runTest {
        val r = repo()
        fun q(id: String, mine: Int, gain: Int?, correct: Int = 1, status: Status = Status.Settled) =
            Question(id, 7, 100, "主播", "题", listOf("能", "不能"), listOf(3, 7), 10, status, correct, mine, openAt = 100 + id.toLong(), gain = gain)
        r.upsert(9, listOf(q("1", 1, 5), q("2", 2, -10), q("3", 0, null), q("4", 1, null, 0, Status.Open), q("5", 1, null), q("6", 2, null)), 200)
        suspend fun ids(o: Outcome) = r.questions(9, of(o), 10).map { it.id }
        assertEquals(listOf("5", "1"), ids(Outcome.Win))
        assertEquals(listOf("6", "2"), ids(Outcome.Loss))
        assertEquals(listOf("3"), ids(Outcome.Skipped))
        assertEquals(6, r.summary(9, of(Outcome.All)).total)
        assertEquals(-10, r.summary(9, of(Outcome.Loss)).gain)
        assertEquals(listOf("6", "5", "4", "2", "1"), ids(Outcome.Joined))
        // 参与且开奖的四道，每道 10；人数都是 3 : 7，左边（人少）赢了五道
        assertEquals(
            Summary(6, 5, 5, 4, 2, -5, won = 5, lost = 10, staked = 40, best = 5, worst = -10, sided = 5, hotWins = 0, people = 10),
            r.summary(9, of(Outcome.All)),
        )
    }

    @Test
    fun 更多筛选条件() = runTest {
        val r = repo()
        fun q(id: String, title: String, counts: List<Int>?, correct: Int, ticket: Int = 10, status: Status = Status.Settled) =
            Question(id, 7, 100, "主播", title, listOf("能", "不能"), counts, ticket, status, correct, openAt = 100 + id.toLong())
        r.upsert(
            9,
            listOf(
                q("1", "能通关吗", listOf(120, 7), 1), q("2", "ABC 能赢吗", listOf(3, 70), 1, 50), q("3", "能赢吗", listOf(5, 5), 2, 50),
                q("4", "进行中", listOf(1, 2), 0, status = Status.Open), q("5", "没人数", null, 2), q("6", "取消了", listOf(9, 1), 0, status = Status.Cancelled),
                q("7", "没公布", listOf(9, 1), 0),
            ),
            200,
        )
        suspend fun ids(f: QuestionFilter): String {
            val list = r.questions(9, f, 20).joinToString("") { it.id }
            assertEquals("题数要和列表一致", list.length, r.summary(9, f).total)
            return list
        }
        assertEquals("7654321", ids(QuestionFilter()))
        assertEquals("2", ids(QuestionFilter(keyword = " abc ")))
        assertEquals("", ids(QuestionFilter(keyword = "%")))
        assertEquals("32", ids(QuestionFilter(ticket = 50)))
        assertEquals("4", ids(QuestionFilter(phase = Phase.Running)))
        assertEquals("5321", ids(QuestionFilter(phase = Phase.Settled)))
        assertEquals("6", ids(QuestionFilter(phase = Phase.Cancelled)))
        assertEquals("21", ids(QuestionFilter(winner = Winner.Left)))
        assertEquals("53", ids(QuestionFilter(winner = Winner.Right)))
        // 一样多和没有人数的，分不出人多人少
        assertEquals("1", ids(QuestionFilter(winner = Winner.Hot)))
        assertEquals("2", ids(QuestionFilter(winner = Winner.Cold)))
        assertEquals("2", ids(QuestionFilter(keyword = "赢", winner = Winner.Left, ticket = 50)))
        assertEquals(listOf(10, 50), r.tickets())
        assertEquals(listOf(2, 1), r.summary(9, QuestionFilter()).run { listOf(sided, hotWins) })

        val p = Predict(1, "谁会赢 ABC", listOf(PredictOption("甲", 30, true), PredictOption("乙", 70)), Status.Settled, "", 100, profit = 5.0)
        fun ok(f: QuestionFilter) = f.matches(p)
        assertEquals(
            listOf(true, true, true, false, true, false, false, false),
            listOf(
                ok(QuestionFilter()), ok(QuestionFilter(keyword = "abc")), ok(QuestionFilter(winner = Winner.Cold)), ok(QuestionFilter(winner = Winner.Hot)),
                ok(QuestionFilter(outcome = Outcome.Win)), ok(QuestionFilter(ticket = 10)), ok(QuestionFilter(phase = Phase.Running)), ok(QuestionFilter(to = 100)),
            ),
        )
    }
}
