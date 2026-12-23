package prophet.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialExpressiveTheme
import androidx.compose.material3.MotionScheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.expressiveLightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color

/** 有固定含义的颜色，不跟随动态取色：各选项一种颜色；涨 / 赢绿色，跌 / 输红色 */
@Immutable
class Meaning(val sides: List<Color>, val up: Color, val down: Color) {
    fun side(n: Int) = sides[(n - 1).mod(sides.size)]
    fun signed(n: Int, zero: Color) = if (n > 0) up else if (n < 0) down else zero
}

private val dark = Meaning(
    listOf(Color(0xFF4CC2F1), Color(0xFFFF85AD), Color(0xFFFFC766), Color(0xFFB99CFF)), Color(0xFF2FCF8F), Color(0xFFFF6B70),
)
private val light = Meaning(
    listOf(Color(0xFF0077A8), Color(0xFFC9356B), Color(0xFF8A5A00), Color(0xFF6A3FD6)), Color(0xFF0B7A4B), Color(0xFFC62F35),
)

val LocalMeaning = staticCompositionLocalOf { dark }

/** dynamic：系统给的配色，没有就用默认的 */
@Composable
fun ProphetTheme(darkTheme: Boolean = isSystemInDarkTheme(), dynamic: ColorScheme? = null, content: @Composable () -> Unit) {
    val colors = dynamic ?: if (darkTheme) darkColorScheme() else expressiveLightColorScheme()
    CompositionLocalProvider(LocalMeaning provides if (darkTheme) dark else light) {
        MaterialExpressiveTheme(colorScheme = colors, motionScheme = MotionScheme.expressive(), content = content)
    }
}
