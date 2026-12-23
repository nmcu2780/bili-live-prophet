package prophet.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import prophet.core.CoinMode
import prophet.core.Predict
import prophet.core.Question
import prophet.core.Status
import prophet.core.fmtShort

// 预测表单里的卡片：来源和时间，题目，每个选项的盈利（不管参没参与），我的结果。

/** 一个选项。gain：猜对能赚多少，不知道为 null */
private class Side(val name: String, val gain: String?, val answer: Boolean, val mine: Boolean)

/** win：我赚了还是亏了，决定描边颜色；没参与或没结果为 null */
@Composable
private fun RecordFrame(
    source: String, time: Long, title: String, sides: List<Side>, win: Boolean?, result: @Composable () -> Unit, onClick: (() -> Unit)?,
    more: @Composable ColumnScope.() -> Unit,
) {
    val colors = LocalMeaning.current
    Card(
        Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.large, colors = CardDefaults.cardColors(MaterialTheme.colorScheme.surfaceContainerLow),
        border = win?.let { BorderStroke(1.dp, (if (it) colors.up else colors.down).copy(alpha = 0.55f)) },
    ) {
        Column((if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier).padding(16.dp), Arrangement.spacedBy(8.dp)) {
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                OneLine(source, Modifier.weight(1f))
                Hint(fmtShort(time))
                result()
            }
            Text(title, style = MaterialTheme.typography.titleSmall)
            // 两个选项左右并排，更多选项两个一行
            sides.withIndex().chunked(2).forEach { row ->
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { row.forEach { (i, s) -> SideBox(s, i + 1, Modifier.weight(1f)) } }
            }
            more()
        }
    }
}

@Composable
private fun SideBox(s: Side, n: Int, modifier: Modifier) {
    val color = LocalMeaning.current.side(n)
    Column(
        modifier.clip(MaterialTheme.shapes.medium)
            .background(if (s.answer) color.copy(alpha = 0.28f) else MaterialTheme.colorScheme.surfaceContainerHighest).padding(12.dp, 8.dp),
    ) {
        OneLine((if (s.answer) "✓ " else "") + s.name)
        Text((s.gain ?: "--") + if (s.mine) " · 我选的" else "", color = color, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleSmall)
    }
}

@Composable
fun LiveRecord(q: Question, mode: CoinMode, gainOf: (Question, Int) -> Int) = RecordFrame(
    q.anchorName.ifEmpty { "未知主播" }, q.time, q.title.ifEmpty { "预言" },
    q.options.mapIndexed { i, name ->
        // 没人选的一边算不出来
        val gain = if ((q.counts?.getOrNull(i) ?: 0) > 0) "+${gainOf(q, i + 1)}" else null
        Side(name, gain, q.status == Status.Settled && q.correct == i + 1, q.mine == i + 1)
    },
    q.won,
    result = {
        val gain = q.gain
        when {
            q.mine > 0 && gain != null -> Signed(gain)
            !q.status.final -> Hint(q.status.label)
            q.mine == 0 -> Hint("未参与")
            else -> Hint(if (q.status == Status.Cancelled) q.status.label else "未公布")
        }
    },
    onClick = null,
) {
    Hint("门票 ${q.ticket}，猜对赚的硬币" + if (q.status == Status.Settled && q.correct == 0) "；答案未公布" else "")
    QuestionStake(q, mode)
}

/** 点开是详情和投注 */
@Composable
fun PredictRecord(p: Predict, open: Boolean, onClick: () -> Unit, detail: @Composable () -> Unit) = RecordFrame(
    "官方市场", p.time, p.title,
    p.options.map { o -> Side(o.name, o.gainPer100?.let { "约 +$it" }, o.answer, p.bets.any { it.name == o.name }) },
    p.profit?.takeIf { it != 0.0 }?.let { it > 0 },
    result = {
        val profit = p.profit
        if (p.bets.isNotEmpty() && profit != null) Signed(profit) else Hint(if (p.status != Status.Settled) p.status.label else "未参与")
    },
    onClick = onClick,
) {
    Hint(
        listOfNotNull(
            "每投 100 币，猜对大约净赚".takeIf { p.options.any { it.percent != null } }, "奖池 ${p.pool}".takeIf { p.pool.isNotEmpty() },
            when {
                p.bets.isNotEmpty() && p.profit == null -> "我参与了，开奖后结算"
                p.status == Status.Settled -> "已开奖"
                else -> "${fmtShort(p.time)} 封盘"
            },
        ).joinToString(" · "),
    )
    AnimatedVisibility(open) { detail() }
}
