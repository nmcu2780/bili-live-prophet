package prophet.android

import android.app.Application
import android.content.Intent
import android.os.Looper
import android.view.KeyEvent
import android.view.View
import android.view.inspector.WindowInspector
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowSettings


/** 用真正的 App 对象启动服务和页面 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class OverlayServiceTest {
    private val app = ApplicationProvider.getApplicationContext<Application>()
    private val graph = app.graph

    /** 设置在后台线程读，读完才有动作 */
    private fun settle() {
        repeat(50) {
            shadowOf(Looper.getMainLooper()).idle()
            if (graph.ready.isCompleted) return shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(20)
        }
        error("设置没读出来")
    }

    private fun windows(): List<View> = WindowInspector.getGlobalWindowViews().toList()

    @Test
    fun 悬浮球开关和面板() {
        ShadowSettings.setCanDrawOverlays(true)
        app.prefs.setBall(true)
        val service = Robolectric.buildService(OverlayService::class.java).create().startCommand(0, 1)
        settle()
        val ball = windows().single()
        assertTrue(ball is BallView)

        ball.performClick()
        shadowOf(Looper.getMainLooper()).idle()
        val panel = windows().single { it !is BallView }
        assertTrue(panel.isAttachedToWindow)
        assertTrue(panel.height > 0)
        panel.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_BACK))
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(listOf(ball), windows())

        // 都关掉后服务自己退出
        app.prefs.setBall(false)
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue(windows().isEmpty())
        assertTrue(shadowOf(service.get()).isStoppedBySelf)
        service.destroy()
    }

    @Test
    fun 没有权限时不显示悬浮球() {
        ShadowSettings.setCanDrawOverlays(false)
        app.prefs.setBall(true)
        val service = Robolectric.buildService(OverlayService::class.java).create().startCommand(0, 1)
        settle()
        assertTrue(windows().isEmpty())
        assertTrue(shadowOf(service.get()).isStoppedBySelf)
        service.destroy()
    }

    @Test
    fun 三个页面都能打开() {
        runBlocking { graph.repo.clear() }
        for (page in prophet.ui.Page.entries) {
            ActivityScenario.launch<MainActivity>(Intent(app, MainActivity::class.java).putExtra(MainActivity.EXTRA_PAGE, page.name)).use {
                settle()
                it.onActivity { a -> assertFalse(a.isFinishing) }
            }
        }
    }
}
