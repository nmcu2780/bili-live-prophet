package prophet.android

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.graphics.PixelFormat
import android.os.Build
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.WindowManager
import android.view.WindowManager.LayoutParams
import android.widget.FrameLayout
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.UriHandler
import androidx.core.net.toUri
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.setViewTreeLifecycleOwner
import androidx.savedstate.SavedStateRegistryController
import androidx.savedstate.SavedStateRegistryOwner
import androidx.savedstate.setViewTreeSavedStateRegistryOwner
import prophet.ui.Graph
import prophet.ui.ProphetTheme

/** 点悬浮球弹出的面板：竖屏从底部升起，横屏靠右。每次打开新建，关掉就释放 */
class PanelWindow(
    private val context: Context,
    private val windows: WindowManager,
    private val graph: Graph,
    private val onClose: () -> Unit,
) : SavedStateRegistryOwner {
    private val lifecycleRegistry = LifecycleRegistry(this)
    private val savedState = SavedStateRegistryController.create(this)
    override val lifecycle: Lifecycle get() = lifecycleRegistry
    override val savedStateRegistry get() = savedState.savedStateRegistry

    private val root = @SuppressLint("ViewConstructor") object : FrameLayout(context) {
        private var back: OnBackInvokedCallback? = null

        override fun onAttachedToWindow() {
            super.onAttachedToWindow()
            if (Build.VERSION.SDK_INT >= 33) {
                back = OnBackInvokedCallback { onClose() }.also {
                    findOnBackInvokedDispatcher()?.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, it)
                }
            }
        }

        override fun onDetachedFromWindow() {
            if (Build.VERSION.SDK_INT >= 33) back?.let { findOnBackInvokedDispatcher()?.unregisterOnBackInvokedCallback(it) }
            super.onDetachedFromWindow()
        }

        override fun dispatchKeyEvent(event: KeyEvent): Boolean {
            if (event.keyCode == KeyEvent.KEYCODE_BACK) {
                if (event.action == KeyEvent.ACTION_UP) onClose()
                return true
            }
            return super.dispatchKeyEvent(event)
        }

        @SuppressLint("ClickableViewAccessibility")
        override fun onTouchEvent(event: MotionEvent): Boolean {
            if (event.actionMasked == MotionEvent.ACTION_OUTSIDE) onClose()
            return super.onTouchEvent(event)
        }
    }

    fun show() {
        savedState.performRestore(null)
        lifecycleRegistry.currentState = Lifecycle.State.RESUMED
        root.setViewTreeLifecycleOwner(this as LifecycleOwner)
        root.setViewTreeSavedStateRegistryOwner(this)
        root.addView(
            ComposeView(context).apply {
                setContent {
                    ProphetTheme(dynamic = graph.platform.colors(isSystemInDarkTheme())) {
                        // 这里不是 Activity，打开链接要用新任务，并且先收起面板
                        val links = object : UriHandler {
                            override fun openUri(uri: String) {
                                onClose()
                                context.startActivity(Intent(Intent.ACTION_VIEW, uri.toUri()).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                            }
                        }
                        CompositionLocalProvider(LocalUriHandler provides links) { OverlayPanel(graph, onClose, onOpenApp = { page ->
                            onClose()
                            context.startActivity(
                                Intent(context, MainActivity::class.java)
                                    .putExtra(MainActivity.EXTRA_PAGE, page.name)
                                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                            )
                        }) }
                    }
                }
            },
        )
        val m = context.resources.displayMetrics
        val landscape = m.widthPixels > m.heightPixels
        val params = LayoutParams(
            if (landscape) (400 * m.density).toInt().coerceAtMost(m.widthPixels) else LayoutParams.MATCH_PARENT,
            if (landscape) LayoutParams.MATCH_PARENT else (m.heightPixels * 0.62f).toInt(),
            LayoutParams.TYPE_APPLICATION_OVERLAY,
            // 面板外面的触摸照常交给下面的 App，同时通知我们收起
            LayoutParams.FLAG_NOT_TOUCH_MODAL or LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH or LayoutParams.FLAG_HARDWARE_ACCELERATED,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = if (landscape) Gravity.END else Gravity.BOTTOM
            windowAnimations = android.R.style.Animation_InputMethod
            @Suppress("DEPRECATION")
            softInputMode = LayoutParams.SOFT_INPUT_ADJUST_RESIZE
        }
        windows.addView(root, params)
    }

    fun dismiss() {
        lifecycleRegistry.currentState = Lifecycle.State.DESTROYED
        windows.removeView(root)
    }
}
