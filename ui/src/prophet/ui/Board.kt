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
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import kotlinx.datetime.LocalDate
import prophet.core.AnchorCount
import prophet.core.BalanceView
import prophet.core.ChartRange
import prophet.core.CoinMode
import prophet.core.LiveState
import prophet.core.MarketException
import prophet.core.Outcome
import prophet.core.PLAYER_TITLES
import prophet.core.Predict
import prophet.core.Question
import prophet.core.QuestionFilter
import prophet.core.Room
import prophet.core.Settings
import prophet.core.Summary
import prophet.core.TITLE_MIN_GAMES
import prophet.core.balanceView
import prophet.core.bilibili.PlazaMine
import prophet.core.fmt1
import prophet.core.fmtInt
import prophet.core.fmtNum
import prophet.core.fmtSigned
import prophet.core.localTime
import prophet.core.next
import prophet.core.pendingStake
import prophet.core.playerTitle
import prophet.core.previous
import prophet.core.startSec

private const val PAGE_SIZE = 50

/**
 * 从上到下三块：总数据和余额曲线；数据统计（选一个直播间、个人、预测市场）；预测表单（直播间和预测市场的题一起筛选）。
 */
@Composable
fun BoardPane(graph: Graph) {
    val state by graph.engine.state.collectAsStateWithLifecycle()
    val settings by graph.engine.settings.collectAsStateWithLifecycle()
    val version by graph.repo.version.collectAsStateWithLifecycle()
    val collecting by graph.plazaArchive.message.collectAsStateWithLifecycle()
    val account = state.account
    val repo = graph.repo

    var reload by remember { mutableIntStateOf(0) }
    val plaza by produceState(PlazaSummary(), account, reload) {
        value = if (account == 0L) PlazaSummary(error = "登录 B 站后才能看") else try {
            PlazaSummary(graph.plaza.mine())
        } catch (e: MarketException) {
            PlazaSummary(error = "取不到预测市场的数据：${e.message}")
        }
    }
    // 第一次要取几十页，离开这一页也接着取完
    LaunchedEffect(account, reload) { graph.scope.launch { graph.plazaArchive.sync(account, force = reload > 0) } }

    var range by rememberSaveable(stateSaver = enumSaver()) { mutableStateOf(ChartRange.Week) }
    val total by produceState<TotalData?>(null, version, account, range, state.coins, state.questions) {
        val now = nowSec()
        val mine = QuestionFilter(mineOnly = true)
        value = TotalData(
            balanceView(repo.balances(account), repo.bets(account), state.coins, pendingStake(state.questions), range, now),
            repo.summary(account, mine), repo.summary(account, mine.copy(from = localTime(now).date.startSec())),
        )
    }

    // 当前的和追踪的没有记录也能选
    val rooms by produceState<List<AnchorCount>?>(null, version, account, state.room, settings.tracked) {
        val recorded = repo.anchors(account, mineOnly = false)
        val known = (listOfNotNull(state.room) + settings.tracked).map { it.anchorName }.distinct()
        value = known.map { name -> recorded.find { it.name == name } ?: AnchorCount(name, 0) } + recorded.filter { it.name !in known }
    }
    var picked by rememberSaveable { mutableStateOf<String?>(null) }
    val names = rooms ?: return
    val anchor = picked ?: names.firstOrNull()?.name
    val roomStat by produceState(Summary(), version, account, anchor) {
        value = if (anchor == null) Summary() else repo.summary(account, QuestionFilter(anchor))
    }
    val room by produceState<Room?>(null, version, anchor, state.room, settings.tracked) {
        // 以前记过的直播间也能重新追踪
        value = (settings.tracked + listOfNotNull(state.room) + repo.marketRooms()).find { it.anchorName == anchor }
    }

    var filter by rememberSaveable(stateSaver = FormFilter.Saver) { mutableStateOf(FormFilter()) }
    val form = rememberForm(graph, version, account, filter)
    BoardContent(
        total ?: return, range, { range = it }, names, anchor, { picked = it }, roomStat, plaza, { reload++ }, collecting,
        filter, { filter = it }, form, settings.coinMode, graph.market::expectedGain,
        track = { room?.let { TrackRow(graph, it, state, settings) } },
        detail = { PredictDetail(graph, it.id) {} },
    )
}

/** 预测市场的总成绩；两个都没有就是正在取 */
class PlazaSummary(val mine: PlazaMine? = null, val error: String = "")

class TotalData(val balance: BalanceView, val all: Summary, val today: Summary)

// ---------- 表单的数据 ----------

/** 看哪里的题：全部、预测市场，或者某个直播间 */
data class FormFilter(val plazaOnly: Boolean = false, val anchor: String? = null, val span: Span = ALL, val outcome: Outcome = Outcome.All) {
    companion object {
        val Saver = listSaver<FormFilter, Any>(
            { listOf(it.plazaOnly, it.anchor != null, it.anchor.orEmpty(), it.span.kind.ordinal, it.span.from, it.span.to, it.outcome.ordinal) },
            {
                FormFilter(
                    it[0] as Boolean, if (it[1] as Boolean) it[2] as String else null, Span(Span.Kind.entries[it[3] as Int], it[4] as Long, it[5] as Long),
                    Outcome.entries[it[6] as Int],
                )
            },
        )
    }
}

/** 表单里的一行 */
sealed interface FormRow {
    val time: Long

    class Live(val q: Question) : FormRow {
        override val time get() = q.time
    }

    class Plaza(val p: Predict) : FormRow {
        override val time get() = p.time
    }
}

class Form(
    val rows: List<FormRow>, val live: Summary, val plazaCount: Int,
    /** 明天以后才封盘的预测；混在一起看时单独收着，不然会把直播间的题压到很后面 */
    val later: List<Predict>, val onMore: () -> Unit,
)

@Composable
private fun rememberForm(graph: Graph, version: Long, account: Long, f: FormFilter): Form {
    val repo = graph.repo
    var limit by remember(f) { mutableIntStateOf(PAGE_SIZE) }
    val data by produceState(Form(emptyList(), Summary(), 0, emptyList()) {}, version, account, f, limit) {
        val filter = QuestionFilter(f.anchor, from = f.span.from, to = f.span.to, outcome = f.outcome)
        val live = if (f.plazaOnly) emptyList() else repo.questions(account, filter, limit)
        val summary = if (f.plazaOnly) Summary() else repo.summary(account, filter)
        val withPlaza = f.anchor == null
        val tomorrow = localTime(nowSec()).date.next().startSec()
        val split = withPlaza && !f.plazaOnly && f.span.kind == Span.Kind.All
        val plaza = if (withPlaza) repo.predicts(account, if (split) filter.copy(to = tomorrow) else filter, limit) else emptyList()
        val later = if (split) repo.predicts(account, filter.copy(from = tomorrow), 1000).asReversed() else emptyList()
        // 两边各取前 limit 条，合起来的前 limit 条一定都在里面
        val rows = (live.map { FormRow.Live(it) } + plaza.map { FormRow.Plaza(it) }).sortedByDescending { it.time }.take(limit)
        value = Form(rows, summary, if (withPlaza) repo.predictCount(account, filter) else 0, later) { }
    }
    return Form(data.rows, data.live, data.plazaCount, data.later) { if (data.rows.size >= limit) limit += PAGE_SIZE }
}

// ---------- 页面 ----------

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

@Composable
fun BoardContent(
    d: TotalData, range: ChartRange, onRange: (ChartRange) -> Unit,
    rooms: List<AnchorCount>, room: String?, onRoom: (String) -> Unit, roomStat: Summary,
    plaza: PlazaSummary, onReload: () -> Unit, collecting: String,
    filter: FormFilter, onFilter: (FormFilter) -> Unit, form: Form, mode: CoinMode, gainOf: (Question, Int) -> Int,
    track: @Composable () -> Unit, detail: @Composable (Predict) -> Unit,
) {
    var titles by rememberSaveable { mutableStateOf(false) }
    var later by rememberSaveable { mutableStateOf(false) }
    var opened by rememberSaveable { mutableStateOf<Long?>(null) }
    val scroll = rememberLazyListState()
    OnNearEnd(scroll, form.rows.size, form.onMore)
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

        item("stats-title") { SectionTitle("数据统计") }
        item("room") {
            Panel {
                Text("各直播间", style = MaterialTheme.typography.titleSmall)
                if (room == null) {
                    Hint("还没有直播间的记录")
                } else {
                    Dropdown(rooms.map { it.name to "${it.name.ifEmpty { "未知主播" }}（${it.count} 题）" }, room, onRoom)
                    Numbers(
                        "记录" to "${roomStat.total} 题", "我参与" to "${roomStat.played} 题",
                        "胜率" to if (roomStat.played > 0) "${roomStat.rate}%" else "--",
                    ) { Signed(roomStat.gain) }
                    if (roomStat.decided > 0) StakeBar(listOf(roomStat.firstWins, roomStat.decided - roomStat.firstWins), labels = listOf("左胜", "右胜"))
                    track()
                }
            }
        }
        item("mine") {
            val title = playerTitle(d.all)
            Panel {
                Text("个人总数据", style = MaterialTheme.typography.titleSmall)
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
                    Stat(if (d.all.played > 0) "${d.all.rate}%" else "--", "胜率", Modifier.weight(1f))
                    Stat(title.title, "称号", Modifier.weight(1f)) { titles = !titles }
                    Stat("${d.all.decided}", "注数", Modifier.weight(1f))
                }
                AnimatedVisibility(titles) { TitleHelp(title.title) }
                Hint("${title.comment}\n今日 ${d.today.decided} 注，押对 ${d.today.wins} 次，收益 ${fmtSigned(d.today.gain)} 硬币")
            }
        }
        item("plaza") { PlazaPanel(plaza, onReload) }

        item("form-title") { SectionTitle("预测表单") }
        item("filter") { FilterPanel(filter, onFilter, rooms, form, collecting) }
        fun predict(p: Predict) = item("p:${p.id}") {
            PredictRecord(p, opened == p.id, { opened = if (opened == p.id) null else p.id }) { detail(p) }
        }
        if (form.later.isNotEmpty()) {
            item("later") {
                TextButton({ later = !later }) { Text(if (later) "收起还没封盘的预测市场题" else "还有 ${form.later.size} 道预测市场的题明天以后封盘，点开看") }
            }
            if (later) form.later.forEach(::predict)
        }
        if (form.rows.isEmpty()) item("empty") { Empty("没有符合条件的题") }
        form.rows.forEachIndexed { i, r ->
            if (i == 0 || localTime(form.rows[i - 1].time).date != localTime(r.time).date) item("day:$i") { DayDivider(r.time, now) }
            when (r) {
                is FormRow.Live -> item("q:${r.q.id}") { LiveRecord(r.q, mode, gainOf) }
                is FormRow.Plaza -> predict(r.p)
            }
        }
    }
}

/** 一排数字：小标题在上，数字在下；最后一格是盈亏 */
@Composable
private fun Numbers(vararg items: Pair<String, String>, gain: @Composable () -> Unit) = Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) {
    items.forEach { (label, value) ->
        Column {
            Hint(label)
            Text(value, style = MaterialTheme.typography.titleMedium)
        }
    }
    Column {
        Hint("盈亏")
        gain()
    }
}

@Composable
private fun PlazaPanel(s: PlazaSummary, onReload: () -> Unit) = Panel {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text("预测市场总数据", Modifier.weight(1f), style = MaterialTheme.typography.titleSmall)
        TextButton(onReload) { Text("刷新") }
    }
    val m = s.mine
    if (m == null) Hint(s.error.ifEmpty { "正在取…" }) else {
        Numbers("准确率" to (m.accuracy?.let { "${fmtNum(it)}%" } ?: "--"), "累计投入" to fmtNum(m.invested), "累计返还" to fmtNum(m.returned)) { Signed(m.profit) }
        Hint("盈亏是近半年的")
    }
}

@Composable
private fun FilterPanel(f: FormFilter, onFilter: (FormFilter) -> Unit, rooms: List<AnchorCount>, form: Form, collecting: String) = Panel {
    val sources = listOf(FormFilter() to "全部直播间和预测市场", FormFilter(plazaOnly = true) to "预测市场") +
        rooms.map { FormFilter(anchor = it.name) to "${it.name.ifEmpty { "未知主播" }}（${it.count} 题）" }
    Dropdown(sources, FormFilter(f.plazaOnly, f.anchor)) { onFilter(f.copy(plazaOnly = it.plazaOnly, anchor = it.anchor)) }
    SpanFilter(f.span) { onFilter(f.copy(span = it)) }
    Segments(Outcome.entries.map { it to it.label }, f.outcome) { onFilter(f.copy(outcome = it)) }
    val counts = listOfNotNull(
        "直播间 ${form.live.total} 题".takeIf { !f.plazaOnly }, "预测市场 ${form.plazaCount} 题".takeIf { f.anchor == null },
        "直播间参与 ${form.live.played} 题".takeIf { form.live.played > 0 },
    )
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
        Hint(counts.joinToString(" · "))
        if (form.live.played > 0) Signed(form.live.gain)
    }
    if (collecting.isNotEmpty() && f.anchor == null) Hint(collecting, color = MaterialTheme.colorScheme.primary)
}

@Composable
private fun TitleHelp(current: String) = Column(Modifier.padding(top = 8.dp), Arrangement.spacedBy(8.dp)) {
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
private fun Stat(value: String, label: String, modifier: Modifier, onHelp: (() -> Unit)? = null) = Card(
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
                    // 到今天结束为止：预测市场的题有今后才封盘的
                    Span.Kind.Today -> Span(it, today.startSec(), today.next().startSec())
                    Span.Kind.Week -> Span(it, now - 7 * 86400, today.next().startSec())
                    Span.Kind.Month -> Span(it, now - 30 * 86400, today.next().startSec())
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

// ---------- 追踪 ----------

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

/** 快滚到底时调用，用来取下一页；count 变了会重新判断 */
@Composable
internal fun OnNearEnd(scroll: LazyListState, count: Int, onMore: () -> Unit) {
    val nearEnd by remember { derivedStateOf { scroll.layoutInfo.run { (visibleItemsInfo.lastOrNull()?.index ?: 0) >= totalItemsCount - 5 } } }
    LaunchedEffect(nearEnd, count) { if (nearEnd && count > 0) onMore() }
}
