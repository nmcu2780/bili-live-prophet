package prophet.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.CornerSize
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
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
import prophet.core.Phase
import prophet.core.Predict
import prophet.core.Question
import prophet.core.QuestionFilter
import prophet.core.Room
import prophet.core.Settings
import prophet.core.Status
import prophet.core.Summary
import prophet.core.TITLE_MIN_GAMES
import prophet.core.Winner
import prophet.core.balanceView
import prophet.core.bilibili.PlazaMine
import prophet.core.bilibili.PlazaRecordType
import prophet.core.fmt1
import prophet.core.fmt2
import prophet.core.fmtCount
import prophet.core.fmtInt
import prophet.core.fmtNum
import prophet.core.fmtSigned
import prophet.core.localTime
import prophet.core.next
import prophet.core.pct
import prophet.core.pendingStake
import prophet.core.playerTitle
import prophet.core.previous
import prophet.core.startSec

private const val PAGE_SIZE = 50

enum class BoardTab(val label: String) { Total("总数据"), Plaza("官方市场"), Level("关卡") }

/** 「关卡」是 PvZ 插件的内容，有直播间打开了插件才有 */
fun boardTabs(settings: Settings) = BoardTab.entries.filter { it != BoardTab.Level || settings.pvzAnchors.isNotEmpty() }

@Composable
fun BoardPane(graph: Graph) {
    var picked by rememberSaveable(stateSaver = enumSaver()) { mutableStateOf(BoardTab.Total) }
    val settings by graph.engine.settings.collectAsStateWithLifecycle()
    val tabs = boardTabs(settings)
    // 看着关卡时关掉了插件，就回到总数据
    val tab = picked.takeIf { it in tabs } ?: BoardTab.Total
    val state by graph.engine.state.collectAsStateWithLifecycle()
    val version by graph.repo.version.collectAsStateWithLifecycle()
    val account = state.account
    // 两个子模块都要用，切换时不重复取
    var reload by remember { mutableIntStateOf(0) }
    val plaza by produceState(PlazaSummary(), account, reload) {
        value = if (account == 0L) PlazaSummary(error = "登录 B 站后才能看") else try {
            PlazaSummary(graph.plaza.mine())
        } catch (e: MarketException) {
            PlazaSummary(error = "取不到官方市场的数据：${e.message}")
        }
    }
    // 离开这一页也接着取完
    LaunchedEffect(account, reload) { graph.scope.launch { graph.plazaArchive.sync(account, force = reload > 0) } }
    Column(Modifier.fillMaxSize()) {
        Segments(tabs.map { it to it.label }, tab, Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) { picked = it }
        when (tab) {
            BoardTab.Total -> TotalPane(graph, state, settings, version, plaza) { picked = BoardTab.Plaza }
            BoardTab.Plaza -> PlazaPane(graph, account, version, plaza) { reload++ }
            BoardTab.Level -> LevelBoard(graph, version)
        }
    }
}

/** 从上到下三块：余额和曲线；数据统计（个人、选一个直播间、官方市场）；预测表单 */
@Composable
private fun TotalPane(graph: Graph, state: LiveState, settings: Settings, version: Long, plaza: PlazaSummary, onPlaza: () -> Unit) {
    val account = state.account
    val repo = graph.repo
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
    val tickets by produceState(emptyList<Int>(), version) { value = repo.tickets() }
    TotalContent(
        total ?: return, range, { range = it }, names, anchor, { picked = it }, roomStat, plaza, onPlaza,
        filter, { filter = it }, tickets, form, settings.coinMode, graph.market::expectedGain,
        track = { room?.let { TrackRow(graph, it, state, settings) } },
        detail = { PredictDetail(graph, it.id) {} },
    )
}

@Composable
private fun PlazaPane(graph: Graph, account: Long, version: Long, plaza: PlazaSummary, onReload: () -> Unit) {
    val collecting by graph.plazaArchive.message.collectAsStateWithLifecycle()
    val list by produceState(emptyList<Predict>(), version, account) { value = graph.repo.predicts(account, QuestionFilter()) }
    PlazaContent(plaza, list, collecting, onReload) { PredictDetail(graph, it.id) {} }
}

/** 官方市场的总成绩；两个都没有就是正在取 */
class PlazaSummary(val mine: PlazaMine? = null, val error: String = "")

class TotalData(val balance: BalanceView, val all: Summary, val today: Summary)

// ---------- 表单的数据 ----------

/** 看哪里的题：全部、官方市场（只有我参与过的），或者某个直播间 */
data class FormFilter(
    val plazaOnly: Boolean = false, val anchor: String? = null, val span: Span = ALL, val outcome: Outcome = Outcome.All,
    val keyword: String = "", val phase: Phase = Phase.All, val winner: Winner = Winner.All, val ticket: Int? = null,
) {
    /** 收在「更多筛选」里的选了几个 */
    val extras get() = listOf(keyword.isNotBlank(), phase != Phase.All, winner != Winner.All, ticket != null).count { it }

    fun query() = QuestionFilter(anchor, from = span.from, to = span.to, outcome = outcome, keyword = keyword, phase = phase, winner = winner, ticket = ticket)

    companion object {
        val Saver = listSaver<FormFilter, Any>(
            { listOf(it.plazaOnly, it.anchor != null, it.anchor.orEmpty(), it.span.kind.ordinal, it.span.from, it.span.to, it.outcome.ordinal, it.keyword, it.phase.ordinal, it.winner.ordinal, it.ticket ?: 0) },
            {
                FormFilter(
                    it[0] as Boolean, if (it[1] as Boolean) it[2] as String else null, Span(Span.Kind.entries[it[3] as Int], it[4] as Long, it[5] as Long),
                    Outcome.entries[it[6] as Int], it[7] as String, Phase.entries[it[8] as Int], Winner.entries[it[9] as Int], (it[10] as Int).takeIf { t -> t > 0 },
                )
            },
        )
    }
}

/** 表单里的一行 */
sealed interface FormRow {
    val time: Long
    val key: String

    class Live(val q: Question) : FormRow {
        override val time get() = q.time
        override val key get() = "q:${q.id}"
    }

    class Plaza(val p: Predict) : FormRow {
        override val time get() = p.time
        override val key get() = "p:${p.id}"
    }
}

/** live、plaza：符合条件的直播间的题的汇总，和官方市场的题 */
class Form(val rows: List<FormRow>, val live: Summary, val plaza: List<Predict>, val onMore: () -> Unit)

@Composable
private fun rememberForm(graph: Graph, version: Long, account: Long, f: FormFilter): Form {
    val repo = graph.repo
    var limit by remember(f) { mutableIntStateOf(PAGE_SIZE) }
    val data by produceState(Form(emptyList(), Summary(), emptyList()) {}, version, account, f, limit) {
        val filter = f.query()
        val live = if (f.plazaOnly) emptyList() else repo.questions(account, filter, limit)
        val plaza = if (f.anchor == null) repo.predicts(account, filter) else emptyList()
        // 直播间的题只取了前 limit 条，合起来也只有前 limit 条是准的
        val rows = (live.map { FormRow.Live(it) } + plaza.map { FormRow.Plaza(it) }).sortedByDescending { it.time }.take(limit)
        value = Form(rows, if (f.plazaOnly) Summary() else repo.summary(account, filter), plaza) {}
    }
    return Form(data.rows, data.live, data.plaza) { if (data.rows.size >= limit) limit += PAGE_SIZE }
}

// ---------- 页面 ----------

@Composable
internal fun BoardList(content: LazyListScope.() -> Unit) = BoardList(rememberLazyListState(), content = content)

@Composable
internal fun BoardList(scroll: LazyListState, spacing: Dp = 12.dp, content: LazyListScope.() -> Unit) = LazyColumn(
    Modifier.fillMaxSize(), scroll, PaddingValues(16.dp, 4.dp, 16.dp, 24.dp),
    verticalArrangement = Arrangement.spacedBy(spacing), content = content,
)

@Composable
internal fun Panel(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) = Card(
    modifier.fillMaxWidth(), shape = MaterialTheme.shapes.extraLarge,
    colors = CardDefaults.cardColors(MaterialTheme.colorScheme.surfaceContainerHigh),
) { Column(Modifier.padding(20.dp), Arrangement.spacedBy(12.dp), content = content) }

/** 单独的一块，和下一块隔开 */
private fun LazyListScope.block(key: String, content: @Composable () -> Unit) = item(key) { Box(Modifier.padding(bottom = 12.dp)) { content() } }

/**
 * 筛选和题目连成一整块：每一项都铺同样的底色，只有头尾是圆角。题目可能很多，不能真的放进一张卡片里。
 */
private class Sheet(private val scope: LazyListScope) {
    fun item(key: String, first: Boolean = false, last: Boolean = false, content: @Composable ColumnScope.() -> Unit) = scope.item(key) {
        val shape = MaterialTheme.shapes.extraLarge
        val none = CornerSize(0)
        Column(
            Modifier.fillMaxWidth().clip(
                shape.copy(
                    topStart = if (first) shape.topStart else none, topEnd = if (first) shape.topEnd else none,
                    bottomStart = if (last) shape.bottomStart else none, bottomEnd = if (last) shape.bottomEnd else none,
                ),
            ).background(MaterialTheme.colorScheme.surfaceContainerHigh)
                .padding(start = 16.dp, end = 16.dp, top = if (first) 20.dp else 0.dp, bottom = if (last) 20.dp else 12.dp),
            Arrangement.spacedBy(12.dp), content = content,
        )
    }

    /** 按天分开的题目，接在筛选下面，直到这一块结束 */
    fun rows(rows: List<FormRow>, now: Long, row: @Composable (FormRow) -> Unit) {
        if (rows.isEmpty()) return item("empty", last = true) { Empty("没有符合条件的题") }
        rows.forEachIndexed { i, r ->
            item(r.key, last = i == rows.lastIndex) {
                if (i == 0 || localTime(rows[i - 1].time).date != localTime(r.time).date) DayDivider(r.time, now)
                row(r)
            }
        }
    }
}

@Composable
fun TotalContent(
    d: TotalData, range: ChartRange, onRange: (ChartRange) -> Unit,
    rooms: List<AnchorCount>, room: String?, onRoom: (String) -> Unit, roomStat: Summary, plaza: PlazaSummary, onPlaza: () -> Unit,
    filter: FormFilter, onFilter: (FormFilter) -> Unit, tickets: List<Int>, form: Form, mode: CoinMode, gainOf: (Question, Int) -> Int,
    track: @Composable () -> Unit, detail: @Composable (Predict) -> Unit,
) {
    var opened by rememberSaveable { mutableStateOf<Long?>(null) }
    val scroll = rememberLazyListState()
    OnNearEnd(scroll, form.rows.size, form.onMore)
    val now = nowSec()
    BoardList(scroll, spacing = 0.dp) {
        val b = d.balance
        block("balance") {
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

        block("stats-title") { SectionTitle("数据统计") }
        block("mine") { MinePanel(d) }
        block("room") {
            Panel {
                Text("各直播间", style = MaterialTheme.typography.titleSmall)
                if (room == null) {
                    Hint("还没有直播间的记录")
                } else {
                    Dropdown(rooms.map { it.name to "${it.name.ifEmpty { "未知主播" }}（${it.count} 题）" }, room, onRoom)
                    SummaryStats(roomStat)
                    track()
                }
            }
        }
        block("plaza") { PlazaPanel(plaza, "查看", onPlaza) }

        block("form-title") { SectionTitle("预测表单") }
        val sheet = Sheet(this)
        sheet.item("filter", first = true) { FormHeader(filter, onFilter, rooms, tickets, form) }
        sheet.rows(form.rows, now) { r ->
            when (r) {
                is FormRow.Live -> LiveRecord(r.q, mode, gainOf)
                is FormRow.Plaza -> PredictRecord(r.p, opened == r.p.id, { opened = if (opened == r.p.id) null else r.p.id }) { detail(r.p) }
            }
        }
    }
}

/** 官方市场子模块：总成绩和我参与过的全部题目 */
@Composable
fun PlazaContent(s: PlazaSummary, list: List<Predict>, collecting: String, onReload: () -> Unit, detail: @Composable (Predict) -> Unit) {
    var type by rememberSaveable(stateSaver = enumSaver()) { mutableStateOf(PlazaRecordType.All) }
    var opened by rememberSaveable { mutableStateOf<Long?>(null) }
    val shown = list.filter {
        when (type) {
            PlazaRecordType.All -> true
            PlazaRecordType.Settled -> it.status == Status.Settled
            PlazaRecordType.Unsettled -> it.status != Status.Settled
        }
    }
    val now = nowSec()
    BoardList(rememberLazyListState(), spacing = 0.dp) {
        block("plaza") { PlazaPanel(s, "刷新", onReload) }
        block("form-title") { SectionTitle("我参与的题目") }
        val sheet = Sheet(this)
        sheet.item("filter", first = true) {
            Segments(PlazaRecordType.entries.map { it to it.label }, type) { type = it }
            Hint("共 ${shown.size} 题")
            if (collecting.isNotEmpty()) Hint(collecting, color = MaterialTheme.colorScheme.primary)
        }
        sheet.rows(shown.map { FormRow.Plaza(it) }, now) { r ->
            val p = (r as FormRow.Plaza).p
            PredictRecord(p, opened == p.id, { opened = if (opened == p.id) null else p.id }) { detail(p) }
        }
    }
}

@Composable
private fun MinePanel(d: TotalData) = Panel {
    var titles by rememberSaveable { mutableStateOf(false) }
    val s = d.all
    val title = playerTitle(s)
    Text("个人总数据", style = MaterialTheme.typography.titleSmall)
    // 称号旁有问号，会高一点，让一行里的都一样高
    Row(Modifier.fillMaxWidth().height(IntrinsicSize.Max), Arrangement.spacedBy(8.dp)) {
        val each = Modifier.weight(1f).fillMaxHeight()
        Stat(if (s.played > 0) "${s.rate}%" else "--", "胜率", each)
        Stat(title.title, "称号", each) { titles = !titles }
        Stat(factorText(s), "盈亏比", each)
    }
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
        Stat(averageText(s), "每注平均获利", Modifier.weight(1f))
        Stat("${s.decided}", "总注数", Modifier.weight(1f))
    }
    AnimatedVisibility(titles) { TitleHelp(title.title) }
    Hint("${title.comment}\n今日 ${d.today.decided} 注，押对 ${d.today.wins} 次，收益 ${fmtSigned(d.today.gain)} 硬币")
}

private fun factorText(s: Summary) = s.profitFactor?.let { if (it.isInfinite()) "没输过" else fmt2(it) } ?: "--"
private fun averageText(s: Summary) = s.average?.let { (if (it > 0) "+" else "") + fmt2(it) } ?: "--"

/** 一格数字；sign：按盈亏上色，null 不上色 */
private class Num(val label: String, val value: String, val sign: Int? = null)

/** 四个一行，小标题在上，数字在下 */
@Composable
private fun Numbers(vararg items: Num) = Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
    items.toList().chunked(4).forEach { row ->
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
            row.forEach { n ->
                Column(Modifier.weight(1f)) {
                    Hint(n.label)
                    Text(
                        n.value, color = n.sign?.let { LocalMeaning.current.signed(it, Color.Unspecified) } ?: Color.Unspecified, maxLines = 1,
                        style = MaterialTheme.typography.titleMedium,
                    )
                }
            }
        }
    }
}

/** 一批直播间题目的统计；选中的直播间和筛选出来的题都用它 */
@Composable
private fun SummaryStats(s: Summary) {
    Numbers(
        Num("题目", fmtInt(s.total.toLong())), Num("我参与", fmtInt(s.played.toLong())), Num("胜率", if (s.played > 0) "${s.rate}%" else "--"),
        Num("盈亏", fmtSigned(s.gain), s.gain),
        Num("盈亏比", factorText(s)), Num("每注平均", averageText(s), s.gain), Num("总投入", fmtInt(s.staked.toLong())), Num("每题人数", s.people?.let(::fmtCount) ?: "--"),
        Num("已开奖", fmtInt(s.decided.toLong())), Num("单注最赚", fmtSigned(s.best), s.best), Num("单注最亏", "${s.worst}", s.worst),
        Num("回报率", if (s.staked > 0) "${fmt1(s.gain * 100.0 / s.staked)}%" else "--", s.gain),
    )
    if (s.decided > 0) StakeBar(listOf(s.firstWins, s.decided - s.firstWins), labels = listOf("左边赢", "右边赢"))
    if (s.sided > 0) StakeBar(listOf(s.hotWins, s.sided - s.hotWins), labels = listOf("人多的赢", "人少的赢"))
}

@Composable
private fun PlazaPanel(s: PlazaSummary, action: String, onAction: () -> Unit) = Panel {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text("官方市场总数据", Modifier.weight(1f), style = MaterialTheme.typography.titleSmall)
        TextButton(onAction) { Text(action) }
    }
    val m = s.mine
    if (m == null) Hint(s.error.ifEmpty { "正在取…" }) else {
        Numbers(
            Num("准确率", m.accuracy?.let { "${fmtNum(it)}%" } ?: "--"), Num("累计投入", fmtNum(m.invested)), Num("累计返还", fmtNum(m.returned)),
            Num("盈亏", fmtSigned(m.profit), m.profit.compareTo(0.0)),
        )
        Hint("盈亏是近半年的")
    }
}

@Composable
private fun FormHeader(f: FormFilter, onFilter: (FormFilter) -> Unit, rooms: List<AnchorCount>, tickets: List<Int>, form: Form) {
    var more by rememberSaveable { mutableStateOf(false) }
    val sources = listOf(FormFilter() to "全部直播间和官方市场", FormFilter(plazaOnly = true) to "官方市场") +
        rooms.map { FormFilter(anchor = it.name) to "${it.name.ifEmpty { "未知主播" }}（${it.count} 题）" }
    Dropdown(sources, FormFilter(f.plazaOnly, f.anchor)) { onFilter(f.copy(plazaOnly = it.plazaOnly, anchor = it.anchor)) }
    SpanFilter(f.span) { onFilter(f.copy(span = it)) }
    Segments(Outcome.entries.map { it to it.label }, f.outcome) { onFilter(f.copy(outcome = it)) }
    AnimatedVisibility(more) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(
                f.keyword, { onFilter(f.copy(keyword = it)) }, Modifier.fillMaxWidth(), singleLine = true, shape = CircleShape,
                placeholder = { Text("题目里的字，比如「通关」") }, leadingIcon = { Icon(Icons.Search, null) },
                trailingIcon = if (f.keyword.isEmpty()) null else ({ IconAction(Icons.Close, "清除") { onFilter(f.copy(keyword = "")) } }),
            )
            Hint("进度")
            Segments(Phase.entries.map { it to it.label }, f.phase) { onFilter(f.copy(phase = it)) }
            Hint("哪边赢")
            Segments(Winner.entries.map { it to it.label }, f.winner) { onFilter(f.copy(winner = it)) }
            if (tickets.isNotEmpty() && !f.plazaOnly) {
                Hint("门票")
                Segments(listOf<Pair<Int?, String>>(null to "全部") + tickets.map { it to "$it" }, f.ticket) { onFilter(f.copy(ticket = it)) }
            }
        }
    }
    Row {
        TextButton({ more = !more }) { Text((if (more) "收起筛选" else "更多筛选") + if (f.extras > 0) "（已选 ${f.extras}）" else "") }
        if (f != FormFilter()) TextButton({ onFilter(FormFilter()) }) { Text("清除筛选") }
    }
    if (!f.plazaOnly) SummaryStats(form.live)
    if (f.anchor == null) {
        val settled = form.plaza.mapNotNull { it.profit }
        if (!f.plazaOnly) Text("官方市场", style = MaterialTheme.typography.titleSmall)
        Numbers(
            Num("参与", "${form.plaza.size}"), Num("已开奖", "${settled.size}"),
            Num("赚钱的", if (settled.isEmpty()) "--" else "${pct(settled.count { it > 0 }, settled.size)}%"),
            Num("盈亏", fmtSigned(settled.sum()), settled.sum().compareTo(0.0)),
        )
    }
}

@Composable
private fun TitleHelp(current: String) = Column(Modifier.padding(top = 8.dp), Arrangement.spacedBy(8.dp)) {
    Text("称号怎么来的", style = MaterialTheme.typography.titleSmall)
    Hint("结算不到 $TITLE_MIN_GAMES 局是「新手」，之后按盈亏比定。盈亏比 = 总共赢的 ÷ 总共输的，大于 1 就是赚：")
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
                    // 到今天结束为止：官方市场的题有今天晚些才封盘的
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
