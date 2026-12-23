package prophet.android

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import prophet.ui.BoardPane
import prophet.ui.Graph
import prophet.ui.IconAction
import prophet.ui.Icons
import prophet.ui.MarketPane
import prophet.ui.Page
import prophet.ui.ProphetPane
import prophet.ui.Segments

/** 从悬浮球弹出的面板 */
@Composable
fun OverlayPanel(graph: Graph, onClose: () -> Unit, onOpenApp: (Page) -> Unit) {
    val dismissAt = with(LocalDensity.current) { 48.dp.toPx() }
    var drag by remember { mutableFloatStateOf(0f) }
    var page by rememberSaveable { mutableStateOf(Page.Prophet) }
    Surface(
        Modifier.fillMaxSize(),
        shape = RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp),
        color = MaterialTheme.colorScheme.surfaceContainerLow,
    ) {
        Column {
            Box(
                Modifier.fillMaxWidth()
                    .draggable(
                        rememberDraggableState { drag += it }, Orientation.Vertical,
                        onDragStarted = { drag = 0f }, onDragStopped = { if (drag > dismissAt) onClose() },
                    )
                    .padding(top = 12.dp, bottom = 4.dp),
                Alignment.Center,
            ) {
                Spacer(Modifier.size(36.dp, 4.dp).clip(CircleShape).background(MaterialTheme.colorScheme.outline))
            }
            Row(Modifier.padding(start = 16.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Segments(listOf(Page.Prophet, Page.Board, Page.Market).map { it to it.label }, page, Modifier.weight(1f)) { page = it }
                IconAction(Icons.Tune, "设置") { onOpenApp(Page.Settings) }
                IconAction(Icons.Close, "收起", onClose)
            }
            when (page) {
                Page.Board -> BoardPane(graph)
                Page.Market -> MarketPane(graph, onProphet = { page = Page.Prophet }, onLeave = onClose)
                else -> ProphetPane(graph, onLogin = { onOpenApp(Page.Settings) })
            }
        }
    }
}
