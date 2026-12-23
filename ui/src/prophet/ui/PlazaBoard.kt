package prophet.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.LoadingIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import prophet.core.MarketException
import prophet.core.bilibili.PlazaMine
import prophet.core.bilibili.PlazaRecord
import prophet.core.bilibili.PlazaRecordType
import prophet.core.bilibili.PlazaState
import prophet.core.fmtNum
import prophet.core.fmtShort

/** 预测市场的总成绩；两个都没有就是正在取 */
class PlazaSummary(val mine: PlazaMine? = null, val error: String = "")

/** 总数据里的那一块 */
@Composable
fun PlazaPanel(s: PlazaSummary, onOpen: () -> Unit) = Panel(Modifier.clip(MaterialTheme.shapes.extraLarge).clickable(onClickLabel = "看我参与的预测", onClick = onOpen)) {
    val m = s.mine
    if (m == null) {
        Hint(s.error.ifEmpty { "正在取…" })
        return@Panel
    }
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
        Hint("近半年盈亏")
        Signed(m.profit)
        Hint("准确率 ${m.accuracy?.let { "${fmtNum(it)}%" } ?: "--"}", Modifier.padding(start = 6.dp))
    }
    Hint("累计投入 ${fmtNum(m.invested)} · 累计返还 ${fmtNum(m.returned)} · 点开看我参与的预测")
}

/** attempt 变了就重新取 */
@Composable
internal fun PlazaBoard(graph: Graph, summary: PlazaSummary, account: Long, attempt: Int, onReload: () -> Unit) {
    if (account == 0L) return Empty("登录 B 站后才能看预测市场的数据")
    var type by rememberSaveable(stateSaver = enumSaver()) { mutableStateOf(PlazaRecordType.All) }
    val scope = rememberCoroutineScope()
    var list by remember(account, type, attempt) { mutableStateOf(emptyList<PlazaRecord>()) }
    var page by remember(account, type, attempt) { mutableIntStateOf(0) }
    var more by remember(account, type, attempt) { mutableStateOf(true) }
    var loading by remember(account, type, attempt) { mutableStateOf(false) }
    var error by remember(account, type, attempt) { mutableStateOf("") }

    suspend fun load() {
        if (loading || !more) return
        loading = true
        error = ""
        try {
            val next = graph.plaza.records(type, page + 1)
            page++
            list = (list + next.list).distinctBy { it.id }
            more = next.list.isNotEmpty() && page * PAGE < next.total
        } catch (e: MarketException) {
            error = e.message.orEmpty()
        } finally {
            loading = false
        }
    }
    LaunchedEffect(account, type, attempt) { load() }
    PlazaBoardContent(
        summary, type, list, loading, error, onType = { type = it }, onReload = onReload,
        onMore = { if (error.isEmpty()) scope.launch { load() } }, onRetry = { scope.launch { load() } },
        detail = { PredictDetail(graph, it.id) {} },
    )
}

private const val PAGE = 20

@Composable
fun PlazaBoardContent(
    s: PlazaSummary, type: PlazaRecordType, list: List<PlazaRecord>, loading: Boolean, error: String,
    onType: (PlazaRecordType) -> Unit, onReload: () -> Unit, onMore: () -> Unit, onRetry: () -> Unit, detail: @Composable (PlazaRecord) -> Unit,
) {
    var opened by rememberSaveable { mutableStateOf<Long?>(null) }
    val scroll = rememberLazyListState()
    OnNearEnd(scroll, list.size, onMore)
    BoardList(scroll) {
        item("summary") {
            val m = s.mine
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
                    Stat(m?.accuracy?.let { "${fmtNum(it)}%" } ?: "--", "准确率", Modifier.weight(1f))
                    Stat(m?.let { fmtNum(it.invested) } ?: "--", "累计投入", Modifier.weight(1f))
                    Stat(m?.let { fmtNum(it.returned) } ?: "--", "累计返还", Modifier.weight(1f))
                }
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    if (m != null) {
                        Hint("近半年盈亏")
                        Signed(m.profit)
                        Hint("账户余额 ${m.balance?.let(::fmtNum) ?: "--"}", Modifier.weight(1f))
                    } else {
                        Hint(s.error.ifEmpty { "正在取…" }, Modifier.weight(1f))
                    }
                    TextButton(onReload) { Text("刷新") }
                }
            }
        }
        item("filter") {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                SectionTitle("我参与的预测")
                Segments(PlazaRecordType.entries.map { it to it.label }, type, onSelect = onType)
            }
        }
        items(list, { it.id }) { r -> RecordRow(r, opened == r.id, { opened = if (opened == r.id) null else r.id }) { detail(r) } }
        item("end") {
            Column(Modifier.fillMaxWidth().padding(8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterHorizontally) {
                when {
                    loading -> LoadingIndicator()
                    error.isNotEmpty() -> {
                        Hint(error, color = MaterialTheme.colorScheme.error)
                        FilledTonalButton(onRetry) { Text("重试") }
                    }
                    list.isEmpty() -> Empty("还没有参与过预测，可以在「市场 › 官方市场」里参与")
                }
            }
        }
    }
}

@Composable
private fun RecordRow(r: PlazaRecord, open: Boolean, onClick: () -> Unit, detail: @Composable () -> Unit) = Card(
    Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.extraLarge,
    colors = CardDefaults.cardColors(MaterialTheme.colorScheme.surfaceContainerHigh),
) {
    Column(Modifier.clickable(onClickLabel = if (open) "收起" else "展开", onClick = onClick).padding(20.dp), Arrangement.spacedBy(8.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(r.title, Modifier.weight(1f), style = MaterialTheme.typography.titleSmall)
            r.profit?.let { Signed(it) } ?: Hint(r.state.label)
        }
        r.options.forEach { (name, profit) ->
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Hint("我选 $name", Modifier.weight(1f))
                // 只选了一个时和总计一样，不重复写
                if (profit != null && r.options.size > 1) Signed(profit)
            }
        }
        Hint(
            listOfNotNull(
                "奖池 ${r.pool}".takeIf { r.pool.isNotEmpty() },
                "${fmtShort(r.time)} ${if (r.state == PlazaState.Settled) "开奖" else "封盘"}".takeIf { r.time > 0 },
            ).joinToString(" · "),
        )
    }
    AnimatedVisibility(open) { detail() }
}
