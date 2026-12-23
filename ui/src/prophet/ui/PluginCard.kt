package prophet.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import prophet.core.MarketException
import prophet.core.Plugin
import prophet.core.Room
import prophet.core.Settings
import prophet.core.fmtShort

/** 取到的数据；值为 null 是没找到 */
class PluginData(val values: List<Pair<String, String?>> = emptyList(), val at: Long = 0, val error: String = "")

/** 看着的时候定时取数据，滚出屏幕或切到后台就停 */
@Composable
internal fun PluginCard(graph: Graph, plugin: Plugin, room: Room, settings: Settings) {
    val input = settings.pluginInputs[plugin.name]?.get(room.anchorId).orEmpty()
    var data by remember(plugin, room, input) { mutableStateOf(PluginData()) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(plugin, room, input) {
        if (plugin.input.isNotEmpty() && input.isBlank()) return@LaunchedEffect
        lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            while (true) {
                data = try {
                    PluginData(graph.plugins.load(plugin, room, input), nowSec())
                } catch (e: MarketException) {
                    // 留着上次的数据
                    PluginData(data.values, data.at, e.message.orEmpty())
                }
                delay(plugin.refresh * 1000L)
            }
        }
    }
    PluginContent(plugin, room, input, data) { text ->
        graph.scope.launch { graph.engine.updateSettings { it.setPlugin(plugin.name, room.anchorId, text) } }
    }
}

@Composable
fun PluginContent(plugin: Plugin, room: Room, input: String, data: PluginData, onInput: (String) -> Unit) {
    val links = LocalUriHandler.current
    val focus = LocalFocusManager.current
    var draft by rememberSaveable(input) { mutableStateOf(input) }
    fun submit() {
        focus.clearFocus()
        onInput(draft.trim())
    }
    Card(
        Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.extraLarge,
        colors = CardDefaults.cardColors(MaterialTheme.colorScheme.secondaryContainer),
    ) {
        Column(Modifier.padding(20.dp), Arrangement.spacedBy(8.dp)) {
            Text(
                plugin.name,
                if (plugin.link.isEmpty()) Modifier else Modifier.clickable(onClickLabel = "打开网页") { links.openUri(plugin.fill(plugin.link, room, input)) },
                style = MaterialTheme.typography.titleMediumEmphasized,
            )
            if (plugin.input.isNotEmpty()) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    OutlinedTextField(
                        draft, { draft = it }, Modifier.weight(1f), singleLine = true, label = { Text(plugin.input) },
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done), keyboardActions = KeyboardActions(onDone = { submit() }),
                    )
                    Button(::submit, enabled = draft.isNotBlank()) { Text("确定") }
                }
            }
            data.values.forEach { (label, value) ->
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp)) {
                    Text(label, style = MaterialTheme.typography.bodyMedium)
                    Text(
                        value ?: "--", Modifier.weight(1f), textAlign = TextAlign.End,
                        fontWeight = FontWeight.Bold, style = MaterialTheme.typography.bodyMedium,
                    )
                }
            }
            if (data.error.isNotEmpty()) Hint(data.error, color = MaterialTheme.colorScheme.error)
            Hint(if (data.at > 0) "来自 ${plugin.host} · ${fmtShort(data.at)}" else "来自 ${plugin.host}", color = MaterialTheme.colorScheme.onSecondaryContainer)
        }
    }
}
