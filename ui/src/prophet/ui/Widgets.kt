package prophet.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.ButtonGroupDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.ToggleButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import prophet.core.CoinMode
import prophet.core.Question
import prophet.core.dayLabel
import prophet.core.fmtSigned
import prophet.core.fmtStake
import prophet.core.pct

@Composable
fun IconAction(icon: ImageVector, label: String, onClick: () -> Unit) {
    IconButton(onClick) { Icon(icon, label) }
}

@Composable
fun Hint(text: String, modifier: Modifier = Modifier, color: Color = MaterialTheme.colorScheme.onSurfaceVariant) {
    Text(text, modifier, color = color, style = MaterialTheme.typography.bodySmall)
}

@Composable
fun SectionTitle(text: String, modifier: Modifier = Modifier) {
    Text(text, modifier.padding(top = 12.dp), style = MaterialTheme.typography.titleMediumEmphasized)
}

@Composable
fun Empty(text: String) {
    Box(Modifier.fillMaxWidth().padding(vertical = 32.dp), Alignment.Center) { Hint(text) }
}

/** 单选：一排相连的按钮，放不下时可以横向滚动 */
@Composable
fun <T> Segments(options: List<Pair<T, String>>, selected: T, modifier: Modifier = Modifier, onSelect: (T) -> Unit) {
    Row(
        modifier.horizontalScroll(rememberScrollState()),
        horizontalArrangement = Arrangement.spacedBy(ButtonGroupDefaults.ConnectedSpaceBetween),
    ) {
        options.forEachIndexed { i, (value, label) ->
            ToggleButton(
                checked = value == selected,
                onCheckedChange = { onSelect(value) },
                modifier = Modifier.semantics { role = Role.RadioButton },
                shapes = when (i) {
                    0 -> ButtonGroupDefaults.connectedLeadingButtonShapes()
                    options.lastIndex -> ButtonGroupDefaults.connectedTrailingButtonShapes()
                    else -> ButtonGroupDefaults.connectedMiddleButtonShapes()
                },
            ) { Text(label, maxLines = 1) }
        }
    }
}

@Composable
fun SwitchRow(title: String, summary: String, checked: Boolean, enabled: Boolean = true, onChange: (Boolean) -> Unit) {
    Row(
        Modifier.fillMaxWidth().toggleable(checked, enabled, Role.Switch, onValueChange = onChange).padding(vertical = 8.dp),
        Arrangement.spacedBy(16.dp),
        Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.bodyLarge)
            Hint(summary)
        }
        Switch(checked, onCheckedChange = null, enabled = enabled)
    }
}

/**
 * 数量条：上面一行是各部分的数字和占比，下面按比例分段。投注人数、左胜 / 右胜、押对 / 押错都用它。
 * 两部分时数字分列两端，更多部分时依次排开。
 */
@Composable
fun StakeBar(values: List<Int>, texts: List<String> = values.map { "$it" }, labels: List<String>? = null) {
    val total = values.sum()
    val shares = values.map { if (total == 0) 100 / values.size else pct(it, total) }
    val colors = LocalMeaning.current
    Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(6.dp)) {
        Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) {
            values.indices.forEach { i ->
                val number: @Composable () -> Unit = {
                    Text(
                        texts[i], color = colors.side(i + 1), fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleSmall,
                    )
                }
                val note: @Composable (List<String>) -> Unit = { Hint(it.joinToString(" ")) }
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
                    if (values.size == 2 && i == 1) {
                        note(listOf("${shares[i]}%"))
                        number()
                        labels?.let { note(listOf(it[i])) }
                    } else {
                        labels?.let { note(listOf(it[i])) }
                        number()
                        note(listOf("${shares[i]}%"))
                    }
                }
            }
        }
        Row(Modifier.fillMaxWidth().height(8.dp), Arrangement.spacedBy(3.dp)) {
            shares.forEachIndexed { i, share ->
                if (share > 0) Spacer(Modifier.weight(share.toFloat()).height(8.dp).clip(CircleShape).background(colors.side(i + 1)))
            }
        }
    }
}

@Composable
fun QuestionStake(q: Question, mode: CoinMode) {
    val counts = q.counts ?: return
    StakeBar(counts, counts.map { fmtStake(it, q.ticket, mode) })
}

@Composable
fun Signed(n: Int, modifier: Modifier = Modifier, suffix: String = "") {
    Text(
        fmtSigned(n) + suffix, modifier,
        color = LocalMeaning.current.signed(n, MaterialTheme.colorScheme.onSurfaceVariant), fontWeight = FontWeight.Bold,
    )
}

@Composable
fun Signed(v: Double, modifier: Modifier = Modifier, suffix: String = "") {
    Text(
        fmtSigned(v) + suffix, modifier,
        color = LocalMeaning.current.signed(v.compareTo(0.0), MaterialTheme.colorScheme.onSurfaceVariant), fontWeight = FontWeight.Bold,
    )
}

/** 子页面的标题栏 */
@Composable
fun BackRow(title: String, onBack: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(start = 4.dp, end = 16.dp), Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
        IconAction(Icons.Back, "返回", onBack)
        Text(title, style = MaterialTheme.typography.titleMediumEmphasized, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** 按天分隔 */
@Composable
fun DayDivider(time: Long, now: Long) {
    Text(
        dayLabel(time, now), Modifier.padding(top = 8.dp),
        color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelLarge,
    )
}

/**
 * 下拉选择：点开在原地展开一个可以滚动的列表。不用系统的弹出菜单，悬浮窗里弹不出来。
 */
@Composable
fun <T> Dropdown(options: List<Pair<T, String>>, selected: T, onSelect: (T) -> Unit) {
    var open by rememberSaveable { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().clip(MaterialTheme.shapes.large).background(MaterialTheme.colorScheme.surfaceContainerHighest)) {
        Row(
            Modifier.fillMaxWidth().clickable(role = Role.DropdownList, onClickLabel = if (open) "收起" else "展开") { open = !open }.padding(16.dp, 12.dp),
            Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
        ) {
            OneLine(options.find { it.first == selected }?.second.orEmpty(), Modifier.weight(1f))
            Icon(Icons.Down, null, Modifier.rotate(if (open) 180f else 0f))
        }
        AnimatedVisibility(open) {
            Column(Modifier.heightIn(max = 280.dp).verticalScroll(rememberScrollState())) {
                options.forEach { (value, label) ->
                    Text(
                        label,
                        Modifier.fillMaxWidth().selectable(value == selected, role = Role.RadioButton) {
                            open = false
                            onSelect(value)
                        }.padding(16.dp, 12.dp),
                        color = if (value == selected) MaterialTheme.colorScheme.primary else Color.Unspecified, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
    }
}

/** 枚举在 iOS 上不能直接存进界面状态，存序号 */
inline fun <reified T : Enum<T>> enumSaver() = Saver<T, Int>({ it.ordinal }, { enumValues<T>()[it] })

@Composable
fun OneLine(text: String, modifier: Modifier = Modifier) = Text(text, modifier, maxLines = 1, overflow = TextOverflow.Ellipsis)
