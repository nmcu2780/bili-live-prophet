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
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlin.time.Clock
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import prophet.core.CoinMode
import prophet.core.LiveState
import prophet.core.MarketException
import prophet.core.Plugin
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

    /** 打开 PvZ 的关卡记录 */
    fun levels()

    /** 粘贴的内容或网址；读不出来时返回原因 */
    suspend fun readPlugin(text: String): Pair<Plugin?, String>
    fun openPluginFile(onText: (String?) -> Unit)
    fun export()
    fun import()
    fun clear()
}

@Composable
fun SettingsPane(graph: Graph, onLogin: () -> Unit) {
    val engine = graph.engine
    var levels by rememberSaveable { mutableStateOf(false) }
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
            override fun levels() {
                levels = true
            }

            override suspend fun readPlugin(text: String) = try {
                graph.plugins.read(text) to ""
            } catch (e: MarketException) {
                null to e.message.orEmpty()
            } catch (e: IllegalArgumentException) {
                null to e.message.orEmpty()
            }

            override fun openPluginFile(onText: (String?) -> Unit) = files.open(onText)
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
    if (levels) return LevelPane(graph) { levels = false }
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
    var adding by rememberSaveable { mutableStateOf(false) }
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
        }

        Group("插件") {
            Hint(room?.let { "开关只管当前直播间「${it.anchorName}」" } ?: "先选一个直播间，才能打开插件", Modifier.padding(top = 8.dp))
            SwitchRow(
                "PvZ 杂交版（创意工坊关卡）", "填关卡号后，从 pvzhe.com 取通关率等数据，每轮题目记下关卡和第几次尝试",
                room != null && room.anchorId in s.pvzAnchors, enabled = room != null,
            ) { on -> room?.let { actions.setPvz(it.anchorId, on) } }
            TextButton(actions::levels) { Text("关卡记录") }
            s.plugins.forEach { p ->
                SwitchRow(
                    p.name, listOf(p.description, "数据来自 ${p.host}").filter { it.isNotEmpty() }.joinToString(" · "),
                    room != null && room.anchorId in s.pluginInputs[p.name].orEmpty(), enabled = room != null,
                ) { on -> room?.let { r -> actions.update { it.setPlugin(p.name, r.anchorId, if (on) "" else null) } } }
                TextButton({ actions.update { it.removePlugin(p.name) } }) { Text("删除", color = MaterialTheme.colorScheme.error) }
            }
            if (adding) AddPlugin(s, actions) { adding = false } else FilledTonalButton({ adding = true }) { Text("添加插件") }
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

private const val PLUGIN_DOCS = "https://github.com/nmcu2780/bili-live-prophet/blob/main/docs/plugins.md"

/** 先读出来给用户看清楚会访问哪个网站，确认了才添加 */
@Composable
private fun AddPlugin(settings: Settings, actions: SettingsActions, onClose: () -> Unit) {
    val scope = rememberCoroutineScope()
    val links = LocalUriHandler.current
    var text by rememberSaveable { mutableStateOf("") }
    var plugin by remember { mutableStateOf<Plugin?>(null) }
    var error by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    fun read() {
        if (busy || text.isBlank()) return
        scope.launch {
            busy = true
            error = ""
            val (p, reason) = actions.readPlugin(text)
            plugin = p
            error = reason
            busy = false
        }
    }
    val p = plugin
    Column(Modifier.padding(vertical = 8.dp), Arrangement.spacedBy(8.dp)) {
        if (p == null) {
            OutlinedTextField(
                text, { text = it }, Modifier.fillMaxWidth(), label = { Text("插件内容或网址") }, maxLines = 6, isError = error.isNotEmpty(),
            )
            if (error.isNotEmpty()) Hint(error, color = MaterialTheme.colorScheme.error)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                TextButton({ actions.openPluginFile { if (it == null) error = "读不了这个文件" else text = it } }) { Text("选文件") }
                TextButton({ links.openUri(PLUGIN_DOCS) }) { Text("怎么写插件") }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(::read, enabled = text.isNotBlank() && !busy) { Text(if (busy) "正在读取…" else "下一步") }
                TextButton(onClose) { Text("取消") }
            }
        } else {
            Text(p.name, style = MaterialTheme.typography.titleMedium)
            if (p.description.isNotEmpty()) Text(p.description)
            Text("会访问 ${p.host}，每 ${p.refresh} 秒取一次，显示：${p.fields.joinToString("、") { it.label }}")
            if (p.input.isNotEmpty()) Text("你填的「${p.input}」会发给这个网站。")
            Hint("不会带上 B 站登录信息。添加后要给直播间打开才会用。")
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button({
                    actions.update { it.addPlugin(p) }
                    onClose()
                }) { Text(if (settings.plugins.any { it.name == p.name }) "更新" else "添加") }
                TextButton({ plugin = null }) { Text("返回") }
            }
        }
    }
}
