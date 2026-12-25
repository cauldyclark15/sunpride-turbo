package com.sunpride.field.ui.truckstock

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.*
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.sunpride.field.ui.FieldButton
import org.json.JSONArray
import org.json.JSONObject

/** Ink that goes less than this far sideways is an accidental mark (a tap, a twitch or a scroll begun in the box). */
private const val SIGNATURE_MIN_WIDTH_DP = 24f

/** [strokes] are points in 0..10000 of the box; initials are comfortably wider than the minimum. */
internal fun isSignature(strokes: List<List<Pair<Int, Int>>>, boxWidthDp: Float): Boolean {
    // Added up stroke by stroke, so two up-and-down swipes far apart do not look like one wide signature.
    val across = strokes.filter { it.size >= 2 }.sumOf { s -> s.maxOf { it.first } - s.minOf { it.first } }
    return across / 10000f * boxWidthDp >= SIGNATURE_MIN_WIDTH_DP
}

/** Same normalized, pen-lift-preserving format as the existing customer acknowledgement. */
@Composable fun AuditSignature(label: String, onSignature: (JSONObject?) -> Unit) {
    val strokes = remember { mutableStateListOf<List<Pair<Int, Int>>>() }
    val publish by rememberUpdatedState(onSignature)
    fun saved(boxWidthDp: Float) = if (!isSignature(strokes, boxWidthDp)) null else JSONObject().put("strokes",
        JSONArray(strokes.filter { it.size >= 2 }.map { s -> JSONArray(s.map { JSONArray(listOf(it.first, it.second)) }) }))
    Text(label, style = MaterialTheme.typography.labelLarge)
    Canvas(Modifier.fillMaxWidth().height(160.dp).background(Color.White)
        .border(1.dp, MaterialTheme.colorScheme.outline).testTag("audit-signature")
        .pointerInput(Unit) {
            fun normalized(p: Offset) = (p.x / size.width * 10000).toInt().coerceIn(0, 10000) to
                (p.y / size.height * 10000).toInt().coerceIn(0, 10000)
            detectDragGestures(onDragStart = { if (strokes.size < 30) strokes += listOf(normalized(it)) },
                onDragEnd = { publish(saved(size.width / density)) },
                onDragCancel = { publish(saved(size.width / density)) }) { change, _ ->
                change.consume()
                if (strokes.isNotEmpty() && strokes.sumOf { it.size } < 2000 && strokes.last().size < 1000)
                    strokes[strokes.lastIndex] = strokes.last() + normalized(change.position)
            }
        }) {
        strokes.forEach { s -> s.zipWithNext().forEach { (a, b) ->
            drawLine(Color.Black, Offset(a.first / 10000f * size.width, a.second / 10000f * size.height),
                Offset(b.first / 10000f * size.width, b.second / 10000f * size.height), strokeWidth = 3.dp.toPx())
        } }
    }
    FieldButton({ strokes.clear(); publish(null) }) { Text("Clear signature") }
}
