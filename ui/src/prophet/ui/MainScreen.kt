package prophet.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Icon
import androidx.compose.material3.Scaffold
import androidx.compose.material3.ShortNavigationBar
import androidx.compose.material3.ShortNavigationBarItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector

enum class Page(val label: String, val icon: ImageVector) {
    Prophet("预言", Icons.Star),
    Board("展板", Icons.Chart),
    Market("市场", Icons.Market),
    Settings("设置", Icons.Tune),
}

@Composable
fun MainScreen(graph: Graph, page: Page, onPage: (Page) -> Unit) {
    var loggingIn by rememberSaveable { mutableStateOf(false) }
    MainFrame(page, showBar = !loggingIn, onPage) {
        when {
            loggingIn -> LoginPane(graph) { loggingIn = false }
            page == Page.Prophet -> ProphetPane(graph, onLogin = { loggingIn = true })
            page == Page.Board -> BoardPane(graph)
            page == Page.Market -> MarketPane(graph, onProphet = { onPage(Page.Prophet) })
            else -> SettingsPane(graph, onLogin = { loggingIn = true })
        }
    }
}

@Composable
fun MainFrame(page: Page, showBar: Boolean, onPage: (Page) -> Unit, content: @Composable () -> Unit) {
    Scaffold(
        bottomBar = {
            if (showBar) ShortNavigationBar {
                Page.entries.forEach {
                    ShortNavigationBarItem(it == page, { onPage(it) }, { Icon(it.icon, null) }, { Text(it.label) })
                }
            }
        },
    ) { padding -> Box(Modifier.padding(padding)) { content() } }
}
