package prophet.android

import android.content.ActivityNotFoundException
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.os.Build
import android.provider.MediaStore
import android.provider.Settings
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts.CreateDocument
import androidx.activity.result.contract.ActivityResultContracts.OpenDocument
import androidx.compose.material3.dynamicDarkColorScheme
import androidx.compose.material3.dynamicLightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.core.net.toUri
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.compose.currentStateAsState
import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import prophet.ui.Files
import prophet.ui.Overlay
import prophet.ui.Platform

class AndroidPlatform(private val context: Context, private val prefs: Prefs) : Platform {
    @Composable
    override fun colors(dark: Boolean) = if (Build.VERSION.SDK_INT < 31) null else {
        LocalContext.current.let { if (dark) dynamicDarkColorScheme(it) else dynamicLightColorScheme(it) }
    }

    override val overlay = object : Overlay {
        @Composable
        override fun on(): Boolean {
            val on by prefs.ball.collectAsStateWithLifecycle()
            // 从系统设置回来时重新检查权限
            val resumed by LocalLifecycleOwner.current.lifecycle.currentStateAsState()
            return on && remember(resumed) { Settings.canDrawOverlays(context) }
        }

        override fun set(on: Boolean) {
            prefs.setBall(on)
            if (on && !Settings.canDrawOverlays(context)) {
                start(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, "package:${context.packageName}".toUri()))
            } else {
                OverlayService.start(context)
            }
        }
    }

    override val shareTarget get() = true
    override val tracksInBackground get() = true
    override fun trackingChanged() = OverlayService.start(context)

    private fun start(intent: Intent) = context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))

    override fun open(link: String, fallback: String?) {
        fun view(uri: String) = Intent(Intent.ACTION_VIEW, uri.toUri())
        try {
            start(view(link).setPackage("tv.danmaku.bili"))
        } catch (_: ActivityNotFoundException) {
            try {
                if (fallback != null) return start(view(fallback))
            } catch (_: ActivityNotFoundException) {
                // 浏览器也没有
            }
            Toast.makeText(context, "没找到 B 站 App", Toast.LENGTH_SHORT).show()
        }
    }

    private fun qrBitmap(text: String, size: Int = 720): Bitmap {
        val m = QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, size, size)
        val pixels = IntArray(size * size) { if (m[it % size, it / size]) 0xFF000000.toInt() else 0xFFFFFFFF.toInt() }
        return Bitmap.createBitmap(pixels, size, size, Bitmap.Config.ARGB_8888)
    }

    override fun qr(text: String) = qrBitmap(text).asImageBitmap()

    // 更早的系统写相册要额外的权限
    override val saveQr: (suspend (String) -> String)? = if (Build.VERSION.SDK_INT < 29) null else { text ->
        withContext(Dispatchers.IO) {
            val resolver = context.contentResolver
            val uri = resolver.insert(
                MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                ContentValues().apply {
                    put(MediaStore.Images.Media.DISPLAY_NAME, "bilibili-login-${System.currentTimeMillis()}.png")
                    put(MediaStore.Images.Media.MIME_TYPE, "image/png")
                },
            )
            val saved = uri != null &&
                resolver.openOutputStream(uri)?.use { qrBitmap(text).compress(Bitmap.CompressFormat.PNG, 100, it) } == true
            if (saved) "已保存到相册，3 分钟内有效" else "保存失败"
        }
    }

    @Composable
    override fun files(): Files {
        val state = remember { FileRequests() }
        val scope = context.graph.scope
        val opener = rememberLauncherForActivityResult(OpenDocument()) { uri ->
            val done = state.onOpen
            if (uri != null && done != null) scope.launch {
                done(
                    withContext(Dispatchers.IO) {
                        try {
                            context.contentResolver.openInputStream(uri)?.use { it.readBytes().decodeToString() }
                        } catch (_: IOException) {
                            null
                        }
                    },
                )
            }
        }
        val saver = rememberLauncherForActivityResult(CreateDocument("application/json")) { uri ->
            val (text, done) = state.toSave ?: return@rememberLauncherForActivityResult
            state.toSave = null
            if (uri != null) scope.launch {
                done(
                    withContext(Dispatchers.IO) {
                        try {
                            context.contentResolver.openOutputStream(uri, "wt")?.use { it.write(text.encodeToByteArray()) } != null
                        } catch (_: IOException) {
                            false
                        }
                    },
                )
            }
        }
        return remember(opener, saver) {
            object : Files {
                override fun open(onResult: (String?) -> Unit) {
                    state.onOpen = onResult
                    opener.launch(arrayOf("application/json", "text/*", "application/octet-stream"))
                }

                override fun save(name: String, text: String, onResult: (Boolean) -> Unit) {
                    state.toSave = text to onResult
                    saver.launch(name)
                }
            }
        }
    }

    /** 等用户选文件期间记着要做什么 */
    private class FileRequests {
        var onOpen: ((String?) -> Unit)? = null
        var toSave: Pair<String, (Boolean) -> Unit>? = null
    }
}
