package prophet.android

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import app.cash.sqldelight.driver.android.AndroidSqliteDriver
import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.client.request.forms.FormDataContent
import kotlin.time.Instant
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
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
        assertEquals(0, r.predictCount(9, QuestionFilter()))
    }

    @Test
    fun 收集官方市场并按结果筛选() = runTest {
        var requests = 0
        val http = HttpClient(
            MockEngine {
                requests++
                if (it.url.encodedPath.endsWith("mine/records")) respond(
                    """{"code":0,"data":{"page":{"total":3},"list":[
                      {"predict_id":1,"title":"一","show_status":3,"answer_time":${now - 100},"total_profit":12.5,"options":[{"opt_desc":"甲","profit":12.5}]},
                      {"predict_id":2,"title":"二","show_status":1,"close_time":${now + 100},"total_profit":0,"options":[{"opt_desc":"乙","profit":0}]},
                      {"predict_id":9,"title":"下架了的","show_status":3,"answer_time":${now - 900},"total_profit":-5,"options":[{"opt_desc":"乙","profit":-5}]}]}}""",
                ) else {
                    val page = (it.body as FormDataContent).formData["page"]!!.toInt()
                    fun item(id: Int, state: Int, note: String) =
                        """{"predict":{"id":$id,"title":"题$id","state":$state,"display_text":"$note","options":[{"opt_idx":1,"opt_desc":"甲","percent":"80","is_answer":${state == 3}},{"opt_idx":2,"opt_desc":"乙","percent":"20"}]}}"""
                    respond(
                        if (page == 1) """{"code":0,"data":{"has_more":true,"list":[${item(1, 3, "12月23日 19:58开奖")},{"group":{"id":4,"title":"专题"}}]}}"""
                        else """{"code":0,"data":{"has_more":false,"list":[${item(2, 1, "12月23日 20:01封盘")},${item(3, 1, "12月30日 00:00封盘")}]}}""",
                    )
                }
            },
        )
        val r = repo()
        val archive = PlazaArchive(BiliPlaza(http) { BiliSession(emptyMap()) }, r) { now }
        archive.sync(9)
        assertEquals("", archive.message.value)
        suspend fun ids(o: Outcome, account: Long = 9) = r.predicts(account, of(o), 10).map { it.id }
        assertEquals(listOf(3L, 2, 1, 9), ids(Outcome.All))
        assertEquals(listOf(1L), ids(Outcome.Win))
        assertEquals(listOf(9L), ids(Outcome.Loss))
        assertEquals(listOf(3L), ids(Outcome.Skipped))
        assertEquals("别的账号都没参与", 4, r.predictCount(8, of(Outcome.Skipped)))
        val one = r.predicts(9, of(Outcome.Win), 1).single()
        // 我的记录里只有投过的选项，不能盖掉完整的
        assertEquals(listOf("甲", "乙"), one.options.map { it.name })
        assertEquals(listOf(PredictBet("甲", 12.5)), one.bets)
        assertEquals(1, r.predictCount(9, QuestionFilter(from = now + 86400)))

        // 刚取过就不再取；手动刷新才取
        val before = requests
        archive.sync(9)
        assertEquals(before, requests)
        archive.sync(9, force = true)
        assertTrue(requests > before)
        assertEquals(listOf(3L, 2, 1, 9), ids(Outcome.All))
        r.clear()
        assertEquals(0, r.predictCount(9, QuestionFilter()))
        assertEquals(0L, r.predictsSyncedAt())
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
    }
}
