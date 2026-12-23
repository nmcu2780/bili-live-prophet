package prophet.ios

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.window.ComposeUIViewController
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import app.cash.sqldelight.driver.native.NativeSqliteDriver
import coil3.ImageLoader
import coil3.SingletonImageLoader
import coil3.network.ktor3.KtorNetworkFetcherFactory
import io.ktor.client.HttpClient
import io.ktor.client.engine.darwin.Darwin
import io.ktor.client.plugins.HttpTimeout
import kotlinx.cinterop.ExperimentalForeignApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.IO
import kotlinx.coroutines.awaitCancellation
import platform.Foundation.NSApplicationSupportDirectory
import platform.Foundation.NSFileManager
import platform.Foundation.NSFileSize
import platform.Foundation.NSHTTPCookieAcceptPolicy
import platform.Foundation.NSNumber
import platform.Foundation.NSSearchPathForDirectoriesInDomains
import platform.Foundation.NSUserDefaults
import platform.Foundation.NSUserDomainMask
import platform.UIKit.UIViewController
import prophet.db.ProphetDb
import prophet.ui.DbRepository
import prophet.ui.Graph
import prophet.ui.LoginPane
import prophet.ui.MainFrame
import prophet.ui.MainScreen
import prophet.ui.OfficialPane
import prophet.ui.Page
import prophet.ui.ProphetTheme

private const val DB = "prophet.db"

@OptIn(ExperimentalForeignApi::class)
private fun dbSize(): Long {
    val dir = NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory, NSUserDomainMask, true).firstOrNull() ?: return 0
    val attributes = NSFileManager.defaultManager.attributesOfItemAtPath("$dir/databases/$DB", null)
    return (attributes?.get(NSFileSize) as? NSNumber)?.longLongValue ?: 0
}

@OptIn(coil3.annotation.ExperimentalCoilApi::class)
private val graph by lazy {
    val http = HttpClient(Darwin) {
        install(HttpTimeout) {
            connectTimeoutMillis = 10_000
            socketTimeoutMillis = 15_000
        }
        engine {
            configureSession {
                // 登录 Cookie 自己带，不让系统存一份再覆盖回来
                HTTPCookieStorage = null
                HTTPShouldSetCookies = false
                HTTPCookieAcceptPolicy = NSHTTPCookieAcceptPolicy.NSHTTPCookieAcceptPolicyNever
            }
        }
    }
    SingletonImageLoader.setSafe { context ->
        ImageLoader.Builder(context).components { add(KtorNetworkFetcherFactory(http)) }.build()
    }
    val repo = DbRepository(ProphetDb(NativeSqliteDriver(ProphetDb.Schema, DB)), ::dbSize, Dispatchers.IO.limitedParallelism(1))
    Graph(http, repo, KeychainSession(), IosPlatform())
}

/** Swift 里调用的入口 */
@Suppress("FunctionName", "unused")
fun MainViewController(): UIViewController = ComposeUIViewController {
    // 启动参数 -page Board 直接打开某一页，云端截图用
    val first = remember { NSUserDefaults.standardUserDefaults.stringForKey("page") }
    var page by remember { mutableStateOf(Page.entries.find { it.name == first } ?: Page.Prophet) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(Unit) {
        graph.ready.join()
        // iOS 切到后台很快就会挂起，只在打开时记录和跟随直播间
        lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            graph.engine.watch(tracked = true, current = true)
            try {
                awaitCancellation()
            } finally {
                graph.engine.watch(tracked = false, current = false)
            }
        }
    }
    ProphetTheme(dynamic = graph.platform.colors(isSystemInDarkTheme())) {
        when (first) {
            "Login" -> MainFrame(page, showBar = false, {}) { LoginPane(graph) {} }
            "Official" -> MainFrame(Page.Market, showBar = true, {}) { OfficialPane(graph) {} }
            else -> MainScreen(graph, page) { page = it }
        }
    }
}
