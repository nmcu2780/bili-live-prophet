package prophet.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.LoadingIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import prophet.core.LiveState
import prophet.core.MarketException
import prophet.core.PvzView
import prophet.core.Question
import prophet.core.QuestionFilter
import prophet.core.Settings
import prophet.core.Status
import prophet.core.fmt1
import prophet.core.fmtClock
import prophet.core.fmtInt
import prophet.core.fmtShort
import prophet.core.pvzLevelUrl

/** 预言页要用的动作；测试和预览可以传空实现 */
interface ProphetActions {
    /** 见 [Platform.shareTarget] */
    val shareTarget: Boolean
    fun refresh()

    /** 成功返回 true */
    suspend fun join(q: Question, side: Int): Boolean

    /** 失败返回原因 */
    suspend fun openRoom(input: String): String?
    fun expectedGain(q: Question, side: Int): Int
    fun setPvzLevel(level: Long)
    fun resetPvz()
    fun clearPvz()
    fun refreshPvz(level: Long)
}

fun actionsOf(graph: Graph) = object : ProphetActions {
    private val engine = graph.engine
    private fun run(block: suspend () -> Unit) {
        graph.scope.launch { block() }
    }

    override val shareTarget get() = graph.platform.shareTarget
    override fun refresh() = engine.refresh()

    // 面板关掉也要把下注做完
    override suspend fun join(q: Question, side: Int): Boolean {
        var ok = false
        graph.scope.launch { ok = engine.join(q, side) }.join()
        return ok
    }

    override suspend fun openRoom(input: String) = try {
        engine.openRoom(input)
        null
    } catch (e: MarketException) {
        e.message
    }

    override fun expectedGain(q: Question, side: Int) = graph.market.expectedGain(q, side)
    override fun setPvzLevel(level: Long) = run { engine.setPvzLevel(level) }
    override fun resetPvz() = run { engine.resetPvzAttempts() }
    override fun clearPvz() = run { engine.clearPvz() }
    override fun refreshPvz(level: Long) = run { engine.refreshPvz(level) }
}

@Composable
fun ProphetPane(graph: Graph, onLogin: () -> Unit) {
    val state by graph.engine.state.collectAsStateWithLifecycle()
    val settings by graph.engine.settings.collectAsStateWithLifecycle()
    val version by graph.repo.version.collectAsStateWithLifecycle()
    val actions = remember(graph) { actionsOf(graph) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(state.room?.roomId, state.account) {
        // 切到后台就停
        lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            while (true) {
                graph.engine.poll()
                delay(10_000)
            }
        }
    }
    val history by produceState(emptyList<Question>(), version, state.account, settings.showHistory) {
        value = if (settings.showHistory) graph.repo.questions(state.account, QuestionFilter(mineOnly = true), 100) else emptyList()
    }
    ProphetContent(state, settings, history, actions, onLogin)
}

@Composable
fun ProphetContent(
    state: LiveState,
    settings: Settings,
    history: List<Question>,
    actions: ProphetActions,
    onLogin: () -> Unit,
    clock: () -> Long = { nowSec() },
) {
    var switching by rememberSaveable { mutableStateOf(false) }
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f).clip(MaterialTheme.shapes.medium).clickable { switching = !switching }.padding(vertical = 6.dp)) {
                Text(
                    state.room?.anchorName?.ifEmpty { "${state.room?.roomId}" } ?: "选择直播间",
                    style = MaterialTheme.typography.titleLargeEmphasized, maxLines = 1,
                )
                Hint("余额 ${state.coins?.let { fmtInt(it.toLong()) } ?: "--"} 硬币 · 点这里换直播间")
            }
            if (state.loading) LoadingIndicator(Modifier.size(48.dp)) else IconAction(Icons.Refresh, "刷新", actions::refresh)
        }
        AnimatedVisibility(switching || state.room == null) {
            RoomSwitcher(settings, actions) { switching = false }
        }
        if (state.message.isNotEmpty()) {
            Hint(state.message, Modifier.padding(horizontal = 20.dp, vertical = 4.dp), MaterialTheme.colorScheme.error)
        }
        if (state.account == 0L) {
            Column(Modifier.fillMaxWidth().padding(32.dp), Arrangement.spacedBy(16.dp), Alignment.CenterHorizontally) {
                Hint("登录 B 站后才能看预言和下注")
                Button(onLogin) { Text("去登录") }
            }
            return@Column
        }
        val shown = state.questions.mapTo(HashSet()) { it.id }
        val past = history.filter { it.id !in shown }
        LazyColumn(
            Modifier.fillMaxSize(),
            contentPadding = PaddingValues(16.dp, 8.dp, 16.dp, 24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            state.pvz?.let { view ->
                item("pvz") { PvzCard(view, state.pvzMessage, actions) }
            }
            if (state.room != null && state.questions.none { !it.status.final }) {
                item("empty") { Empty("当前主播暂无进行中的预言") }
            }
            items(state.questions, { it.id }) { q ->
                QuestionCard(q, settings, state.busy, actions, clock, Modifier.animateItem())
            }
            if (settings.showHistory) {
                item("history") { SectionTitle("预言历史") }
                if (past.isEmpty()) item("no-history") { Empty("还没有预言历史") }
                items(past, { "h${it.id}" }) { RecordCard(it, settings.coinMode, showAnchor = true) }
            }
        }
    }
}

@Composable
private fun RoomSwitcher(settings: Settings, actions: ProphetActions, onDone: () -> Unit) {
    val scope = rememberCoroutineScope()
    var input by rememberSaveable { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    fun open(text: String) {
        if (text.isBlank() || busy) return
        scope.launch {
            busy = true
            error = actions.openRoom(text)
            busy = false
            if (error == null) onDone()
        }
    }
    Column(Modifier.padding(horizontal = 20.dp, vertical = 8.dp), Arrangement.spacedBy(8.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            OutlinedTextField(
                input, { input = it }, Modifier.weight(1f), singleLine = true, isError = error != null,
                label = { Text("房间号或直播间链接") },
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Go),
                keyboardActions = KeyboardActions(onGo = { open(input) }),
            )
            Button({ open(input) }, enabled = !busy) { Text("打开") }
        }
        error?.let { Hint(it, color = MaterialTheme.colorScheme.error) }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            settings.tracked.forEach { r -> AssistChip({ open("${r.roomId}") }, { Text(r.anchorName.ifEmpty { "${r.roomId}" }) }) }
        }
        Hint(
            if (actions.shareTarget) "也可以在 B 站 App 的直播间点「分享」，选「切到这个直播间的预言」。"
            else "可以在 B 站 App 的直播间点「分享」，复制链接后粘贴到这里。",
        )
    }
}

// ---------- 预言卡片 ----------

@Composable
fun QuestionCard(
    q: Question, settings: Settings, busy: Boolean, actions: ProphetActions, clock: () -> Long, modifier: Modifier = Modifier,
) {
    var now by remember { mutableLongStateOf(clock()) }
    if (q.status == Status.Open) {
        LaunchedEffect(q.closeAt) {
            while (now < q.closeAt) {
                delay(1000)
                now = clock()
            }
        }
    }
    val scope = rememberCoroutineScope()
    val haptics = LocalHapticFeedback.current
    var picked by remember(q.id) { mutableStateOf<Int?>(null) }
    val canBet = q.status == Status.Open && q.mine == 0 && now < q.closeAt
    fun join(side: Int) {
        picked = null
        scope.launch { if (actions.join(q, side)) haptics.performHapticFeedback(HapticFeedbackType.Confirm) }
    }

    Card(
        modifier.fillMaxWidth(),
        shape = MaterialTheme.shapes.extraLarge,
        colors = CardDefaults.cardColors(MaterialTheme.colorScheme.surfaceContainerHigh),
    ) {
        Column(Modifier.padding(20.dp), Arrangement.spacedBy(16.dp)) {
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                Text(q.title.ifEmpty { "预言" }, Modifier.weight(1f), style = MaterialTheme.typography.titleMediumEmphasized)
                Column(horizontalAlignment = Alignment.End) {
                    if (q.status == Status.Settled) {
                        q.gain?.let { Signed(it, suffix = " 硬币") }
                    } else {
                        Hint("门票 ${q.ticket}")
                        val clockText = if (q.status == Status.Open) fmtClock(q.closeAt - now) else ""
                        Text(
                            when {
                                q.status != Status.Open -> q.status.label
                                clockText.isEmpty() -> "已截止"
                                else -> clockText
                            },
                            style = MaterialTheme.typography.titleMediumEmphasized,
                            color = if (clockText.isNotEmpty() && q.closeAt - now <= 15) LocalMeaning.current.down else Color.Unspecified,
                        )
                    }
                }
            }
            // 两个选项并排，更多选项两个一行
            q.options.indices.chunked(2).forEach { row ->
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
                    row.forEach { i ->
                        val side = i + 1
                        OptionButton(
                            q, side, picked == side, canBet && !busy, now >= q.closeAt, actions.expectedGain(q, side), Modifier.weight(1f),
                        ) { if (settings.skipConfirm) join(side) else picked = if (picked == side) null else side }
                    }
                }
            }
            AnimatedVisibility(picked != null && canBet) {
                // 收起动画期间 picked 已经是空的
                val side = picked ?: return@AnimatedVisibility
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                    Hint("押 ${q.option(side)}，花 ${q.ticket} 硬币\n猜对将获得 ${actions.expectedGain(q, side)} 硬币", Modifier.weight(1f))
                    TextButton({ picked = null }) { Text("再想想") }
                    Button({ join(side) }, enabled = !busy) { Text("确认") }
                }
            }
            QuestionStake(q, settings.coinMode)
        }
    }
}

@Composable
private fun OptionButton(
    q: Question, side: Int, picked: Boolean, enabled: Boolean, timeUp: Boolean, gain: Int, modifier: Modifier, onClick: () -> Unit,
) {
    val color = LocalMeaning.current.side(side)
    val settled = q.status == Status.Settled && q.correct > 0
    val mine = q.mine == side
    val filled = if (settled) q.correct == side else mine || picked
    val background by animateColorAsState(if (filled) color else MaterialTheme.colorScheme.surfaceContainerHighest)
    val content = if (filled) MaterialTheme.colorScheme.surface else MaterialTheme.colorScheme.onSurface
    val dim = settled && !filled
    val shape = MaterialTheme.shapes.largeIncreased
    Column(
        modifier.clip(shape).background(background)
            .then(if (mine) Modifier.border(2.dp, MaterialTheme.colorScheme.onSurface, shape) else Modifier)
            .clickable(enabled, role = Role.Button, onClick = onClick)
            .heightIn(min = 64.dp).padding(12.dp),
        Arrangement.Center, Alignment.CenterHorizontally,
    ) {
        Text(
            q.option(side), color = content.copy(alpha = if (dim) 0.6f else 1f), textAlign = TextAlign.Center,
            fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium,
        )
        // 封盘后不管下没下注，两边的盈利都显示
        val closed = q.status == Status.Closed || q.status == Status.Open && timeUp
        val result = when {
            settled && q.correct == side -> "赢 +${if (mine && q.gain != null) q.gain else gain}"
            settled -> "输 -${q.ticket}"
            closed && (q.counts?.sum() ?: 0) > 0 -> "猜对 +$gain"
            q.status == Status.Open && mine -> "猜对将得 $gain 硬币"
            else -> null
        }
        val note = listOfNotNull("我选的".takeIf { mine && (settled || closed) }, result).joinToString(" · ")
        if (note.isNotEmpty()) {
            Text(note, color = content.copy(alpha = if (dim) 0.8f else 1f), style = MaterialTheme.typography.labelMedium)
        }
    }
}

// ---------- PvZ 当前关卡 ----------

@Composable
fun PvzCard(view: PvzView, message: String, actions: ProphetActions) {
    val cur = view.current
    val focus = LocalFocusManager.current
    val links = LocalUriHandler.current
    var input by rememberSaveable(cur?.level) { mutableStateOf("${cur?.level ?: ""}") }
    val level = input.trim().removePrefix("#").toLongOrNull()
    fun submit() {
        focus.clearFocus()
        level?.let(actions::setPvzLevel)
    }
    Card(
        Modifier.fillMaxWidth(),
        shape = MaterialTheme.shapes.extraLarge,
        colors = CardDefaults.cardColors(MaterialTheme.colorScheme.secondaryContainer),
    ) {
        Column(Modifier.padding(20.dp), Arrangement.spacedBy(8.dp)) {
            Text("PvZ 当前关卡", style = MaterialTheme.typography.titleMediumEmphasized)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                OutlinedTextField(
                    input, { input = it }, Modifier.weight(1f), singleLine = true, label = { Text("工坊关卡号") },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { submit() }),
                )
                Button(::submit, enabled = level != null) { Text("换关") }
            }
            if (cur != null) {
                val info = view.level
                Text(
                    listOfNotNull("#${cur.level} ${info?.name ?: "（还没取到关卡数据）"}", info?.author?.ifEmpty { null }).joinToString(" · "),
                    Modifier.clickable { links.openUri(pvzLevelUrl(cur.level)) },
                    color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.titleSmall,
                )
                if (info != null) {
                    if (info.tags.isNotEmpty()) Hint(info.tags.joinToString(" · "))
                    PvzNumbers(info.rates, info.plays)
                }
                Text(
                    if (view.attempt > 0) "第 ${view.attempt} 次尝试" else "下一轮是第 1 次", style = MaterialTheme.typography.titleSmall,
                )
                Hint("直播中每 45 秒记录一次关卡数据")
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    val pad = ButtonDefaults.ExtraSmallContentPadding
                    FilledTonalButton({ actions.refreshPvz(cur.level) }, contentPadding = pad) { Text("刷新数据") }
                    FilledTonalButton(actions::resetPvz, contentPadding = pad) { Text("重置次数") }
                    FilledTonalButton(actions::clearPvz, contentPadding = pad) { Text("没在打关卡") }
                }
                if (info != null) Hint("数据取于 ${fmtShort(info.fetchedAt)} · ${fmtShort(cur.since)} 开始这一关")
            }
            if (message.isNotEmpty()) Hint(message, color = MaterialTheme.colorScheme.onSecondaryContainer)
        }
    }
}

@Composable
fun PvzNumbers(rates: prophet.core.PvzRates?, plays: Int) {
    val c = LocalMeaning.current
    val style = MaterialTheme.typography.labelLarge
    FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        rates?.let {
            Text("通关 ${fmt1(it.clear)}%", color = c.up, style = style)
            Text("失败 ${fmt1(it.fail)}%", color = c.down, style = style)
            Text("放弃 ${fmt1(it.abandon)}%", style = style)
        }
        Text("游玩 ${fmtInt(plays.toLong())}", color = c.side(1), style = style)
    }
}
