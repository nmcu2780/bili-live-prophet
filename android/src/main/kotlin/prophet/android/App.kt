package prophet.android

import android.app.Application
import android.content.Context
import androidx.core.content.edit
import app.cash.sqldelight.driver.android.AndroidSqliteDriver
import io.ktor.client.HttpClient
import io.ktor.client.engine.okhttp.OkHttp
import io.ktor.client.plugins.HttpTimeout
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import prophet.db.ProphetDb
import prophet.ui.DbRepository
import prophet.ui.Graph

class App : Application() {
    lateinit var prefs: Prefs
        private set
    lateinit var graph: Graph
        private set

    override fun onCreate() {
        super.onCreate()
        prefs = Prefs(this)
        val http = HttpClient(OkHttp) {
            install(HttpTimeout) {
                connectTimeoutMillis = 10_000
                socketTimeoutMillis = 15_000
            }
        }
        val file = getDatabasePath("prophet.db")
        val db = ProphetDb(AndroidSqliteDriver(ProphetDb.Schema, this, file.name))
        val repo = DbRepository(db, { file.length() }, Dispatchers.IO.limitedParallelism(1))
        graph = Graph(http, repo, SessionStore(this), AndroidPlatform(this, prefs))
    }
}

val Context.graph get() = (applicationContext as App).graph
val Context.prefs get() = (applicationContext as App).prefs

/** 只和这台手机有关的开关 */
class Prefs(context: Context) {
    private val sp = context.getSharedPreferences("app", Context.MODE_PRIVATE)
    private val _ball = MutableStateFlow(sp.getBoolean("ball", false))
    val ball: StateFlow<Boolean> = _ball

    fun setBall(on: Boolean) {
        _ball.value = on
        sp.edit { putBoolean("ball", on) }
    }

    /** 悬浮球停靠位置：贴哪边、纵向占屏幕高度的比例 */
    var ballRight: Boolean
        get() = sp.getBoolean("ballRight", true)
        set(v) = sp.edit { putBoolean("ballRight", v) }
    var ballY: Float
        get() = sp.getFloat("ballY", 0.45f)
        set(v) = sp.edit { putFloat("ballY", v) }
}
