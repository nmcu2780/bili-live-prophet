package prophet.ios

import androidx.compose.material3.ColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.asSkiaBitmap
import androidx.compose.ui.uikit.LocalUIViewController
import kotlin.coroutines.resume
import kotlinx.cinterop.BetaInteropApi
import kotlinx.cinterop.ExperimentalForeignApi
import kotlinx.cinterop.addressOf
import kotlinx.cinterop.usePinned
import kotlinx.coroutines.suspendCancellableCoroutine
import org.jetbrains.skia.EncodedImageFormat
import org.jetbrains.skia.Image
import platform.Foundation.NSData
import platform.Foundation.NSString
import platform.Foundation.NSTemporaryDirectory
import platform.Foundation.NSURL
import platform.Foundation.NSUTF8StringEncoding
import platform.Foundation.create
import platform.Foundation.dataWithContentsOfURL
import platform.Foundation.writeToURL
import platform.Photos.PHAssetChangeRequest
import platform.Photos.PHPhotoLibrary
import platform.UIKit.UIApplication
import platform.UIKit.UIDocumentPickerDelegateProtocol
import platform.UIKit.UIDocumentPickerViewController
import platform.UIKit.UIImage
import platform.UIKit.UIViewController
import platform.UniformTypeIdentifiers.UTTypeData
import platform.UniformTypeIdentifiers.UTTypeJSON
import platform.UniformTypeIdentifiers.UTTypeText
import platform.darwin.NSObject
import prophet.ui.Files
import prophet.ui.Overlay
import prophet.ui.Platform
import qrcode.QRCode

class IosPlatform : Platform {
    @Composable
    override fun colors(dark: Boolean): ColorScheme? = null

    override val overlay: Overlay? = null
    override val shareTarget get() = false
    override val tracksInBackground get() = false

    /** 打开着就一直在记，不用另外启动什么 */
    override fun trackingChanged() = Unit

    override fun open(link: String, fallback: String?) {
        val url = NSURL.URLWithString(link) ?: return
        UIApplication.sharedApplication.openURL(url, emptyMap<Any?, Any>()) { opened ->
            if (!opened && fallback != null) open(fallback, null)
        }
    }

    /** 每格 12 像素，四周留 4 格白边 */
    override fun qr(text: String): ImageBitmap {
        val cells = QRCode.ofSquares().build(text).rawData
        val cell = 12f
        val side = ((cells.size + 8) * cell).toInt()
        return ImageBitmap(side, side).also { image ->
            val canvas = Canvas(image)
            val paint = Paint()
            fun fill(x: Float, y: Float, size: Float, color: Color) {
                paint.color = color
                canvas.drawRect(x, y, x + size, y + size, paint)
            }
            fill(0f, 0f, side.toFloat(), Color.White)
            cells.forEachIndexed { row, line ->
                line.forEachIndexed { col, c -> if (c.dark) fill((col + 4) * cell, (row + 4) * cell, cell, Color.Black) }
            }
        }
    }

    override val saveQr: (suspend (String) -> String)? = { text ->
        val png = Image.makeFromBitmap(qr(text).asSkiaBitmap()).encodeToData(EncodedImageFormat.PNG)?.bytes
        val image = png?.let { UIImage.imageWithData(it.toData()) }
        val saved = image != null && suspendCancellableCoroutine { done ->
            PHPhotoLibrary.sharedPhotoLibrary().performChanges({ PHAssetChangeRequest.creationRequestForAssetFromImage(image) }) { ok, _ ->
                done.resume(ok)
            }
        }
        if (saved) "已保存到相册，3 分钟内有效" else "保存失败：在系统设置里允许访问相册后再试"
    }

    @Composable
    override fun files(): Files {
        val controller = LocalUIViewController.current
        return remember(controller) { IosFiles(controller) }
    }
}

@OptIn(ExperimentalForeignApi::class, BetaInteropApi::class)
private fun ByteArray.toData(): NSData = if (isEmpty()) NSData() else usePinned { NSData.create(it.addressOf(0), size.toULong()) }

@OptIn(ExperimentalForeignApi::class, BetaInteropApi::class)
private class IosFiles(private val controller: UIViewController) : Files {
    /** 选择器只弱引用 delegate，要自己留住 */
    private var picking: Picked? = null

    private fun present(picker: UIDocumentPickerViewController, onPick: (NSURL) -> Unit) {
        picking = Picked {
            picking = null
            it?.let(onPick)
        }
        picker.delegate = picking
        controller.presentViewController(picker, true, null)
    }

    override fun open(onResult: (String?) -> Unit) {
        // 复制一份到我们自己的目录，不用再申请访问权限
        val picker = UIDocumentPickerViewController(forOpeningContentTypes = listOf(UTTypeJSON, UTTypeText, UTTypeData), asCopy = true)
        present(picker) { url ->
            onResult(NSData.dataWithContentsOfURL(url)?.let { NSString.create(it, NSUTF8StringEncoding)?.toString() })
        }
    }

    override fun save(name: String, text: String, onResult: (Boolean) -> Unit) {
        val file = NSURL.fileURLWithPath(NSTemporaryDirectory() + name)
        if (!text.encodeToByteArray().toData().writeToURL(file, true)) return onResult(false)
        present(UIDocumentPickerViewController(forExportingURLs = listOf(file), asCopy = true)) { onResult(true) }
    }
}

private class Picked(private val done: (NSURL?) -> Unit) : NSObject(), UIDocumentPickerDelegateProtocol {
    override fun documentPicker(controller: UIDocumentPickerViewController, didPickDocumentsAtURLs: List<*>) =
        done(didPickDocumentsAtURLs.firstOrNull() as? NSURL)

    override fun documentPickerWasCancelled(controller: UIDocumentPickerViewController) = done(null)
}
