package prophet.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import prophet.core.PvzOutcome
import prophet.core.PvzRates
import prophet.core.PvzSession
import prophet.core.PvzSnap
import prophet.core.fmt1
import prophet.core.fmtInt
import prophet.core.fmtShort
import prophet.core.pvzLevelUrl
import prophet.core.pvzSessions

/** PvZ 插件的关卡记录；从预言页的关卡卡片和设置里进来 */
@Composable
fun LevelPane(graph: Graph, onBack: () -> Unit) = Column(Modifier.fillMaxSize()) {
    val version by graph.repo.version.collectAsStateWithLifecycle()
    BackRow("PvZ 关卡记录", onBack)
    LevelBoard(graph, version)
}

@Composable
internal fun LevelBoard(graph: Graph, version: Long) {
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
            item { Empty("还没有关卡记录：给直播间打开 PvZ 插件，再在预言页填关卡号") }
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
