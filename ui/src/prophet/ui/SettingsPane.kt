package prophet.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlin.time.Clock
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import prophet.core.CoinMode
import prophet.core.LiveState
import prophet.core.Settings
import prophet.core.StorageStats
import prophet.core.encode
import prophet.core.fmtBytes
import prophet.core.localTime
import prophet.core.parseArchive

/** 设置页的内容和动作；和系统打交道的部分都在 [SettingsPane] */
class SettingsUi(
    val state: LiveState,
    val settings: Settings,
    /** 没有悬浮球的系统为 null */
    val ball: Boolean?,
    val stats: StorageStats?,
    val dataMessage: String,
)

interface SettingsActions {
    fun login()
    fun logout()
    fun setBall(on: Boolean)
    fun update(change: (Settings) -> Settings)

    fun setPvz(anchorId: Long, on: Boolean)
    fun export()
    fun import()
    fun clear()
}

@Composable
fun SettingsPane(graph: Graph, onLogin: () -> Unit) {
    val engine = graph.engine
    val state by engine.state.collectAsStateWithLifecycle()
    val settings by engine.settings.collectAsStateWithLifecycle()
    val version by graph.repo.version.collectAsStateWithLifecycle()
    val stats by produceState<StorageStats?>(null, version, state.account) { value = graph.repo.stats(state.account) }
    var dataMessage by remember { mutableStateOf("") }
    val files = graph.platform.files()
    val overlay = graph.platform.overlay
    val actions = remember(graph, files) {
        object : SettingsActions {
            private fun run(block: suspend () -> Unit) {
                graph.scope.launch { block() }
            }

            override fun login() = onLogin()
            override fun logout() = graph.setSession(null)
            override fun setBall(on: Boolean) = overlay?.set(on) ?: Unit
            override fun update(change: (Settings) -> Settings) = run { engine.updateSettings(change) }
            override fun setPvz(anchorId: Long, on: Boolean) = run { engine.setPvzEnabled(anchorId, on) }
            override fun export() = run {
                val name = "bili-prophet-${localTime(nowSec()).date}.json"
                val text = graph.repo.export().encode("${Clock.System.now()}")
                files.save(name, text) { ok -> dataMessage = if (ok) "已导出" else "导出失败" }
            }

            override fun import() = files.open { text ->
                run {
                    dataMessage = "正在导入…"
                    dataMessage = if (text == null) "导入失败：读不了这个文件" else importText(graph, text)
                }
            }

            override fun clear() = run {
                graph.repo.clear()
                dataMessage = "已清空"
            }
        }
    }
    SettingsContent(SettingsUi(state, settings, overlay?.on(), stats, dataMessage), actions)
}

private suspend fun importText(graph: Graph, text: String): String = try {
    val archive = withContext(Dispatchers.Default) { parseArchive(text) }
    graph.repo.import(archive)
    "已导入：我的预言 ${archive.history.values.sumOf { it.size }} 条，直播间题目 ${archive.rooms.size} 题，余额快照 ${archive.balances.values.sumOf { it.size }} 条"
} catch (_: IllegalArgumentException) {
    // 包括 JSON 解析失败
    "导入失败：不是扩展或本 App 的导出文件"
}

@Composable
private fun Group(title: String, content: @Composable () -> Unit) {
    SectionTitle(title)
    Card(
        Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.extraLarge,
        colors = CardDefaults.cardColors(MaterialTheme.colorScheme.surfaceContainerHigh),
    ) { Column(Modifier.padding(20.dp, 12.dp), Arrangement.spacedBy(4.dp)) { content() } }
}

@Composable
fun SettingsContent(ui: SettingsUi, actions: SettingsActions) {
    val s = ui.settings
    val room = ui.state.room
    var clearing by rememberSaveable { mutableStateOf(false) }
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(PaddingValues(16.dp, 0.dp, 16.dp, 24.dp)),
        Arrangement.spacedBy(8.dp),
    ) {
        Group("账号") {
            Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
                if (ui.state.account == 0L) {
                    Text("还没登录 B 站")
                    Button(actions::login) { Text("扫码登录") }
                } else {
                    Column(Modifier.weight(1f)) {
                        Text("已登录")
                        Hint("UID ${ui.state.account}")
                    }
                    TextButton(actions::logout) { Text("退出") }
                }
            }
            Hint("登录信息加密后只存在这台手机上，只发给 B 站。")
        }

        if (ui.ball != null) Group("悬浮球") {
            SwitchRow("悬浮球", "盖在 B 站 App 上面，点开就能看预言、展板和市场；长按打开本 App", ui.ball, onChange = actions::setBall)
        }

        Group("预言") {
            Text("投注量显示", Modifier.padding(top = 8.dp), style = MaterialTheme.typography.bodyLarge)
            Segments(CoinMode.entries.map { it to it.label }, s.coinMode) { m -> actions.update { it.copy(coinMode = m) } }
            Hint("硬币 = 人数 × 门票")
            SwitchRow("显示全部预言", "列出当前直播间最近 12 小时的全部预言，包括已结束和没参与的。关掉时只列进行中的", s.showAll) { on ->
                actions.update { it.copy(showAll = on) }
            }
            SwitchRow("自动识别直播间", "在 B 站 App 里打开直播间后自动切过去。读的是你账号的观看历史，关闭了历史记录就认不出", s.followWatched) { on ->
                actions.update { it.copy(followWatched = on) }
            }
            SwitchRow("跳过下注确认", "点选项直接下注，小心误点", s.skipConfirm) { on -> actions.update { it.copy(skipConfirm = on) } }
            SwitchRow("显示预言历史", "在当前预言下面列出我参与过的最近 100 条", s.showHistory) { on ->
                actions.update { it.copy(showHistory = on) }
            }
        }

        Group("场景插件") {
            SwitchRow(
                "PvZ 杂交版（创意工坊关卡）",
                (room?.let { "「${it.anchorName}」的直播间启用。" } ?: "先选一个直播间。") + "填关卡号后，从 pvzhe.com 取通关率等数据，每轮题目记下关卡和第几次尝试",
                room != null && room.anchorId in s.pvzAnchors, enabled = room != null,
            ) { on -> room?.let { actions.setPvz(it.anchorId, on) } }
        }

        Group("数据") {
            ui.stats?.let {
                Hint("占用 ${fmtBytes(it.bytes)} · 题目 ${it.questions} 道（我参与 ${it.mine} 道）· 余额快照 ${it.balances} 条 · 记了关卡的题 ${it.pvzTags} 道")
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FilledTonalButton(actions::import) { Text("导入") }
                FilledTonalButton(actions::export) { Text("导出") }
                TextButton({ clearing = true }) { Text("清空", color = MaterialTheme.colorScheme.error) }
            }
            Hint("和浏览器扩展的「导出 JSON」是同一种文件，可以互相导入；重复导入不会产生重复记录。")
            if (ui.dataMessage.isNotEmpty()) Text(ui.dataMessage, style = MaterialTheme.typography.bodyMedium)
        }
    }
    if (clearing) {
        AlertDialog(
            { clearing = false },
            confirmButton = {
                TextButton({
                    clearing = false
                    actions.clear()
                }) { Text("清空", color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton({ clearing = false }) { Text("取消") } },
            title = { Text("清空数据") },
            text = { Text("删除本机的预言历史、直播间记录、余额快照和关卡记录，设置和追踪列表保留。不能撤销。") },
        )
    }
}
