package prophet.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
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
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import prophet.core.bilibili.QrState
import prophet.core.bilibili.biliBrowserLink

@Composable
fun LoginPane(graph: Graph, onDone: () -> Unit) {
    val platform = graph.platform
    val scope = rememberCoroutineScope()
    var url by remember { mutableStateOf<String?>(null) }
    var message by remember { mutableStateOf("") }
    var round by remember { mutableIntStateOf(0) }
    LaunchedEffect(round) {
        url = null
        message = ""
        try {
            val code = graph.qrLogin.create()
            url = code.url
            while (true) {
                delay(2000)
                when (val s = graph.qrLogin.poll(code)) {
                    QrState.Waiting -> Unit
                    QrState.Scanned -> message = "已扫描，请在 B 站 App 里确认"
                    QrState.Expired -> {
                        round++
                        return@LaunchedEffect
                    }
                    is QrState.Done -> {
                        graph.setSession(s.session)
                        onDone()
                        return@LaunchedEffect
                    }
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            message = "登录失败：${e.message}"
        }
    }
    LoginContent(
        url, message, platform::qr,
        onOpenBili = { platform.open(biliBrowserLink(it), null) },
        onSave = platform.saveQr?.let { save -> { text -> scope.launch { message = save(text) } } },
        onRetry = { round++ },
        onCancel = onDone,
    )
}

@Composable
fun LoginContent(
    url: String?, message: String, qr: (String) -> ImageBitmap, onOpenBili: (String) -> Unit, onSave: ((String) -> Unit)?, onRetry: () -> Unit, onCancel: () -> Unit,
) {
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(24.dp), Arrangement.spacedBy(16.dp, Alignment.CenterVertically), Alignment.CenterHorizontally,
    ) {
        Text("登录 B 站", style = MaterialTheme.typography.headlineMediumEmphasized)
        Box(Modifier.size(240.dp), Alignment.Center) {
            if (url == null) LoadingIndicator(Modifier.size(64.dp)) else Image(
                remember(url) { qr(url) }, "登录二维码",
                Modifier.fillMaxSize().clip(MaterialTheme.shapes.extraLarge), filterQuality = FilterQuality.None,
            )
        }
        Hint("用 B 站 App「扫一扫」扫这个码。只有一台手机时，保存二维码，再从扫一扫的相册里选它；也可以试试直接在 B 站 App 里打开。")
        if (message.isNotEmpty()) Text(message)
        if (url != null) {
            Button({ onOpenBili(url) }) { Text("在 B 站 App 里打开") }
            if (onSave != null) FilledTonalButton({ onSave(url) }) { Text("保存二维码到相册") }
        }
        TextButton(onRetry) { Text("换一个二维码") }
        TextButton(onCancel) { Text("取消") }
    }
}
