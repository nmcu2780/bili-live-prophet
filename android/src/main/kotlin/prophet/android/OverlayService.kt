package prophet.android

import android.annotation.SuppressLint
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.content.res.Configuration
import android.graphics.PixelFormat
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.os.SystemClock
import android.view.ContextThemeWrapper
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.ViewConfiguration
import android.view.WindowManager
import android.view.WindowManager.LayoutParams
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.core.content.getSystemService
import kotlin.math.hypot
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import prophet.core.LiveState
import android.provider.Settings as SystemSettings

/**
 * 悬浮球和直播间追踪共用的前台服务。两样都不需要时自己退出。
 */
class OverlayService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val windows by lazy { getSystemService<WindowManager>()!! }
    private val power by lazy { getSystemService<PowerManager>()!! }
    private val wakeLock by lazy { power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "prophet:track") }

    private val alarms by lazy { getSystemService<AlarmManager>()!! }
    private val checkIntent by lazy {
        PendingIntent.getForegroundService(
            this, 1, Intent(this, OverlayService::class.java).setAction(ACTION_CHECK), PendingIntent.FLAG_IMMUTABLE,
        )
    }
    private var alarmSet = false

    private var ball: BallView? = null
    private lateinit var ballParams: LayoutParams
    private var panel: PanelWindow? = null
    private var screenOn = true
    private var knownOpen: Set<String>? = null

    private val screen = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            screenOn = intent.action == Intent.ACTION_SCREEN_ON
            if (!screenOn) closePanel()
            apply()
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        getSystemService<NotificationManager>()!!
            .createNotificationChannel(NotificationChannel(CHANNEL, "悬浮球与追踪", NotificationManager.IMPORTANCE_LOW))
        val type = if (Build.VERSION.SDK_INT >= 34) ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else 0
        try {
            ServiceCompat.startForeground(this, 1, notification("正在启动"), type)
        } catch (_: IllegalStateException) {
            // 被系统杀掉后在后台重启，Android 12 起可能不许转前台：等用户下次打开 App 再启动
            stopSelf()
        }
        ContextCompat.registerReceiver(
            this, screen,
            IntentFilter().apply {
                addAction(Intent.ACTION_SCREEN_ON)
                addAction(Intent.ACTION_SCREEN_OFF)
            },
            ContextCompat.RECEIVER_NOT_EXPORTED,
        )
        screenOn = power.isInteractive
        scope.launch {
            graph.ready.join()
            launch {
                combine(prefs.ball, graph.engine.settings.map { it.tracked }) { _, _ -> }.collect { apply() }
            }
            launch { graph.engine.state.map { s -> s.track.mapValues { it.value.live } }.distinctUntilChanged().collect { apply() } }
            launch { graph.engine.state.map { it.open }.distinctUntilChanged().collect { onOpenChanged(it.map { q -> q.id }.toSet()) } }
            launch {
                graph.engine.state.map(::statusText).distinctUntilChanged().collect {
                    getSystemService<NotificationManager>()!!.notify(1, notification(it))
                }
            }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            // 追踪也停下，下次打开 App 再继续
            prefs.setBall(false)
            stopSelf()
            return START_NOT_STICKY
        }
        if (intent?.action == ACTION_CHECK) {
            // 闹钟只保证唤醒一小会儿，查完之前自己持锁
            val lock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "prophet:check").apply { acquire(30_000) }
            scope.launch {
                graph.ready.join()
                graph.engine.checkLive()
            }.invokeOnCompletion { if (lock.isHeld) lock.release() }
            alarmSet = false
            apply()
        }
        return START_STICKY
    }

    override fun onDestroy() {
        scope.cancel()
        unregisterReceiver(screen)
        closePanel()
        hideBall()
        if (wakeLock.isHeld) wakeLock.release()
        alarms.cancel(checkIntent)
        graph.engine.watch(tracked = false, current = false)
        super.onDestroy()
    }

    /** 按当前开关决定显示什么、盯哪些直播间 */
    @SuppressLint("WakelockTimeout")
    private fun apply() {
        if (!graph.ready.isCompleted) return
        val showBall = prefs.ball.value && SystemSettings.canDrawOverlays(this)
        val track = graph.engine.settings.value.tracked.isNotEmpty()
        if (showBall) showBall() else {
            closePanel()
            hideBall()
        }
        graph.engine.watch(tracked = track, current = showBall && screenOn)
        // 熄屏后 CPU 会睡，定时器跟着停：没开播时让系统闹钟隔一阵叫醒查一次，开播了才一直醒着记录
        val state = graph.engine.state.value.track
        val live = track && graph.engine.settings.value.tracked.any { state[it.roomId]?.live == true }
        if (live && !wakeLock.isHeld) wakeLock.acquire()
        if (!live && wakeLock.isHeld) wakeLock.release()
        if (track && !screenOn) {
            if (!alarmSet) {
                alarms.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + CHECK_MS, checkIntent)
                alarmSet = true
            }
        } else if (alarmSet) {
            alarms.cancel(checkIntent)
            alarmSet = false
        }
        if (!showBall && !track) stopSelf()
    }

    // ---------- 通知 ----------

    private fun statusText(s: LiveState): String {
        val tracked = graph.engine.settings.value.tracked.mapNotNull { s.track[it.roomId] }
        return listOfNotNull(
            s.room?.anchorName?.ifEmpty { null },
            s.open.size.takeIf { it > 0 }?.let { "$it 题进行中" },
            tracked.size.takeIf { it > 0 }?.let { "追踪 $it 个直播间，${tracked.count { t -> t.live }} 个在播" },
        ).joinToString(" · ").ifEmpty { "运行中" }
    }

    private fun notification(text: String): Notification {
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val stop = PendingIntent.getService(
            this, 0, Intent(this, OverlayService::class.java).setAction(ACTION_STOP), PendingIntent.FLAG_IMMUTABLE,
        )
        return NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_notify)
            .setContentTitle(getString(R.string.app_name))
            .setContentText(text)
            .setContentIntent(open)
            .setOngoing(true)
            .addAction(0, "全部停止", stop)
            .build()
    }

    // ---------- 悬浮球 ----------

    private fun onOpenChanged(ids: Set<String>) {
        val view = ball
        view?.setOpen(graph.engine.state.value.open)
        val known = knownOpen
        // 第一次拿到的题不算新题
        if (known != null && (ids - known).isNotEmpty()) view?.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
        knownOpen = ids
    }

    /** 服务的 Context 不带应用主题，窗口要用它才会遵守「禁止系统反色」 */
    private fun themed() = ContextThemeWrapper(this, R.style.Theme_Prophet)

    private fun showBall() {
        if (ball != null) return
        val view = BallView(themed())
        view.setOpen(graph.engine.state.value.open)
        ballParams = LayoutParams(
            view.sizePx, view.sizePx, LayoutParams.TYPE_APPLICATION_OVERLAY,
            LayoutParams.FLAG_NOT_FOCUSABLE or LayoutParams.FLAG_LAYOUT_NO_LIMITS, PixelFormat.TRANSLUCENT,
        ).apply { gravity = Gravity.TOP or Gravity.START }
        dock()
        attachTouch(view)
        windows.addView(view, ballParams)
        ball = view
    }

    private fun hideBall() {
        ball?.let(windows::removeView)
        ball = null
        knownOpen = null
    }

    /** 按记住的位置贴边 */
    private fun dock() {
        val m = resources.displayMetrics
        val size = (56 * m.density).toInt()
        ballParams.x = if (prefs.ballRight) m.widthPixels - size else 0
        ballParams.y = (prefs.ballY * m.heightPixels).toInt().coerceIn(0, (m.heightPixels - size).coerceAtLeast(0))
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        closePanel()
        ball?.let {
            dock()
            windows.updateViewLayout(it, ballParams)
        }
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun attachTouch(view: BallView) {
        val slop = ViewConfiguration.get(this).scaledTouchSlop
        var downX = 0f
        var downY = 0f
        var startX = 0
        var startY = 0
        var dragging = false
        val longPress = Runnable {
            dragging = true
            view.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
            startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
        view.setOnClickListener { if (panel == null) openPanel() else closePanel() }
        view.setOnTouchListener { _, e ->
            when (e.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    downX = e.rawX
                    downY = e.rawY
                    startX = ballParams.x
                    startY = ballParams.y
                    dragging = false
                    view.postDelayed(longPress, ViewConfiguration.getLongPressTimeout().toLong())
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = e.rawX - downX
                    val dy = e.rawY - downY
                    if (!dragging && hypot(dx, dy) > slop) {
                        dragging = true
                        view.removeCallbacks(longPress)
                    }
                    if (dragging) {
                        ballParams.x = startX + dx.toInt()
                        ballParams.y = startY + dy.toInt()
                        windows.updateViewLayout(view, ballParams)
                    }
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    view.removeCallbacks(longPress)
                    if (dragging) {
                        val m = resources.displayMetrics
                        prefs.ballRight = ballParams.x + view.width / 2 > m.widthPixels / 2
                        prefs.ballY = (ballParams.y.toFloat() / m.heightPixels).coerceIn(0f, 1f)
                        dock()
                        windows.updateViewLayout(view, ballParams)
                    } else if (e.actionMasked == MotionEvent.ACTION_UP) {
                        view.performClick()
                    }
                }
            }
            true
        }
    }

    // ---------- 面板 ----------

    private fun openPanel() {
        panel = PanelWindow(themed(), windows, graph, onClose = ::closePanel).also { it.show() }
        graph.engine.refresh()
    }

    private fun closePanel() {
        panel?.dismiss()
        panel = null
    }

    companion object {
        private const val CHANNEL = "overlay"
        private const val ACTION_STOP = "stop"
        private const val ACTION_CHECK = "check"

        /** 熄屏时多久查一次开播；系统深度休眠时最短会拉长到约 9 分钟 */
        private const val CHECK_MS = 3 * 60_000L

        /** 开关变了之后调用；不需要运行时服务会自己退出 */
        fun start(context: Context) {
            val g = context.graph
            if (!context.prefs.ball.value && g.engine.settings.value.tracked.isEmpty()) return
            ContextCompat.startForegroundService(context, Intent(context, OverlayService::class.java))
        }
    }
}
