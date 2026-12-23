package prophet.android

import android.Manifest
import android.content.Intent
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.launch
import prophet.ui.MainScreen
import prophet.ui.Page
import prophet.ui.ProphetTheme

class MainActivity : ComponentActivity() {
    private var page by mutableStateOf(Page.Prophet)
    private val askNotifications = registerForActivityResult(RequestPermission()) {}

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        page = (savedInstanceState?.getString(EXTRA_PAGE) ?: intent.getStringExtra(EXTRA_PAGE))?.let(Page::valueOf) ?: Page.Prophet
        if (Build.VERSION.SDK_INT >= 33 && savedInstanceState == null) askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
        setContent {
            ProphetTheme(dynamic = graph.platform.colors(isSystemInDarkTheme())) { MainScreen(graph, page) { page = it } }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        intent.getStringExtra(EXTRA_PAGE)?.let { page = Page.valueOf(it) }
    }

    /** 刚从系统设置给了悬浮窗权限回来，或服务被系统杀掉过：补启动 */
    override fun onResume() {
        super.onResume()
        graph.scope.launch {
            graph.ready.join()
            OverlayService.start(this@MainActivity)
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putString(EXTRA_PAGE, page.name)
    }

    companion object {
        const val EXTRA_PAGE = "page"
    }
}
