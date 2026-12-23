package prophet.android

import android.app.Application
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.view.View.MeasureSpec.UNSPECIFIED
import androidx.test.core.app.ApplicationProvider
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import prophet.core.Question
import prophet.core.Status

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, qualifiers = "xxhdpi")
class BallTest {
    @Test
    fun 悬浮球() {
        val now = System.currentTimeMillis() / 1000
        val view = BallView(ApplicationProvider.getApplicationContext())
        view.setOpen(listOf("1", "2").map { Question(it, status = Status.Open, openAt = now - 60, closeAt = now + 90) })
        view.measure(UNSPECIFIED, UNSPECIFIED)
        view.layout(0, 0, view.measuredWidth, view.measuredHeight)
        val image = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
        view.draw(Canvas(image).apply { drawColor(Color.DKGRAY) })
        image.captureRoboImage("build/outputs/roborazzi/ball.png")
    }
}
