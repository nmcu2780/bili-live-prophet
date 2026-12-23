package prophet.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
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
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import kotlinx.datetime.LocalDate
import prophet.core.BalanceView
import prophet.core.ChartRange
import prophet.core.CoinMode
import prophet.core.LiveState
import prophet.core.MarketException
import prophet.core.PLAYER_TITLES
import prophet.core.Question
import prophet.core.QuestionFilter
import prophet.core.Room
import prophet.core.Settings
import prophet.core.Summary
import prophet.core.TITLE_MIN_GAMES
import prophet.core.balanceView
import prophet.core.fmt1
import prophet.core.fmtInt
import prophet.core.fmtSigned
import prophet.core.localTime
import prophet.core.next
import prophet.core.pendingStake
import prophet.core.playerTitle
import prophet.core.previous
import prophet.core.startSec

private const val PAGE_SIZE = 50

/** 各直播间先列这么多，其余的点开再看 */
private const val ROOMS_SHOWN = 5

enum class BoardTab(val label: String) { Total("总数据"), Plaza("预测市场") }

@Composable
fun BoardPane(graph: Graph) {
    var tab by rememberSaveable(stateSaver = enumSaver()) { mutableStateOf(BoardTab.Total) }
    // 点开的直播间
    var opened by rememberSaveable { mutableStateOf<String?>(null) }
    val state by graph.engine.state.collectAsStateWithLifecycle()
    val settings by graph.engine.settings.collectAsStateWithLifecycle()
    val version by graph.repo.version.collectAsStateWithLifecycle()
    // 两个子模块都要用，切换时不重复取
    var reload by remember { mutableIntStateOf(0) }
    val plaza by produceState(PlazaSummary(), state.account, reload) {
        value = if (state.account == 0L) PlazaSummary(error = "登录 B 站后才能看") else try {
            PlazaSummary(graph.plaza.mine())
        } catch (e: MarketException) {
            PlazaSummary(error = "取不到预测市场的数据：${e.message}")
        }
    }
    val name = opened
    if (name != null) return RoomBoard(graph, name, version, state, settings) { opened = null }
    Column(Modifier.fillMaxSize()) {
        Segments(BoardTab.entries.map { it to it.label }, tab, Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) { tab = it }
        when (tab) {
            BoardTab.Total -> TotalPane(graph, version, state, settings, plaza, onPlaza = { tab = BoardTab.Plaza }, onRoom = { opened = it })
            BoardTab.Plaza -> PlazaBoard(graph, plaza, state.account, reload) { reload++ }
        }
    }
}

@Composable
internal fun BoardList(content: LazyListScope.() -> Unit) = BoardList(rememberLazyListState(), content)

@Composable
internal fun BoardList(scroll: LazyListState, content: LazyListScope.() -> Unit) = LazyColumn(
    Modifier.fillMaxSize(), scroll, PaddingValues(16.dp, 4.dp, 16.dp, 24.dp),
    verticalArrangement = Arrangement.spacedBy(12.dp), content = content,
)

@Composable
internal fun Panel(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) = Card(
    modifier.fillMaxWidth(), shape = MaterialTheme.shapes.extraLarge,
    colors = CardDefaults.cardColors(MaterialTheme.colorScheme.surfaceContainerHigh),
) { Column(Modifier.padding(20.dp), Arrangement.spacedBy(12.dp), content = content) }

// ---------- 总数据 ----------

/** 一个直播间：记了多少题、我的战绩、追踪状态（没追踪为 null） */
class RoomStat(val name: String, val recorded: Int, val mine: Summary, val track: String?)

class TotalData(val balance: BalanceView, val all: Summary, val today: Summary, val rooms: List<RoomStat>)

/** 筛选出来的题目，滚到底再多取一页 */
class Records(val rows: List<Question>, val summary: Summary, val onMore: () -> Unit)

@Composable
private fun rememberRecords(graph: Graph, version: Long, account: Long, filter: QuestionFilter): Records {
    var limit by remember(filter) { mutableIntStateOf(PAGE_SIZE) }
    val rows by produceState(emptyList<Question>(), version, account, filter, limit) { value = graph.repo.questions(account, filter, limit) }
    val summary by produceState(Summary(), version, account, filter) { value = graph.repo.summary(account, filter) }
    return Records(rows, summary) { if (rows.size >= limit) limit += PAGE_SIZE }
}

@Composable
private fun TotalPane(
    graph: Graph, version: Long, state: LiveState, settings: Settings, plaza: PlazaSummary, onPlaza: () -> Unit, onRoom: (String) -> Unit,
) {
    val account = state.account
    var range by rememberSaveable(stateSaver = enumSaver()) { mutableStateOf(ChartRange.Week) }
    var span by remember { mutableStateOf(ALL) }
    val data by produceState<TotalData?>(null, version, account, range, state.coins, state.questions, state.room, state.track, settings.tracked) {
        val repo = graph.repo
        val now = nowSec()
        val mine = QuestionFilter(mineOnly = true)
        val today = localTime(now).date.startSec()
        val played = repo.anchors(account, mineOnly = true).associate { it.name to repo.summary(account, mine.copy(anchorName = it.name)) }
        // 当前的和追踪的没有记录也列出来
        val recorded = repo.anchors(account, mineOnly = false)
        val names = (listOfNotNull(state.room) + settings.tracked).map { it.anchorName } + recorded.map { it.name }
        value = TotalData(
            balanceView(repo.balances(account), repo.bets(account), state.coins, pendingStake(state.questions), range, now),
            repo.summary(account, mine), repo.summary(account, mine.copy(from = today)),
            names.distinct().map { name ->
                val room = settings.tracked.find { it.anchorName == name }
                RoomStat(
                    name, recorded.find { it.name == name }?.count ?: 0, played[name] ?: Summary(),
                    room?.let { state.track[it.roomId]?.text ?: "追踪中" },
                )
            },
        )
    }
    val records = rememberRecords(graph, version, account, QuestionFilter(mineOnly = true, from = span.from, to = span.to))
    data?.let { TotalBoard(it, range, { r -> range = r }, plaza, onPlaza, onRoom, records, span, { s -> span = s }, settings.coinMode) }
}

@Composable
fun TotalBoard(
    d: TotalData, range: ChartRange, onRange: (ChartRange) -> Unit, plaza: PlazaSummary, onPlaza: () -> Unit, onRoom: (String) -> Unit,
    records: Records, span: Span, onSpan: (Span) -> Unit, mode: CoinMode,
) {
    var titles by rememberSaveable { mutableStateOf(false) }
    var allRooms by rememberSaveable { mutableStateOf(false) }
    val scroll = rememberLazyListState()
    OnNearEnd(scroll, records.rows.size, records.onMore)
    val now = nowSec()
    BoardList(scroll) {
        val b = d.balance
        item("balance") {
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
        item("stats") {
            val title = playerTitle(d.all)
            Column {
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
                    Stat(if (d.all.played > 0) "${d.all.rate}%" else "--", "胜率", Modifier.weight(1f))
                    Stat(title.title, "称号", Modifier.weight(1f)) { titles = !titles }
                    Stat("${d.all.decided}", "注数", Modifier.weight(1f))
                }
                AnimatedVisibility(titles) { TitleHelp(title.title) }
                Hint(title.comment, Modifier.padding(top = 8.dp, start = 4.dp))
                Hint(
                    "今日 ${d.today.decided} 注，押对 ${d.today.wins} 次，收益 ${fmtSigned(d.today.gain)} 硬币", Modifier.padding(top = 2.dp, start = 4.dp),
                )
            }
        }
        item("plaza-title") { SectionTitle("预测市场") }
        item("plaza") { PlazaPanel(plaza, onPlaza) }
        item("rooms-title") { SectionTitle("各直播间") }
        if (d.rooms.isEmpty()) item("rooms-empty") { Empty("暂无历史数据") }
        items(if (allRooms) d.rooms else d.rooms.take(ROOMS_SHOWN), { "room:${it.name}" }) { RoomCard(it) { onRoom(it.name) } }
        if (d.rooms.size > ROOMS_SHOWN) item("rooms-more") {
            TextButton({ allRooms = !allRooms }) { Text(if (allRooms) "收起" else "展开全部 ${d.rooms.size} 个直播间") }
        }
        item("mine-title") { SectionTitle("我的预言") }
        records(records, mode, showAnchor = true, now) { SpanFilter(span, onSpan) }
    }
}

@Composable
private fun TitleHelp(current: String) = Panel(Modifier.padding(top = 8.dp)) {
    Text("称号怎么来的", style = MaterialTheme.typography.titleSmall)
    Hint("结算不到 $TITLE_MIN_GAMES 局是「新手」，之后按全部预言的胜率和总收益定：")
    PLAYER_TITLES.forEach {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            val color = if (it.title == current) MaterialTheme.colorScheme.primary else Color.Unspecified
            Text(it.title, Modifier.width(56.dp), color = color, style = MaterialTheme.typography.labelLarge)
            Text(it.condition, color = color, style = MaterialTheme.typography.bodyMedium)
        }
    }
}

@Composable
private fun RoomCard(r: RoomStat, onClick: () -> Unit) = Panel(Modifier.clip(MaterialTheme.shapes.extraLarge).clickable(onClickLabel = "看这个直播间的题目", onClick = onClick)) {
    Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
        OneLine(r.name.ifEmpty { "未知主播" }, Modifier.weight(1f))
        if (r.mine.played > 0) Signed(r.mine.gain, suffix = " 硬币")
    }
    if (r.mine.played > 0) StakeBar(listOf(r.mine.wins, r.mine.played - r.mine.wins), labels = listOf("押对", "押错"))
    Hint(listOfNotNull("记录 ${r.recorded} 题", "没参与过".takeIf { r.mine.played == 0 }, r.track, "点开看全部题目").joinToString(" · "))
}

@Composable
internal fun Stat(value: String, label: String, modifier: Modifier, onHelp: (() -> Unit)? = null) = Card(
    modifier, shape = MaterialTheme.shapes.extraLarge, colors = CardDefaults.cardColors(MaterialTheme.colorScheme.secondaryContainer),
) {
    Column(
        Modifier.fillMaxWidth().then(if (onHelp != null) Modifier.clickable(onClickLabel = "说明", onClick = onHelp) else Modifier).padding(vertical = 16.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(value, style = MaterialTheme.typography.headlineSmallEmphasized, maxLines = 1)
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(label, style = MaterialTheme.typography.labelMedium)
            if (onHelp != null) Icon(Icons.Help, "说明", Modifier.size(16.dp))
        }
    }
}

// ---------- 筛选 ----------

/** 时间范围；[from, to)，单位秒 */
data class Span(val kind: Kind, val from: Long, val to: Long = Long.MAX_VALUE) {
    enum class Kind(val label: String) { All("全部"), Today("今天"), Week("7 天"), Month("30 天"), Day("某一天") }
}

val ALL = Span(Span.Kind.All, 0)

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

// ---------- 单个直播间 ----------

/** 一个直播间记下的全部题目，包括没参与的；追踪也在这里开关 */
@Composable
private fun RoomBoard(graph: Graph, name: String, version: Long, state: LiveState, settings: Settings, onBack: () -> Unit) {
    var mineOnly by rememberSaveable { mutableStateOf(false) }
    var span by remember { mutableStateOf(ALL) }
    val records = rememberRecords(graph, version, state.account, QuestionFilter(name, mineOnly, span.from, span.to))
    val room = remember(name, state.room, settings.tracked) { (settings.tracked + listOfNotNull(state.room)).find { it.anchorName == name } }
    // 以前记过的直播间也能重新追踪
    val seen by produceState(room, name, version) { value = room ?: graph.repo.marketRooms().find { it.anchorName == name } }
    val scroll = rememberLazyListState()
    OnNearEnd(scroll, records.rows.size, records.onMore)
    val now = nowSec()
    Column(Modifier.fillMaxSize()) {
        BackRow(name.ifEmpty { "未知主播" }, onBack)
        BoardList(scroll) {
            records(records, settings.coinMode, showAnchor = false, now) {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    (room ?: seen)?.let { TrackRow(graph, it, state, settings) }
                    Segments(listOf(false to "全部题目", true to "我参与的"), mineOnly) { mineOnly = it }
                    SpanFilter(span) { span = it }
                }
            }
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

/** 筛选条件、汇总和按天分开的题目 */
fun LazyListScope.records(r: Records, mode: CoinMode, showAnchor: Boolean, now: Long, controls: @Composable () -> Unit) {
    val s = r.summary
    item("controls") { controls() }
    item("summary") {
        Panel {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Hint("共 ${s.total} 题，已开奖 ${s.decided} 题" + if (s.played > 0) "，我参与 ${s.played} 题" else "")
                if (s.played > 0) Signed(s.gain)
            }
            if (s.decided > 0) StakeBar(listOf(s.firstWins, s.decided - s.firstWins), labels = listOf("左胜", "右胜"))
        }
    }
    if (r.rows.isEmpty()) item("empty") { Empty("这个范围里没有记录") }
    itemsIndexed(r.rows, { _, q -> "q:${q.id}" }) { i, q ->
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            if (i == 0 || localTime(r.rows[i - 1].time).date != localTime(q.time).date) DayDivider(q.time, now)
            RecordCard(q, mode, showAnchor)
        }
    }
}

/** 快滚到底时调用，用来取下一页；count 变了会重新判断 */
@Composable
internal fun OnNearEnd(scroll: LazyListState, count: Int, onMore: () -> Unit) {
    val nearEnd by remember { derivedStateOf { scroll.layoutInfo.run { (visibleItemsInfo.lastOrNull()?.index ?: 0) >= totalItemsCount - 5 } } }
    LaunchedEffect(nearEnd, count) { if (nearEnd && count > 0) onMore() }
}
