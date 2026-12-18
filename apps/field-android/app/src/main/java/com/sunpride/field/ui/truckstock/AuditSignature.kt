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

/** Same normalized, pen-lift-preserving format as the existing customer acknowledgement. */
@Composable fun AuditSignature(label: String, onSignature: (JSONObject?) -> Unit) {
    val strokes = remember { mutableStateListOf<List<Pair<Int, Int>>>() }
    val publish by rememberUpdatedState(onSignature)
    fun saved() = if (strokes.none { it.size >= 2 }) null else JSONObject().put("strokes",
        JSONArray(strokes.filter { it.size >= 2 }.map { s -> JSONArray(s.map { JSONArray(listOf(it.first, it.second)) }) }))
    Text(label, style = MaterialTheme.typography.labelLarge)
    Canvas(Modifier.fillMaxWidth().height(160.dp).background(Color.White)
        .border(1.dp, MaterialTheme.colorScheme.outline).testTag("audit-signature")
        .pointerInput(Unit) {
            fun normalized(p: Offset) = (p.x / size.width * 10000).toInt().coerceIn(0, 10000) to
                (p.y / size.height * 10000).toInt().coerceIn(0, 10000)
            detectDragGestures(onDragStart = { if (strokes.size < 30) strokes += listOf(normalized(it)) },
                onDragEnd = { publish(saved()) }, onDragCancel = { publish(saved()) }) { change, _ ->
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
