package prophet.android

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.widget.Toast
import kotlinx.coroutines.launch
import prophet.core.MarketException

/** 从别的 App 分享直播间过来：切换直播间，不打断正在看的画面 */
class ShareActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val text = intent.getStringExtra(Intent.EXTRA_TEXT).orEmpty()
        val app = applicationContext
        val graph = app.graph
        graph.scope.launch {
            graph.ready.join()
            val message = try {
                "已切到「${graph.engine.openRoom(text).anchorName}」的直播间"
            } catch (e: MarketException) {
                e.message
            }
            Toast.makeText(app, message, Toast.LENGTH_SHORT).show()
        }
        finish()
    }
}
