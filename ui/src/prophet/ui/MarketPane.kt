package prophet.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.LoadingIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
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
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import coil3.compose.AsyncImage
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import prophet.core.CoinMode
import prophet.core.LiveEntry
import prophet.core.LiveMarket
import prophet.core.LiveMarketState
import prophet.core.LiveRoom
import prophet.core.MarketException
import prophet.core.Question
import prophet.core.Status
import prophet.core.bilibili.BiliPlaza
import prophet.core.bilibili.PlazaCard
import prophet.core.bilibili.PlazaDetail
import prophet.core.bilibili.PlazaOption
import prophet.core.bilibili.PlazaOrder
import prophet.core.bilibili.PlazaPredict
import prophet.core.bilibili.PlazaState
import prophet.core.bilibili.PlazaTag
import prophet.core.bilibili.PlazaTopic
import prophet.core.bilibili.biliBrowserLink
import prophet.core.bilibili.biliLiveLink
import prophet.core.fmt1
import prophet.core.fmtClock
import prophet.core.fmtCount

enum class MarketTab(val label: String) { Live("直播市场"), Official("官方市场") }

/** onProphet：已经切到选中的直播间，去预言页；onLeave：要跳到 B 站 App 了 */
@Composable
fun MarketPane(graph: Graph, onProphet: () -> Unit, onLeave: () -> Unit = {}) {
    var tab by rememberSaveable(stateSaver = enumSaver()) { mutableStateOf(MarketTab.Live) }
    Column(Modifier.fillMaxSize()) {
        Segments(MarketTab.entries.map { it to it.label }, tab, Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) { tab = it }
        when (tab) {
            MarketTab.Live -> LivePane(graph, onProphet, onLeave)
            MarketTab.Official -> OfficialPane(graph, onLeave)
        }
    }
}

/** 按显示大小取缩略图，省流量和内存 */
private fun thumb(url: String, w: Int, h: Int) = if (url.isEmpty()) null else "${url.replaceFirst("http://", "https://")}@${w}w_${h}h_1c.webp"

@Composable
private fun Picture(url: String, w: Int, h: Int, label: String?, modifier: Modifier) =
    AsyncImage(thumb(url, w, h), label, modifier.background(MaterialTheme.colorScheme.surfaceContainerHighest), contentScale = ContentScale.Crop)

// ---------- 直播市场 ----------

@Composable
private fun LivePane(graph: Graph, onProphet: () -> Unit, onLeave: () -> Unit) {
    var input by rememberSaveable { mutableStateOf("") }
    // 正在看这个词的搜索结果；空着就是普通列表
    var keyword by rememberSaveable { mutableStateOf("") }
    val live = remember(keyword) { if (keyword.isEmpty()) graph.liveMarket else LiveMarket(graph.market, graph.repo, keyword) }
    val state by live.state.collectAsStateWithLifecycle()
    val engine by graph.engine.state.collectAsStateWithLifecycle()
    val settings by graph.engine.settings.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(engine.account, live) {
        if (engine.account == 0L) return@LaunchedEffect
        // 离开这一页就停；回来时接着更新已经找到的
        lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            if (live.state.value.scanned == 0) live.scan(restart = true)
            while (true) {
                delay(20_000)
                live.refresh()
            }
        }
    }
    if (engine.account == 0L) return Empty("登录 B 站后才能查直播间的预言")
    LiveMarketContent(
        state, settings.coinMode, input, searching = keyword.isNotEmpty(),
        onInput = {
            input = it
            if (it.isBlank()) keyword = ""
        },
        onSearch = { keyword = input.trim() },
        onScan = { restart -> scope.launch { live.scan(restart) } },
        onEnter = {
            graph.scope.launch { graph.engine.openRoom(it.room) }
            graph.platform.open(biliLiveLink(it.room.roomId), "https://live.bilibili.com/${it.room.roomId}")
            onLeave()
        },
        onProphet = {
            graph.scope.launch { graph.engine.openRoom(it.room) }
            onProphet()
        },
    )
}

@Composable
fun LiveMarketContent(
    state: LiveMarketState, mode: CoinMode, input: String, searching: Boolean, onInput: (String) -> Unit, onSearch: () -> Unit, onScan: (restart: Boolean) -> Unit, onEnter: (LiveRoom) -> Unit, onProphet: (LiveRoom) -> Unit,
) {
    val now by produceState(nowSec()) {
        while (true) {
            delay(1000)
            value = nowSec()
        }
    }
    val focus = LocalFocusManager.current
    // 还没按搜索时，先在已经找到的里面筛
    val filtering = !searching && input.isNotBlank()
    val entries = if (filtering) state.entries.filter { it.live.matches(input) } else state.entries
    fun search() {
        focus.clearFocus()
        if (input.isNotBlank()) onSearch()
    }
    LazyColumn(
        Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp, 4.dp, 16.dp, 24.dp), verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item("search") {
            OutlinedTextField(
                input, onInput, Modifier.fillMaxWidth(), singleLine = true, shape = CircleShape,
                placeholder = { Text("主播名、标题、房间号或标签") }, leadingIcon = { Icon(Icons.Search, null) },
                trailingIcon = if (input.isEmpty()) null else ({ IconAction(Icons.Close, "清除") { onInput("") } }),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search), keyboardActions = KeyboardActions(onSearch = { search() }),
            )
        }
        if (filtering) item("search-all") {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Hint("已经找到的里面有 ${entries.size} 个符合", Modifier.weight(1f))
                FilledTonalButton(::search) { Text("搜索全部直播间") }
            }
        } else item("status") {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Hint(
                    (if (state.scanning) "正在查找，" else "") + (if (searching) "搜到 ${state.scanned} 个直播间，${state.entries.size} 个在预言" else "查了 ${state.scanned} 个直播间，找到 ${state.entries.size} 个在预言"),
                    Modifier.weight(1f),
                )
                if (state.scanning) LoadingIndicator(Modifier.size(40.dp)) else TextButton({ onScan(true) }) { Text("重新找") }
            }
            if (state.message.isNotEmpty()) Hint(state.message, color = MaterialTheme.colorScheme.error)
        }
        items(entries, { it.live.room.roomId }) { LiveCard(it, mode, now, onEnter, onProphet, Modifier.animateItem()) }
        if (entries.isEmpty() && !state.scanning) item("empty") { Empty(if (filtering) "已经找到的里面没有符合的" else "这批直播间里没有正在进行的预言") }
        if (state.idle.isNotEmpty() && !filtering) {
            item("idle") { SectionTitle("没有在预言的") }
            items(state.idle, { "idle:${it.room.roomId}" }) { IdleCard(it, onEnter, onProphet) }
        }
        if (!state.scanning && state.scanned > 0 && !filtering) item("more") {
            Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
                FilledTonalButton({ onScan(false) }) { Text("继续找下一批") }
                if (!searching) Hint("B 站没有预言直播间的列表，只能按热度一个个查", Modifier.padding(top = 8.dp))
            }
        }
    }
}

@Composable
private fun LiveCard(
    e: LiveEntry, mode: CoinMode, now: Long, onEnter: (LiveRoom) -> Unit, onProphet: (LiveRoom) -> Unit, modifier: Modifier,
) {
    val live = e.live
    Card(
        modifier.fillMaxWidth(), shape = MaterialTheme.shapes.extraLarge,
        colors = CardDefaults.cardColors(MaterialTheme.colorScheme.surfaceContainerHigh),
    ) {
        Box(Modifier.clickable(onClickLabel = "进直播间") { onEnter(live) }) {
            Picture(live.cover, 672, 378, "直播封面：${live.title}", Modifier.fillMaxWidth().aspectRatio(16f / 9))
            Row(Modifier.fillMaxWidth().align(Alignment.BottomStart).padding(10.dp), Arrangement.SpaceBetween) {
                Badge(live.area)
                Badge("人气 ${fmtCount(live.online)}")
            }
        }
        Column(Modifier.padding(16.dp), Arrangement.spacedBy(12.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                Picture(live.face, 96, 96, null, Modifier.size(44.dp).clip(CircleShape))
                Column(Modifier.weight(1f)) {
                    Text(live.room.anchorName, style = MaterialTheme.typography.titleMediumEmphasized, maxLines = 1)
                    OneLine(live.title)
                }
            }
            e.questions.forEach { MarketQuestion(it, mode, now) }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button({ onEnter(live) }, Modifier.weight(1f)) { Text("进直播间") }
                FilledTonalButton({ onProphet(live) }, Modifier.weight(1f)) { Text("看预言") }
            }
        }
    }
}

@Composable
private fun IdleCard(live: LiveRoom, onEnter: (LiveRoom) -> Unit, onProphet: (LiveRoom) -> Unit) = Card(
    { onEnter(live) }, Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.large,
    colors = CardDefaults.cardColors(MaterialTheme.colorScheme.surfaceContainerHigh),
) {
    Row(Modifier.padding(start = 16.dp, top = 8.dp, bottom = 8.dp, end = 4.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        Picture(live.face, 96, 96, null, Modifier.size(40.dp).clip(CircleShape))
        Column(Modifier.weight(1f)) {
            OneLine(live.room.anchorName)
            Hint(listOf(live.title, live.area).filter { it.isNotEmpty() }.joinToString(" · "))
        }
        TextButton({ onProphet(live) }) { Text("看预言") }
    }
}

@Composable
private fun Badge(text: String) {
    if (text.isEmpty()) return
    // 压在封面上，深色底保证看得清
    Text(
        text, Modifier.clip(CircleShape).background(Color.Black.copy(alpha = 0.6f)).padding(horizontal = 10.dp, vertical = 4.dp),
        color = Color.White, style = MaterialTheme.typography.labelMedium,
    )
}

@Composable
private fun MarketQuestion(q: Question, mode: CoinMode, now: Long) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(q.title, Modifier.weight(1f), style = MaterialTheme.typography.titleSmall)
            val left = if (q.status == Status.Open) fmtClock(q.closeAt - now) else ""
            Text(
                left.ifEmpty { if (q.status == Status.Open) "已截止" else q.status.label }, style = MaterialTheme.typography.titleSmall,
                color = if (left.isEmpty()) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.primary,
            )
        }
        Hint("${q.options.joinToString(" / ")} · 门票 ${q.ticket}" + if (q.mine > 0) " · 我选 ${q.option(q.mine)}" else "")
        QuestionStake(q, mode)
    }
}

// ---------- 官方市场 ----------

/** 当前浏览的列表：条件一变就从第一页重来 */
private data class PlazaQuery(val tag: Int, val state: PlazaState, val order: PlazaOrder, val topic: PlazaTopic?)

@Composable
internal fun OfficialPane(graph: Graph, onLeave: () -> Unit) {
    val plaza = graph.plaza
    val scope = rememberCoroutineScope()
    var tags by remember { mutableStateOf(listOf(PlazaTag(0, "全部"))) }
    var query by remember { mutableStateOf(PlazaQuery(0, PlazaState.Open, PlazaOrder.Hot, null)) }
    var cards by remember(query) { mutableStateOf(emptyList<PlazaCard>()) }
    var page by remember(query) { mutableStateOf(0) }
    var more by remember(query) { mutableStateOf(true) }
    var loading by remember(query) { mutableStateOf(false) }
    var error by remember(query) { mutableStateOf("") }

    fun load() {
        if (loading || !more) return
        loading = true
        error = ""
        val q = query
        scope.launch {
            try {
                val next = if (q.topic != null) plaza.topic(q.topic.id, q.state, page + 1, cards) else plaza.list(q.tag, q.state, q.order, page + 1, cards)
                // 等待期间换了条件，这份结果就不要了
                if (q != query) return@launch
                cards = (cards + next.cards).distinctBy { it::class to it.id }
                more = next.more && next.cards.isNotEmpty()
                page++
            } catch (e: MarketException) {
                if (q == query) error = e.message.orEmpty()
            } finally {
                if (q == query) loading = false
            }
        }
    }
    LaunchedEffect(Unit) {
        try {
            tags = plaza.tags().ifEmpty { tags }
        } catch (_: MarketException) {
            // 分类取不到时只剩「全部」，列表照常能看
        }
    }
    LaunchedEffect(query) { load() }
    OfficialContent(
        tags, query.tag, query.state, query.order, query.topic, cards, loading, error,
        onTag = { query = query.copy(tag = it) },
        // 封了盘就没有「即将封盘」
        onState = { s -> query = query.copy(state = s, order = if (query.order == PlazaOrder.Closing && s > PlazaState.Open) PlazaOrder.Hot else query.order) },
        onOrder = { query = query.copy(order = it) },
        onTopic = { query = query.copy(topic = it, state = PlazaState.All) },
        detail = { PredictDetail(graph, it.id, onLeave) },
        onMore = { if (error.isEmpty()) load() },
        onRetry = ::load,
    )
}

@Composable
fun OfficialContent(
    tags: List<PlazaTag>, tag: Int, state: PlazaState, order: PlazaOrder, topic: PlazaTopic?, cards: List<PlazaCard>, loading: Boolean, error: String,
    onTag: (Int) -> Unit, onState: (PlazaState) -> Unit, onOrder: (PlazaOrder) -> Unit, onTopic: (PlazaTopic?) -> Unit,
    detail: @Composable (PlazaPredict) -> Unit, onMore: () -> Unit, onRetry: () -> Unit,
) {
    // 一次只展开一道
    var opened by rememberSaveable { mutableStateOf<Long?>(null) }
    val scroll = rememberLazyListState()
    val nearEnd by remember { derivedStateOf { scroll.layoutInfo.run { (visibleItemsInfo.lastOrNull()?.index ?: 0) >= totalItemsCount - 4 } } }
    LaunchedEffect(nearEnd, cards.size) { if (nearEnd && cards.isNotEmpty()) onMore() }
    LazyColumn(
        Modifier.fillMaxSize(), scroll, PaddingValues(16.dp, 4.dp, 16.dp, 24.dp), verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item("filters") {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (topic != null) {
                    TextButton({ onTopic(null) }) { Text("‹ 返回全部预测") }
                    TopicCard(topic) {}
                } else {
                    Segments(tags.map { it.id to it.name }, tag, onSelect = onTag)
                }
                Segments(PlazaState.entries.map { it to it.label }, state, onSelect = onState)
                if (topic == null) {
                    val orders = PlazaOrder.entries.filter { it != PlazaOrder.Closing || state <= PlazaState.Open }
                    Segments(orders.map { it to it.label }, order, onSelect = onOrder)
                }
            }
        }
        items(cards, { "${it::class.simpleName}${it.id}" }) {
            when (it) {
                is PlazaTopic -> TopicCard(it) { onTopic(it) }
                is PlazaPredict -> PredictCard(it, opened == it.id, { opened = if (opened == it.id) null else it.id }) { detail(it) }
            }
        }
        item("end") {
            Column(Modifier.fillMaxWidth().padding(8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterHorizontally) {
                when {
                    loading -> LoadingIndicator()
                    error.isNotEmpty() -> {
                        Hint(error, color = MaterialTheme.colorScheme.error)
                        FilledTonalButton(onRetry) { Text("重试") }
                    }
                    cards.isEmpty() -> Empty("没有符合条件的预测")
                    else -> Hint("点一道预测展开，选好选项和硬币就能参与")
                }
            }
        }
    }
}

@Composable
private fun TopicCard(t: PlazaTopic, onClick: () -> Unit) = Card(
    onClick, Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.extraLarge,
    colors = CardDefaults.cardColors(MaterialTheme.colorScheme.secondaryContainer),
) {
    if (t.banner.isNotEmpty()) Picture(t.banner, 672, 240, null, Modifier.fillMaxWidth().aspectRatio(2.8f))
    Column(Modifier.padding(16.dp), Arrangement.spacedBy(4.dp)) {
        Text("专题 · ${t.title}", style = MaterialTheme.typography.titleMediumEmphasized)
        if (t.description.isNotEmpty()) Hint(t.description)
        Hint(t.note)
    }
}

/** 点开就在卡片里展开详情和投注，不用弹窗（悬浮窗里弹不出来） */
@Composable
private fun PredictCard(p: PlazaPredict, open: Boolean, onClick: () -> Unit, detail: @Composable () -> Unit) = Card(
    Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.extraLarge,
    colors = CardDefaults.cardColors(MaterialTheme.colorScheme.surfaceContainerHigh),
) {
    Column(Modifier.clickable(onClickLabel = if (open) "收起" else "展开", onClick = onClick).padding(16.dp), Arrangement.spacedBy(10.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(p.title, Modifier.weight(1f), style = MaterialTheme.typography.titleMediumEmphasized)
            Text(
                p.state.label, style = MaterialTheme.typography.labelLarge,
                color = if (p.state == PlazaState.Open) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        if (!open) p.options.forEachIndexed { i, o -> OptionBar(o, i, selected = false, onClick = null) }
        Hint(p.note)
    }
    AnimatedVisibility(open) { detail() }
}

@Composable
private fun OptionBar(o: PlazaOption, i: Int, selected: Boolean, onClick: (() -> Unit)?) {
    val color = LocalMeaning.current.side(i + 1)
    val shape = MaterialTheme.shapes.medium
    Box(
        Modifier.fillMaxWidth().height(if (onClick == null) 40.dp else 52.dp).clip(shape).background(MaterialTheme.colorScheme.surfaceContainerHighest)
            .then(if (selected) Modifier.border(2.dp, color, shape) else Modifier)
            .then(if (onClick != null) Modifier.selectable(selected, role = Role.RadioButton, onClick = onClick) else Modifier),
    ) {
        Box(Modifier.fillMaxHeight().fillMaxWidth(o.percent.coerceIn(0, 100) / 100f).background(color.copy(alpha = if (selected) 0.45f else 0.28f)))
        Row(Modifier.fillMaxSize().padding(horizontal = 14.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            OneLine(o.name + if (o.answer) "  ✓ 答案" else "", Modifier.weight(1f))
            Text("${o.percent}%", color = color, fontWeight = FontWeight.Bold)
        }
    }
}

/** 展开的那道预测：取详情、估收益、投注 */
@Composable
internal fun PredictDetail(graph: Graph, id: Long, onLeave: () -> Unit) {
    val plaza = graph.plaza
    var detail by remember { mutableStateOf<PlazaDetail?>(null) }
    var option by remember { mutableStateOf<Int?>(null) }
    var coins by remember { mutableStateOf("10") }
    var estimate by remember { mutableStateOf<Double?>(null) }
    var confirming by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf("") }

    suspend fun reload() {
        try {
            detail = plaza.detail(id)
        } catch (e: MarketException) {
            message = listOf(message, "取详情失败：${e.message}").filter { it.isNotEmpty() }.joinToString("\n")
        }
    }
    LaunchedEffect(Unit) { reload() }
    val amount = coins.toIntOrNull() ?: 0
    LaunchedEffect(option, amount) {
        estimate = null
        val o = option
        if (o == null || amount !in 1..BiliPlaza.MAX_COINS) return@LaunchedEffect
        // 等手停下来再问
        delay(300)
        estimate = try {
            plaza.estimate(id, o, amount)
        } catch (_: MarketException) {
            null
        }
    }
    PredictDetailContent(
        detail, option, coins, estimate, confirming, busy, message,
        onOption = {
            option = it
            confirming = false
        },
        onCoins = {
            coins = it
            confirming = false
        },
        onConfirming = { confirming = it },
        onBet = {
            val o = option
            if (o != null && !busy) {
                busy = true
                message = ""
                // 收起或离开也要把这一注做完
                graph.scope.launch {
                    message = try {
                        plaza.bet(id, o, amount)
                        "已投 $amount 硬币，等待开奖"
                    } catch (e: MarketException) {
                        // 没有错误码是网络问题：请求可能已经到了，不能让人直接重投
                        if (e.code == null) "没收到结果，不确定投没投成，先看下面「我的预测」再决定：${e.message}" else "没投成：${e.message}"
                    }
                    confirming = false
                    reload()
                    busy = false
                    graph.engine.refresh()
                }
            }
        },
        onApp = {
            val url = BiliPlaza.url(id)
            graph.platform.open(biliBrowserLink(url), url)
            onLeave()
        },
    )
}

@Composable
fun PredictDetailContent(
    detail: PlazaDetail?, option: Int?, coins: String, estimate: Double?, confirming: Boolean, busy: Boolean, message: String,
    onOption: (Int) -> Unit, onCoins: (String) -> Unit, onConfirming: (Boolean) -> Unit, onBet: () -> Unit, onApp: () -> Unit,
) = Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 16.dp), Arrangement.spacedBy(12.dp)) {
    val d = detail
    if (d == null) {
        if (message.isEmpty()) Box(Modifier.fillMaxWidth(), Alignment.Center) { LoadingIndicator() }
    } else {
        val betting = d.state == PlazaState.Open
        d.options.forEachIndexed { i, o -> OptionBar(o, i, option == o.index, if (betting && !busy) ({ onOption(o.index) }) else null) }
        Hint(
            listOfNotNull(
                "奖池 ${d.pool} 硬币".takeIf { d.pool.isNotEmpty() }, "${d.people} 人参与".takeIf { d.people.isNotEmpty() },
                "${d.closeText} 封盘".takeIf { d.closeText.isNotEmpty() }, d.settleText.ifEmpty { null },
            ).joinToString(" · "),
        )
        if (betting) {
            val amount = coins.toIntOrNull() ?: 0
            val limit = minOf(BiliPlaza.MAX_COINS, d.balance.toInt())
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                OutlinedTextField(
                    coins, { v -> onCoins(v.filter(Char::isDigit).take(4)) }, Modifier.weight(1f), enabled = !busy, singleLine = true,
                    label = { Text("投入硬币") }, isError = amount > limit,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Done),
                )
                Segments(listOf(10, 50, 100).map { it to "$it" }, amount) { if (!busy) onCoins("$it") }
            }
            Hint(
                if (amount > limit) "最多能投 $limit" else "余额 ${fmt1(d.balance)} · 每个选项最多 ${BiliPlaza.MAX_COINS}",
                color = if (amount > limit) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
            )
            val name = d.options.find { it.index == option }?.name
            if (confirming && name != null) {
                Text("押「$name」，投 $amount 硬币，投了不能撤回", style = MaterialTheme.typography.titleSmall)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    TextButton({ onConfirming(false) }, Modifier.weight(1f), enabled = !busy) { Text("再想想") }
                    Button(onBet, Modifier.weight(1f), enabled = !busy) { Text(if (busy) "正在提交…" else "确认投入") }
                }
            } else {
                Hint(
                    when {
                        name == null -> "先选一个选项"
                        estimate == null -> "猜对预计拿到 --"
                        else -> "猜对预计拿到 ${fmt1(estimate)} 硬币（含本金，开奖前会变）"
                    },
                )
                Button({ onConfirming(true) }, Modifier.fillMaxWidth(), enabled = name != null && amount in 1..limit && !busy) { Text("参与预测") }
            }
        }
        if (d.bets.isNotEmpty()) {
            Text("我的预测", style = MaterialTheme.typography.titleSmall)
            d.bets.forEach { b ->
                Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) {
                    Hint("${d.options.find { it.index == b.option }?.name.orEmpty()} · 投 ${b.coins} 硬币", Modifier.weight(1f))
                    val gain = b.gain
                    if (gain == null) Hint("开奖后结算") else Signed(gain)
                }
            }
        }
    }
    if (message.isNotEmpty()) Text(message, style = MaterialTheme.typography.bodyMedium)
    TextButton(onApp) { Text("在 B 站 App 里看评论和规则") }
}
