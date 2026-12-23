package prophet.android

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.Shader
import android.view.View
import androidx.compose.material3.MaterialShapes
import androidx.core.graphics.PathParser
import androidx.graphics.shapes.toPath
import prophet.core.Question

/**
 * 悬浮球：紫色水晶球加白色五角星；有题在开时外圈是倒计时，右上角是题数。
 * 一直挂在屏幕上，所以是普通 View，不起 Compose；没有题在开时完全不重绘。
 */
@SuppressLint("ViewConstructor")
class BallView(context: Context) : View(context) {
    private val dp = resources.displayMetrics.density
    val sizePx = (56 * dp).toInt()
    private val center = sizePx / 2f
    private val radius = 21 * dp

    private val body = MaterialShapes.Cookie9Sided.toPath().apply {
        transform(Matrix().apply {
            setTranslate(-0.5f, -0.5f)
            postScale(radius * 2, radius * 2)
            postTranslate(center, center)
        })
    }
    private val star: Path = PathParser.createPathFromPathData(
        "M12,17.27L18.18,21l-1.64,-7.03L22,9.24l-7.19,-0.61L12,2 9.19,8.63 2,9.24l5.46,4.73L5.82,21z",
    ).apply {
        transform(Matrix().apply {
            setTranslate(-12f, -12f)
            postScale(0.92f * dp, 0.92f * dp)
            postTranslate(center, center)
        })
    }
    private val bodyPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        shader = RadialGradient(
            center - radius * 0.35f, center - radius * 0.45f, radius * 1.7f,
            intArrayOf(0xFFE0C8FF.toInt(), 0xFFB48CFF.toInt(), 0xFF8A5CF0.toInt(), 0xFF6A3FD6.toInt()),
            floatArrayOf(0f, 0.35f, 0.7f, 1f), Shader.TileMode.CLAMP,
        )
    }
    private val white = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE }
    private val ring = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 3 * dp
        strokeCap = Paint.Cap.ROUND
    }
    private val badge = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFFFF6699.toInt() }
    private val badgeText = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.WHITE
        textAlign = Paint.Align.CENTER
        textSize = 11 * dp
        isFakeBoldText = true
    }

    private var open: List<Question> = emptyList()
    private val tick = Runnable { invalidate() }

    init {
        contentDescription = "预言"
        setOpen(emptyList())
    }

    fun setOpen(questions: List<Question>) {
        open = questions
        alpha = if (questions.isEmpty()) 0.6f else 1f
        invalidate()
    }

    override fun onMeasure(w: Int, h: Int) = setMeasuredDimension(sizePx, sizePx)

    override fun onDetachedFromWindow() {
        removeCallbacks(tick)
        super.onDetachedFromWindow()
    }

    override fun onDraw(canvas: Canvas) {
        canvas.drawPath(body, bodyPaint)
        canvas.drawPath(star, white)

        val now = System.currentTimeMillis() / 1000
        val live = open.filter { it.closeAt > now }
        val next = live.minByOrNull { it.closeAt } ?: return
        val total = (next.closeAt - next.openAt).takeIf { next.openAt > 0 && it > 0 } ?: 120
        val left = (next.closeAt - now).toFloat() / total
        val r = center - ring.strokeWidth / 2
        ring.color = 0x55FFFFFF
        canvas.drawCircle(center, center, r, ring)
        ring.color = if (next.closeAt - now <= 15) 0xFFFF5C61.toInt() else Color.WHITE
        canvas.drawArc(center - r, center - r, center + r, center + r, -90f, 360 * left.coerceIn(0f, 1f), false, ring)

        val br = 8 * dp
        canvas.drawCircle(sizePx - br, br, br, badge)
        canvas.drawText("${live.size}", sizePx - br, br - (badgeText.ascent() + badgeText.descent()) / 2, badgeText)

        removeCallbacks(tick)
        postDelayed(tick, 1000)
    }
}
