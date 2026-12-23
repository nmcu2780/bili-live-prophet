package prophet.ui

import androidx.compose.animation.core.AnimationState
import androidx.compose.animation.core.animateDecay
import androidx.compose.animation.rememberSplineBasedDecay
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.input.pointer.PointerInputScope
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.log10
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.datetime.LocalDateTime
import kotlinx.datetime.number
import prophet.core.fmtShort
import prophet.core.localTime

class ChartPoint(val t: Long, val v: Double)

/** step：阶梯线；left：用左边的刻度；fill：线下面填渐变 */
class ChartLine(
    val points: List<ChartPoint>, val color: Color, val label: (Double) -> String,
    val name: String = "", val step: Boolean = false, val left: Boolean = false, val fill: Boolean = false,
)

/** 刻度间隔：1、2、5 的十倍数 */
internal fun niceStep(range: Double, count: Int): Double {
    val raw = range / count
    val base = 10.0.pow(floor(log10(raw)))
    return base * when {
        raw / base <= 1 -> 1
        raw / base <= 2 -> 2
        raw / base <= 5 -> 5
        else -> 10
    }
}

/** 时间轴刻度：和前一个点相比变了的最大单位，变得越大越优先显示 */
internal class TimeTick(val weight: Int, val label: String)

internal fun timeTicks(times: List<Long>): List<TimeTick> {
    var prev: LocalDateTime? = null
    return times.map { t ->
        val d = localTime(t)
        val p = prev
        prev = d
        val clock = "${d.hour.toString().padStart(2, '0')}:${d.minute.toString().padStart(2, '0')}"
        when {
            p == null || p.year != d.year -> TimeTick(if (p == null) 1 else 6, if (p == null) clock else "${d.year}年")
            p.month != d.month -> TimeTick(5, "${d.month.number}月")
            p.day != d.day -> TimeTick(4, "${d.day}日")
            p.hour / 6 != d.hour / 6 -> TimeTick(3, clock)
            p.hour != d.hour -> TimeTick(2, clock)
            else -> TimeTick(if (p.minute / 10 != d.minute / 10) 1 else 0, clock)
        }
    }
}

private class Axis(val lo: Double, val hi: Double)

/**
 * 走势图，手感和扩展里的一致：横轴按数据点等距排，没有数据的时间不占地方。
 * 拖动平移（有惯性）、双指缩放、长按或点一下看某个点，缩放后出现「复位」。
 */
@Composable
fun LineChart(lines: List<ChartLine>, description: String, height: Dp = 260.dp) {
    // 同一秒只留最后一个点
    val series = remember(lines) { lines.map { l -> l.points.associateBy { it.t }.values.sortedBy { it.t } } }
    val times = remember(series) { series.flatMap { s -> s.map { it.t } }.distinct().sorted() }
    if (times.size < 2) return
    val index = remember(times) { times.withIndex().associate { (i, t) -> t to i } }
    val ticks = remember(times) { timeTicks(times) }
    val end = times.lastIndex.toFloat()

    // 看的区间，单位是第几个点；为空时显示全部
    var view by remember(times.first()) { mutableStateOf<ClosedFloatingPointRange<Float>?>(null) }
    var cursor by remember(times.first()) { mutableStateOf<Int?>(null) }
    fun window() = view?.let { it.start..it.endInclusive.coerceAtMost(end) } ?: 0f..end
    val from = window().start
    val to = window().endInclusive

    fun show(start: Float, span: Float) {
        val s = span.coerceIn(minOf(8f, end), end)
        val a = start.coerceIn(0f, end - s)
        view = if (s >= end) null else a..a + s
    }

    // 绘图区的宽度和左边距，绘制时记下，手势换算用
    val area = remember { floatArrayOf(1f, 0f) }
    fun pan(dx: Float) = window().let { w ->
        val span = w.endInclusive - w.start
        show(w.start - dx / area[0] * span, span)
    }

    /** 两指中间的那个点留在原处 */
    fun zoom(by: Float, centerX: Float) = window().let { w ->
        val span = w.endInclusive - w.start
        val share = ((centerX - area[1]) / area[0]).coerceIn(0f, 1f)
        show(w.start + span * share - span / by * share, span / by)
    }

    fun at(x: Float) = window().let { w ->
        (w.start + (x - area[1]) / area[0] * (w.endInclusive - w.start)).roundToInt().coerceIn(0, times.lastIndex)
    }

    val measurer = rememberTextMeasurer()
    val scheme = MaterialTheme.colorScheme
    val style = MaterialTheme.typography.labelSmall.copy(color = scheme.onSurfaceVariant)
    val grid = scheme.outlineVariant.copy(alpha = 0.35f)
    val decay = rememberSplineBasedDecay<Float>()
    val scope = rememberCoroutineScope()

    Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(4.dp)) {
        // 读数：光标处，没有光标时是最新值
        val read = (cursor ?: times.lastIndex).coerceAtMost(times.lastIndex)
        Row(Modifier.fillMaxWidth().heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
            FlowRow(Modifier.weight(1f), Arrangement.spacedBy(10.dp)) {
                Text(fmtShort(times[read]), style = style)
                lines.forEachIndexed { i, l ->
                    val v = series[i].lastOrNull { it.t <= times[read] } ?: return@forEachIndexed
                    Text("${l.name} ${l.label(v.v)}".trim(), style = style, color = l.color)
                }
            }
            if (view != null) TextButton({ view = null }) { Text("复位") }
        }
        Canvas(
            Modifier.fillMaxWidth().height(height)
                .semantics { contentDescription = description }
                .pointerInput(times) {
                    var fling: Job? = null
                    chartGestures(
                        onDown = { fling?.cancel() },
                        onTap = { x -> cursor = if (cursor == null) at(x) else null },
                        onCursor = { x -> cursor = at(x) },
                        onPan = ::pan,
                        onZoom = ::zoom,
                        onFling = { velocity ->
                            fling = scope.launch {
                                var last = 0f
                                AnimationState(0f, velocity).animateDecay(decay) {
                                    pan(value - last)
                                    last = value
                                }
                            }
                        },
                    )
                },
        ) {
            // 左右两组刻度各自按看得见的点算范围
            val axes = lines.indices.groupBy { lines[it].left }.mapValues { (_, group) ->
                var lo = Double.MAX_VALUE
                var hi = -Double.MAX_VALUE
                for (i in group) {
                    var before: ChartPoint? = null
                    for (p in series[i]) {
                        val x = index.getValue(p.t)
                        if (x < from) before = p
                        if (x >= from && x <= to) {
                            lo = minOf(lo, p.v)
                            hi = maxOf(hi, p.v)
                        }
                    }
                    before?.let {
                        lo = minOf(lo, it.v)
                        hi = maxOf(hi, it.v)
                    }
                }
                if (lo > hi) Axis(0.0, 1.0) else {
                    val pad = ((hi - lo) * 0.1).takeIf { it > 0 } ?: 1.0
                    Axis(lo - pad, hi + pad)
                }
            }
            val levels = axes.mapValues { (left, a) ->
                val label = lines.first { it.left == left }.label
                val step = niceStep(a.hi - a.lo, (size.height / 44.dp.toPx()).toInt().coerceAtLeast(2))
                generateSequence(floor(a.lo / step + 1) * step) { it + step }.takeWhile { it < a.hi }.map { it to measurer.measure(label(it), style) }.toList()
            }
            fun axisWidth(left: Boolean) = levels[left]?.maxOfOrNull { it.second.size.width }?.let { it + 14.dp.toPx() } ?: 0f
            val leftPad = axisWidth(true)
            val rightPad = maxOf(axisWidth(false), 28.dp.toPx())
            val top = 8.dp.toPx()
            val bottom = size.height - 22.dp.toPx()
            val plot = size.width - leftPad - rightPad
            area[0] = plot
            area[1] = leftPad
            fun x(i: Float) = leftPad + (i - from) / (to - from) * plot
            fun y(left: Boolean, v: Double) = axes.getValue(left).let { bottom - ((v - it.lo) / (it.hi - it.lo)).toFloat() * (bottom - top) }

            for ((left, list) in levels) for ((v, text) in list) {
                val py = y(left, v)
                if (!left || axes.size == 1) drawLine(grid, Offset(leftPad, py), Offset(leftPad + plot, py))
                // 让开最新值的色块
                if (lines.size == 1 && abs(py - y(left, series[0].last().v)) < text.size.height + 4.dp.toPx()) continue
                val tx = if (left) leftPad - text.size.width - 7.dp.toPx() else leftPad + plot + 7.dp.toPx()
                drawText(text, topLeft = Offset(tx, py - text.size.height / 2f))
            }

            // 时间刻度：重要的先放，挤不下的不显示
            val placed = ArrayList<Float>()
            val gap = 64.dp.toPx()
            for (i in (from.toInt()..to.roundToInt()).sortedByDescending { ticks[it].weight }) {
                val px = x(i.toFloat())
                if (px < leftPad || px > leftPad + plot || placed.any { abs(it - px) < gap }) continue
                placed += px
                if (placed.size > plot / gap) break
                drawLine(grid, Offset(px, top), Offset(px, bottom))
                val text = measurer.measure(ticks[i].label, style)
                val tx = (px - text.size.width / 2f).coerceIn(leftPad, leftPad + plot - text.size.width)
                drawText(text, topLeft = Offset(tx, bottom + 5.dp.toPx()))
            }

            clipRect(leftPad, 0f, leftPad + plot, bottom) {
                lines.forEachIndexed { n, l ->
                    val path = Path()
                    var prev: Offset? = null
                    var first = 0f
                    for (p in series[n]) {
                        val o = Offset(x(index.getValue(p.t).toFloat()), y(l.left, p.v))
                        val q = prev
                        if (q == null) {
                            path.moveTo(o.x, o.y)
                            first = o.x
                        } else {
                            if (l.step) path.lineTo(o.x, q.y)
                            path.lineTo(o.x, o.y)
                        }
                        prev = o
                    }
                    val last = prev ?: return@forEachIndexed
                    if (l.fill) {
                        val fill = Path().apply {
                            addPath(path)
                            lineTo(last.x, bottom)
                            lineTo(first, bottom)
                            close()
                        }
                        drawPath(fill, Brush.verticalGradient(listOf(l.color.copy(alpha = 0.32f), l.color.copy(alpha = 0.02f)), top, bottom))
                    }
                    drawPath(path, l.color, style = Stroke(2.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
                }
            }

            // 最新值：一条虚线连到刻度上的色块
            val dash = PathEffect.dashPathEffect(floatArrayOf(3.dp.toPx(), 3.dp.toPx()))
            if (lines.size == 1) {
                val l = lines[0]
                val v = series[0].last().v
                val py = y(l.left, v)
                // 缩放后可能不在画面里
                if (py in top..bottom) {
                    drawLine(l.color.copy(alpha = 0.6f), Offset(leftPad, py), Offset(leftPad + plot, py), pathEffect = dash)
                    tag(measurer.measure(l.label(v), style.onto(l.color)), l.color, leftPad + plot + 2.dp.toPx(), py, size)
                }
            }

            cursor?.takeIf { it >= from && it <= to }?.let { i ->
                val cx = x(i.toFloat())
                drawLine(style.color, Offset(cx, top), Offset(cx, bottom), pathEffect = dash)
                lines.forEachIndexed { n, l ->
                    val p = series[n].lastOrNull { it.t <= times[i] } ?: return@forEachIndexed
                    val py = y(l.left, p.v)
                    drawCircle(scheme.surface, 6.dp.toPx(), Offset(cx, py))
                    drawCircle(l.color, 4.dp.toPx(), Offset(cx, py))
                    if (lines.size == 1) {
                        drawLine(style.color, Offset(leftPad, py), Offset(leftPad + plot, py), pathEffect = dash)
                        tag(measurer.measure(l.label(p.v), style.onto(scheme.inverseSurface)), scheme.inverseSurface, leftPad + plot + 2.dp.toPx(), py, size)
                    }
                }
                val text = measurer.measure(fmtShort(times[i]), style.onto(scheme.inverseSurface))
                tag(text, scheme.inverseSurface, cx - text.size.width / 2f - 5.dp.toPx(), bottom + 4.dp.toPx() + text.size.height / 2f, size)
            }
        }
    }
}

private enum class Gesture { Undecided, Pan, Zoom, Cursor }

/**
 * 图表的全部手势，放在一起才不会互相抢：单指横拖平移，双指缩放，长按后拖动看数，点一下固定光标。
 * 竖着划不处理，留给外面的列表滚动。
 */
private suspend fun PointerInputScope.chartGestures(
    onDown: () -> Unit, onTap: (Float) -> Unit, onCursor: (Float) -> Unit, onPan: (Float) -> Unit,
    onZoom: (by: Float, centerX: Float) -> Unit, onFling: (Float) -> Unit,
) = awaitEachGesture {
    val down = awaitFirstDown()
    onDown()
    var mode = Gesture.Undecided
    val tracker = VelocityTracker()
    val deadline = down.uptimeMillis + viewConfiguration.longPressTimeoutMillis
    var now = down.uptimeMillis
    while (true) {
        val event = if (mode == Gesture.Undecided) {
            withTimeoutOrNull((deadline - now).coerceAtLeast(1)) { awaitPointerEvent() }
        } else {
            awaitPointerEvent()
        }
        if (event == null) {
            mode = Gesture.Cursor
            onCursor(down.position.x)
            continue
        }
        if (event.changes.any { it.isConsumed }) return@awaitEachGesture
        now = event.changes.first().uptimeMillis
        val pressed = event.changes.filter { it.pressed }
        if (pressed.isEmpty()) {
            if (mode == Gesture.Undecided) onTap(down.position.x)
            if (mode == Gesture.Pan) onFling(tracker.calculateVelocity().x)
            return@awaitEachGesture
        }
        val finger = pressed.first()
        if (pressed.size > 1) {
            mode = Gesture.Zoom
            onPan(event.calculatePan().x)
            onZoom(event.calculateZoom(), event.calculateCentroid().x)
        } else when (mode) {
            Gesture.Undecided -> {
                val moved = finger.position - down.position
                if (abs(moved.y) > viewConfiguration.touchSlop && abs(moved.y) >= abs(moved.x)) return@awaitEachGesture
                if (abs(moved.x) > viewConfiguration.touchSlop) mode = Gesture.Pan
            }
            Gesture.Cursor -> onCursor(finger.position.x)
            // 缩放时抬起一根手指，剩下的接着平移
            Gesture.Pan, Gesture.Zoom -> {
                if (mode == Gesture.Zoom) tracker.resetTracking()
                mode = Gesture.Pan
                tracker.addPosition(finger.uptimeMillis, finger.position)
                onPan(finger.positionChange().x)
            }
        }
        if (mode != Gesture.Undecided) event.changes.forEach { it.consume() }
    }
}

private fun TextStyle.onto(background: Color) = copy(color = if (background.luminance() > 0.4f) Color.Black else Color.White)

/** 刻度上的色块；x 是左边，y 是中线，超出画布就往里挪 */
private fun DrawScope.tag(text: TextLayoutResult, color: Color, x: Float, y: Float, bounds: Size) {
    val pad = 5.dp.toPx()
    val w = text.size.width + pad * 2
    val h = text.size.height + 4.dp.toPx()
    val left = x.coerceIn(0f, (bounds.width - w).coerceAtLeast(0f))
    val top = (y - h / 2).coerceIn(0f, bounds.height - h)
    drawRoundRect(color, Offset(left, top), Size(w, h), CornerRadius(4.dp.toPx()))
    drawText(text, topLeft = Offset(left + pad, top + 2.dp.toPx()))
}
