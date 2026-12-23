package prophet.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import kotlinx.datetime.LocalDate
import prophet.core.AnchorCount
import prophet.core.BalancePoint
import prophet.core.BalanceView
import prophet.core.ChartRange
import prophet.core.CoinMode
import prophet.core.LiveState
import prophet.core.PvzOutcome
import prophet.core.PvzRates
import prophet.core.PvzSession
import prophet.core.PvzSnap
import prophet.core.Question
import prophet.core.QuestionFilter
import prophet.core.Room
import prophet.core.Settings
import prophet.core.Summary
import prophet.core.balanceView
import prophet.core.fmt1
import prophet.core.fmtInt
import prophet.core.fmtShort
import prophet.core.fmtSigned
import prophet.core.localTime
import prophet.core.next
import prophet.core.pendingStake
import prophet.core.playerTitle
import prophet.core.previous
import prophet.core.pvzLevelUrl
import prophet.core.pvzSessions
import prophet.core.startSec

private const val PAGE_SIZE = 50

enum class BoardTab(val label: String) { Total("总数据"), Mine("我的预言"), Room("直播间"), Balance("余额"), Level("关卡") }

@Composable
fun BoardPane(graph: Graph) {
    var tab by rememberSaveable(stateSaver = enumSaver()) { mutableStateOf(BoardTab.Total) }
    val state by graph.engine.state.collectAsStateWithLifecycle()
    val settings by graph.engine.settings.collectAsStateWithLifecycle()
    val version by graph.repo.version.collectAsStateWithLifecycle()
    val account = state.account
    Column(Modifier.fillMaxSize()) {
        Segments(
            BoardTab.entries.map { it to it.label }, tab, Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
        ) { tab = it }
        when (tab) {
            BoardTab.Total -> {
                var range by rememberSaveable(stateSaver = enumSaver()) { mutableStateOf(ChartRange.Week) }
                val data by produceState<TotalData?>(null, version, account, range, state.coins, state.questions) {
                    val repo = graph.repo
                    val now = nowSec()
                    val mine = QuestionFilter(mineOnly = true)
                    val today = localTime(now).date.startSec()
                    value = TotalData(
                        balanceView(repo.balances(account), repo.bets(account), state.coins, pendingStake(state.questions), range, now),
                        repo.summary(account, mine), repo.summary(account, mine.copy(from = today)),
                        repo.anchors(account, mineOnly = true).map { it.name to repo.summary(account, mine.copy(anchorName = it.name)) },
                    )
                }
                data?.let { TotalBoard(it, range) { r -> range = r } }
            }
            BoardTab.Mine, BoardTab.Room -> RecordBoard(graph, version, mineOnly = tab == BoardTab.Mine, state, settings)
            BoardTab.Balance -> {
                val points by produceState(emptyList<BalancePoint>(), version, account) { value = graph.repo.balances(account) }
                BalanceBoard(points)
            }
            BoardTab.Level -> LevelBoard(graph, version)
        }
    }
}

@Composable
private fun BoardList(content: LazyListScope.() -> Unit) = LazyColumn(
    Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp, 4.dp, 16.dp, 24.dp),
    verticalArrangement = Arrangement.spacedBy(12.dp), content = content,
)

@Composable
private fun Panel(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) = Card(
    modifier.fillMaxWidth(), shape = MaterialTheme.shapes.extraLarge,
    colors = CardDefaults.cardColors(MaterialTheme.colorScheme.surfaceContainerHigh),
) { Column(Modifier.padding(20.dp), Arrangement.spacedBy(12.dp), content = content) }

// ---------- 总数据 ----------

class TotalData(val balance: BalanceView, val all: Summary, val today: Summary, val rooms: List<Pair<String, Summary>>)

@Composable
fun TotalBoard(d: TotalData, range: ChartRange, onRange: (ChartRange) -> Unit) = BoardList {
    val b = d.balance
    item {
        Panel {
            Hint("硬币余额")
            Text(b.current?.let { fmtInt(it.toLong()) } ?: "--", style = MaterialTheme.typography.displaySmallEmphasized)
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                Hint("今日")
                Signed(b.today, suffix = b.todayPct?.let { " (${if (it > 0) "+" else ""}${fmt1(it)}%)" }.orEmpty())
                Hint("预言总盈亏")
                Signed(d.all.gain)
            }
            if (b.pending > 0) Hint("在押 ${b.pending}")
            Segments(ChartRange.entries.map { it to it.label }, range, onSelect = onRange)
            if (b.points.size >= 2) {
                val rise = b.points.last().v >= b.points.first().v
                val colors = LocalMeaning.current
                LineChart(
                    listOf(
                        ChartLine(
                            b.points.map { ChartPoint(it.t, it.v.toDouble()) }, if (rise) colors.up else colors.down,
                            { fmtInt(it.toLong()) }, step = true, fill = true,
                        ),
                    ),
                    "余额走势，从 ${b.points.first().v} 到 ${b.points.last().v}",
                )
                Hint(
                    "只记结算后的余额，在押的门票算在内。" +
                        if (b.points.any { it.estimated }) "第一次记录余额之前的部分按预言收益倒推，不含签到等收入。" else "",
                )
            } else {
                Hint("还没有余额记录")
            }
        }
    }
    item {
        val title = playerTitle(d.all)
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
            Stat(if (d.all.played > 0) "${d.all.rate}%" else "--", "胜率", Modifier.weight(1f))
            Stat(title.title, "称号", Modifier.weight(1f))
            Stat("${d.all.decided}", "注数", Modifier.weight(1f))
        }
        Hint(title.comment, Modifier.padding(top = 8.dp, start = 4.dp))
        Hint(
            "今日 ${d.today.decided} 注，押对 ${d.today.wins} 次，收益 ${fmtSigned(d.today.gain)} 硬币", Modifier.padding(top = 2.dp, start = 4.dp),
        )
    }
    item { SectionTitle("各直播间") }
    if (d.rooms.isEmpty()) item { Empty("暂无历史数据") }
    itemsIndexed(d.rooms) { _, (name, s) ->
        Panel {
            Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
                OneLine(name.ifEmpty { "未知主播" }, Modifier.weight(1f))
                Signed(s.gain, suffix = " 硬币")
            }
            StakeBar(listOf(s.wins, s.played - s.wins), labels = listOf("押对", "押错"))
        }
    }
}

@Composable
private fun Stat(value: String, label: String, modifier: Modifier) = Card(
    modifier, shape = MaterialTheme.shapes.extraLarge, colors = CardDefaults.cardColors(MaterialTheme.colorScheme.secondaryContainer),
) {
    Column(Modifier.fillMaxWidth().padding(vertical = 16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Text(value, style = MaterialTheme.typography.headlineSmallEmphasized)
        Text(label, style = MaterialTheme.typography.labelMedium)
    }
}

// ---------- 筛选 ----------

/** 时间范围；[from, to)，单位秒 */
data class Span(val kind: Kind, val from: Long, val to: Long = Long.MAX_VALUE) {
    enum class Kind(val label: String) { All("全部"), Today("今天"), Week("7 天"), Month("30 天"), Day("某一天") }
}

private val ALL = Span(Span.Kind.All, 0)

private fun daySpan(day: LocalDate) = Span(Span.Kind.Day, day.startSec(), day.next().startSec())

/** 都是直接点选，没有弹出菜单和对话框：悬浮窗里弹不出来 */
@Composable
private fun SpanFilter(span: Span, onChange: (Span) -> Unit) {
    val now = nowSec()
    val today = localTime(now).date
    Column {
        Segments(Span.Kind.entries.map { it to it.label }, span.kind) {
            onChange(
                when (it) {
                    Span.Kind.All -> ALL
                    Span.Kind.Today -> Span(it, today.startSec())
                    Span.Kind.Week -> Span(it, now - 7 * 86400)
                    Span.Kind.Month -> Span(it, now - 30 * 86400)
                    Span.Kind.Day -> daySpan(today)
                },
            )
        }
        if (span.kind == Span.Kind.Day) {
            val day = localTime(span.from).date
            Row(verticalAlignment = Alignment.CenterVertically) {
                TextButton({ onChange(daySpan(day.previous())) }) { Text("‹ 前一天") }
                Text("$day")
                TextButton({ onChange(daySpan(day.next())) }, enabled = day < today) { Text("后一天 ›") }
            }
        }
    }
}

// ---------- 我的预言 / 直播间 ----------

@Composable
private fun RecordBoard(graph: Graph, version: Long, mineOnly: Boolean, state: LiveState, settings: Settings) {
    val repo = graph.repo
    val account = state.account
    val counts by produceState<List<AnchorCount>?>(null, version, account, mineOnly) { value = repo.anchors(account, mineOnly) }
    var picked by rememberSaveable(mineOnly) { mutableStateOf<String?>(null) }
    var span by remember(mineOnly) { mutableStateOf(ALL) }
    val recorded = counts ?: return
    // 直播间页一次看一个主播，默认当前直播间；当前的和追踪的没有记录也列出来
    val rooms = if (mineOnly) emptyList() else (listOfNotNull(state.room) + settings.tracked).distinctBy { it.roomId }
    val list = rooms.map { r -> recorded.find { it.name == r.anchorName } ?: AnchorCount(r.anchorName, 0) } + recorded.filter { a -> rooms.none { it.anchorName == a.name } }
    val anchor = picked ?: if (mineOnly) null else list.firstOrNull()?.name
    val filter = QuestionFilter(anchor, mineOnly, span.from, span.to)

    var limit by remember(filter) { mutableIntStateOf(PAGE_SIZE) }
    val rows by produceState(emptyList<Question>(), version, account, filter, limit) { value = repo.questions(account, filter, limit) }
    val summary by produceState(Summary(), version, account, filter) { value = repo.summary(account, filter) }
    RecordList(
        rows, summary, settings.coinMode, showAnchor = anchor == null,
        empty = "这个范围里没有记录", onMore = { if (rows.size >= limit) limit += PAGE_SIZE },
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            SpanFilter(span) { span = it }
            Row(Modifier.horizontalScroll(rememberScrollState()), Arrangement.spacedBy(8.dp)) {
                if (mineOnly) FilterChip(anchor == null, { picked = null }, { Text("全部主播") })
                list.forEach { a -> FilterChip(anchor == a.name, { picked = a.name }, { Text("${a.name.ifEmpty { "未知主播" }} ${a.count}") }) }
            }
            rooms.find { it.anchorName == anchor }?.let { TrackRow(graph, it, state, settings) }
        }
    }
}

/** 这个直播间追踪着没有；追踪后只要开播就自动记下每一道题 */
@Composable
private fun TrackRow(graph: Graph, room: Room, state: LiveState, settings: Settings) {
    val tracked = settings.tracked.any { it.roomId == room.roomId }
    val status = state.track[room.roomId]
    Row(verticalAlignment = Alignment.CenterVertically) {
        Hint(
            when {
                !tracked -> "没追踪：只记你看着的时候和你参与过的题"
                graph.platform.tracksInBackground -> status?.text ?: "正在查询…"
                else -> "${status?.text ?: "正在查询…"}（只在 App 打开时记录）"
            },
            Modifier.weight(1f),
            when {
                tracked && status?.error?.isNotEmpty() == true -> MaterialTheme.colorScheme.error
                tracked && status?.live == true -> LocalMeaning.current.up
                else -> MaterialTheme.colorScheme.onSurfaceVariant
            },
        )
        TextButton({
            graph.scope.launch {
                if (tracked) graph.engine.untrack(room.roomId) else graph.engine.track(room)
                graph.platform.trackingChanged()
            }
        }) { Text(if (tracked) "取消追踪" else "追踪") }
    }
}

@Composable
fun RecordList(
    rows: List<Question>, summary: Summary, mode: CoinMode, showAnchor: Boolean, empty: String, onMore: () -> Unit,
    controls: @Composable () -> Unit,
) {
    val scroll = rememberLazyListState()
    val nearEnd by remember { derivedStateOf { scroll.layoutInfo.run { (visibleItemsInfo.lastOrNull()?.index ?: 0) >= totalItemsCount - 5 } } }
    LaunchedEffect(nearEnd, rows.size) { if (nearEnd && rows.isNotEmpty()) onMore() }
    val now = nowSec()
    LazyColumn(
        Modifier.fillMaxSize(), scroll, PaddingValues(16.dp, 4.dp, 16.dp, 24.dp), verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item("controls") { controls() }
        item("summary") {
            Panel {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Hint("共 ${summary.total} 题，已开奖 ${summary.decided} 题" + if (summary.played > 0) "，我参与 ${summary.played} 题" else "")
                    if (summary.played > 0) Signed(summary.gain)
                }
                if (summary.decided > 0) StakeBar(listOf(summary.firstWins, summary.decided - summary.firstWins), labels = listOf("左胜", "右胜"))
            }
        }
        if (rows.isEmpty()) item("empty") { Empty(empty) }
        itemsIndexed(rows, { _, q -> q.id }) { i, q ->
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (i == 0 || localTime(rows[i - 1].time).date != localTime(q.time).date) DayDivider(q.time, now)
                RecordCard(q, mode, showAnchor)
            }
        }
    }
}

// ---------- 余额 ----------

@Composable
fun BalanceBoard(points: List<BalancePoint>) {
    var span by remember { mutableStateOf(ALL) }
    // 每条带上和前一条的差
    val rows = remember(points, span) {
        points.mapIndexed { i, p -> p to if (i > 0) p.v - points[i - 1].v else 0 }
            .filter { it.first.t >= span.from && it.first.t < span.to }.asReversed()
    }
    BoardList {
        item { SpanFilter(span) { span = it } }
        item {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                Hint("共 ${rows.size} 条快照，这段时间变化")
                Signed(rows.sumOf { it.second })
            }
        }
        if (rows.isEmpty()) item { Empty("这个范围里没有余额快照") }
        itemsIndexed(rows, { _, r -> r.first.t }) { _, (p, diff) ->
            Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) {
                Hint(fmtShort(p.t), Modifier.weight(1f))
                Text(fmtInt(p.v.toLong()), Modifier.weight(1f), textAlign = TextAlign.End)
                Box(Modifier.weight(1f), Alignment.CenterEnd) { if (diff != 0) Signed(diff) else Hint("--") }
            }
        }
    }
}

// ---------- 关卡 ----------

@Composable
private fun LevelBoard(graph: Graph, version: Long) {
    val repo = graph.repo
    val scope = rememberCoroutineScope()
    val sessions by produceState<List<PvzSession>?>(null, version) {
        val tags = repo.pvzTags(null)
        value = pvzSessions(tags, repo.results(tags.map { it.prophetId }), nowSec())
    }
    var picked by remember { mutableStateOf<Long?>(null) }
    val list = sessions ?: return
    val shown = list.find { it.since == picked } ?: list.firstOrNull()
    val snaps by produceState(emptyList<PvzSnap>(), version, shown) {
        value = shown?.let { repo.pvzSnaps(it.level, it.since - 300, if (it.outcome == PvzOutcome.Playing) Long.MAX_VALUE else it.end + 600) }.orEmpty()
    }
    LevelContent(list, shown, snaps, onPick = { picked = it.since }) { scope.launch { graph.engine.refreshPvz(it.level) } }
}

@Composable
fun LevelContent(list: List<PvzSession>, shown: PvzSession?, snaps: List<PvzSnap>, onPick: (PvzSession) -> Unit, onRefresh: (PvzSession) -> Unit) {
    val colors = LocalMeaning.current
    val neutral = MaterialTheme.colorScheme.onSurfaceVariant
    val links = LocalUriHandler.current
    BoardList {
        if (list.isEmpty() || shown == null) {
            item { Empty("还没有关卡记录：在设置里给直播间打开 PvZ 插件，再在预言页填关卡号") }
            return@BoardList
        }
        item {
            Panel {
                Text("#${shown.level} ${shown.info?.name.orEmpty()}", style = MaterialTheme.typography.titleMediumEmphasized)
                if (snaps.size >= 2) {
                    fun line(name: String, color: Color, pick: (PvzRates) -> Double) = ChartLine(
                        snaps.mapNotNull { s -> s.rates?.let { ChartPoint(s.t, pick(it)) } }, color, { "${fmt1(it)}%" }, name,
                    )
                    LineChart(
                        listOf(
                            line("通关", colors.up) { it.clear }, line("失败", colors.down) { it.fail }, line("放弃", neutral) { it.abandon },
                            ChartLine(snaps.map { ChartPoint(it.t, it.plays.toDouble()) }, colors.side(1), { fmtInt(it.toLong()) }, "游玩", left = true),
                        ),
                        "关卡数据变化",
                    )
                } else {
                    snaps.lastOrNull()?.let { PvzNumbers(it.rates, it.plays) }
                    Hint("数据点还不够：直播中每 45 秒记一次，或点「刷新」马上取一次。")
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilledTonalButton({ onRefresh(shown) }) { Text("刷新") }
                    TextButton({ links.openUri(pvzLevelUrl(shown.level)) }) { Text("官网页面") }
                }
            }
        }
        val ended = list.filter { it.outcome != PvzOutcome.Playing }
        val cleared = ended.count { it.outcome == PvzOutcome.Clear }
        item {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Hint(
                    "${list.size} 关，已结束 ${ended.size} 关" +
                        if (ended.isEmpty()) "" else "，平均每关 ${fmt1(ended.sumOf { it.attempts }.toDouble() / ended.size)} 次",
                )
                if (ended.isNotEmpty()) StakeBar(listOf(cleared, ended.size - cleared), labels = listOf("过关", "放弃"))
            }
        }
        itemsIndexed(list, { _, s -> "${s.anchorId}:${s.since}" }) { _, s ->
            Panel(Modifier.clickable { onPick(s) }) {
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
                    OneLine("#${s.level} ${s.info?.name.orEmpty()}", Modifier.weight(1f))
                    Text(
                        s.outcome.label,
                        color = when (s.outcome) {
                            PvzOutcome.Clear -> colors.up
                            PvzOutcome.Quit -> colors.down
                            PvzOutcome.Playing -> neutral
                        },
                    )
                }
                Hint(
                    listOfNotNull(
                        fmtShort(s.since), "${s.attempts} 次尝试", s.info?.rates?.let { "通关率 ${fmt1(it.clear)}%" },
                        s.info?.tags?.joinToString(" ")?.ifEmpty { null },
                    ).joinToString(" · "),
                )
            }
        }
    }
}
