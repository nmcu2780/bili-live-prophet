package prophet.core

import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.test.runTest

class PluginTest {
    private val room = Room(100, 7, "主播")
    private val text = """{"name":"战绩","input":"昵称","url":"https://a.example.com/u?q={input}&r={room}&a={anchor}",
        "fields":[{"label":"胜率","json":"data.list.0.rate","suffix":"%"},{"label":"段位","json":"data.none"}]}"""

    @Test
    fun 取数据() = runTest {
        val engine = MockEngine { respond("""{"data":{"list":[{"rate":51.5}],"none":null}}""") }
        val source = PluginSource(HttpClient(engine))
        val p = source.read(text)
        assertEquals("a.example.com", p.host)
        assertEquals(listOf("胜率" to "51.5%", "段位" to null), source.load(p, room, " 张&三 "))
        val req = engine.requestHistory.single()
        assertEquals(listOf("张&三", "100", "7"), listOf("q", "r", "a").map { req.url.parameters[it] })
        assertNull(req.headers[HttpHeaders.Cookie])

        val html = p.copy(fields = listOf(PluginField("标题", regex = "<b>(.*?)</b>"), PluginField("没有", regex = "<i>(.*?)</i>")))
        assertEquals(listOf("标题" to "你好", "没有" to null), html.extract("<p><b> 你好 </b>"))
        assertFailsWith<MarketException> { p.extract("<html>") }
    }

    @Test
    fun 从网址安装() = runTest {
        val ok = PluginSource(HttpClient(MockEngine { respond(text) }))
        assertEquals("战绩", ok.read(" https://x.example.com/p.json ").name)
        val missing = PluginSource(HttpClient(MockEngine { respond("", HttpStatusCode.NotFound) }))
        assertTrue("404" in assertFailsWith<MarketException> { missing.read("https://x.example.com/p.json") }.message!!)
    }

    @Test
    fun 写错的插件不收() {
        fun bad(change: (String) -> String) = assertFailsWith<IllegalArgumentException> { parsePlugin(change(text)) }.message!!
        assertTrue("不是插件" in bad { "随便写的" })
        assertTrue("https" in bad { it.replace("https://", "http://") })
        // 域名不能由用户填的内容决定，也不能藏在 @ 后面
        assertTrue("域名" in bad { it.replace("a.example.com", "{input}") })
        assertTrue("域名" in bad { it.replace("a.example.com", "a.example.com@evil.com") })
        assertTrue("refresh" in bad { it.replace("\"input\"", "\"refresh\":1,\"input\"") })
        assertTrue("其中一个" in bad { it.replace("\"json\":\"data.none\"", "\"json\":\"\"") })
        assertTrue("正则" in bad { it.replace("\"json\":\"data.none\"", "\"regex\":\"(\"") })
    }

    @Test
    fun 更新和删除插件() {
        val p = parsePlugin(text)
        val on = Settings().addPlugin(p).setPlugin("战绩", 7, "张三")
        val updated = on.addPlugin(p.copy(refresh = 30))
        assertEquals(listOf(30), updated.plugins.map { it.refresh })
        assertEquals("张三", updated.pluginInputs["战绩"]!![7])
        assertEquals(emptyMap(), on.setPlugin("战绩", 7, null).pluginInputs["战绩"])
        assertEquals(Settings(), on.removePlugin("战绩"))
    }
}
