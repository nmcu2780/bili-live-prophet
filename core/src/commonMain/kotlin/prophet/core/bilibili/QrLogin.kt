package prophet.core.bilibili

import io.ktor.client.HttpClient
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.parameter
import io.ktor.http.HttpHeaders
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import prophet.core.MarketException

class QrCode(val url: String, internal val key: String)

sealed interface QrState {
    data object Waiting : QrState
    data object Scanned : QrState
    data object Expired : QrState
    data class Done(val session: BiliSession) : QrState
}

/** B 站网页端扫码登录 */
class QrLogin(private val http: HttpClient) {
    suspend fun create(): QrCode {
        val data = http.get("$BASE/generate") { header(HttpHeaders.UserAgent, USER_AGENT) }.data().jsonObject
        return QrCode(data["url"]!!.jsonPrimitive.content, data["qrcode_key"]!!.jsonPrimitive.content)
    }

    suspend fun poll(code: QrCode): QrState {
        val res = http.get("$BASE/poll") {
            header(HttpHeaders.UserAgent, USER_AGENT)
            parameter("qrcode_key", code.key)
        }
        val data = res.data().jsonObject
        return when (val c = data["code"]?.jsonPrimitive?.intOrNull) {
            0 -> {
                // 直接取原文：值里有百分号编码，解码后再发回去会失效
                val cookies = res.headers.getAll(HttpHeaders.SetCookie).orEmpty().flatMap { it.split(MERGED) }.associate {
                    val pair = it.substringBefore(';')
                    pair.substringBefore('=').trim() to pair.substringAfter('=', "")
                }
                val session = BiliSession(cookies)
                if (!session.valid) throw MarketException("登录成功，但没拿到完整的登录信息")
                QrState.Done(session)
            }
            86101 -> QrState.Waiting
            86090 -> QrState.Scanned
            86038 -> QrState.Expired
            else -> throw MarketException(data["message"]?.jsonPrimitive?.contentOrNull ?: "登录失败 (code $c)", c)
        }
    }

    private companion object {
        /** iOS 会把多个 Set-Cookie 用逗号拼成一个；Expires 里也有逗号，所以只在「名字=」前面断开 */
        val MERGED = Regex(""",\s*(?=[A-Za-z0-9_]+=)""")
        const val BASE = "https://passport.bilibili.com/x/passport-login/web/qrcode"
    }
}
