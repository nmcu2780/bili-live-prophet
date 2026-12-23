package prophet.ui

import androidx.compose.material3.ColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.ImageBitmap
import io.ktor.client.HttpClient
import kotlin.time.Clock
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import prophet.core.Engine
import prophet.core.LiveMarket
import prophet.core.Market
import prophet.core.PluginSource
import prophet.core.PvzScene
import prophet.core.Repository
import prophet.core.bilibili.BiliPlaza
import prophet.core.bilibili.BiliSession
import prophet.core.bilibili.BilibiliMarket
import prophet.core.bilibili.PlazaArchive
import prophet.core.bilibili.QrLogin

fun nowSec() = Clock.System.now().epochSeconds

/** 登录信息的保存，由各系统的安全存储实现 */
interface SessionStorage {
    var session: BiliSession?
}

/** 各系统不一样的部分。这个目录里的其他代码安卓和 iOS 共用，不能直接用系统接口 */
interface Platform {
    /** 跟随系统壁纸的配色；系统不支持时为 null，用默认配色 */
    @Composable
    fun colors(dark: Boolean): ColorScheme?

    /** 不能在别的 App 上面显示内容的系统为 null */
    val overlay: Overlay?

    /** 能从 B 站 App 的「分享」里直接切换直播间 */
    val shareTarget: Boolean

    /** 切到后台后还能继续记录追踪的直播间 */
    val tracksInBackground: Boolean

    /** 追踪列表变了 */
    fun trackingChanged()

    /** 打开 B 站 App 的链接；没装就打开 fallback */
    fun open(link: String, fallback: String?)

    fun qr(text: String): ImageBitmap

    /** 存进相册，返回给用户看的结果；系统不支持时为 null */
    val saveQr: (suspend (String) -> String)?

    /** 选文件的界面要跟着页面走，所以在页面里创建 */
    @Composable
    fun files(): Files
}

interface Overlay {
    /** 开着，并且有权限 */
    @Composable
    fun on(): Boolean
    fun set(on: Boolean)
}

interface Files {
    /** 选一个文件读出来；取消了不回调，读不了时 text 为 null */
    fun open(onResult: (text: String?) -> Unit)

    /** 选个地方存下；取消了不回调 */
    fun save(name: String, text: String, onResult: (ok: Boolean) -> Unit)
}

/** 全部长生命周期的对象，整个进程一份 */
class Graph(http: HttpClient, val repo: Repository, private val sessions: SessionStorage, val platform: Platform) {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    val market: Market = BilibiliMarket(http) { sessions.session }
    val engine = Engine(market, repo, PvzScene(http, repo, ::nowSec), scope, ::nowSec)
    val qrLogin = QrLogin(http)
    val liveMarket = LiveMarket(market, repo)
    val plaza = BiliPlaza(http) { sessions.session }
    val plazaArchive = PlazaArchive(plaza, repo, ::nowSec)
    val plugins = PluginSource(http)

    /** 设置读完之前不要启动任何东西 */
    val ready: Job = scope.launch { engine.start() }

    fun setSession(session: BiliSession?) {
        sessions.session = session
        engine.accountChanged()
    }
}
