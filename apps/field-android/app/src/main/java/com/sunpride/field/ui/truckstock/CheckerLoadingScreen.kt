package com.sunpride.field.ui.truckstock

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.sunpride.field.ui.*
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

/** Actual quantities remain deliberate; blank is not a counted zero. */
object CheckerLoading {
    const val OP = "truckweek.load"
    fun waiting(data: JSONObject, id: String) = StockRequests.objects(data.optJSONArray("localOperations")).any {
        it.optString("kind") == OP && it.optString("aggregateId") == id && it.optString("state") in setOf("pending", "sending", "deferred", "held")
    }
    fun display(line: JSONObject, base: Long): String = java.math.BigDecimal.valueOf(base)
        .divide(java.math.BigDecimal(line.optString("quantityScale", "1")), java.math.MathContext.DECIMAL128)
        .stripTrailingZeros().toPlainString()
    fun payload(load: JSONObject, values: Map<String, String>): JSONObject {
        val lines = JSONArray()
        for (line in StockRequests.objects(load.getJSONArray("lines"))) {
            if (!line.isNull("loadedBase")) continue
            val id = line.getString("productId")
            val text = values[id].orEmpty().trim()
            if (text.isEmpty()) continue
            val n = runCatching { java.math.BigDecimal(text).multiply(java.math.BigDecimal(line.optString("quantityScale", "1"))).longValueExact() }.getOrNull()
            require(n != null && n in 0..100000000 && text.matches(Regex("[0-9]+(?:\\.[0-9]*)?"))) { "Check the loaded quantity for ${line.getString("name")}." }
            lines.put(JSONObject().put("productId", id).put("loadedBase", n))
        }
        require(lines.length() > 0) { "Enter at least one loaded quantity. Use 0 if none was loaded." }
        return JSONObject().put("weekId", load.getString("id")).put("lines", lines)
    }
}

@Composable
fun CheckerStockScreen(c: FieldController, data: JSONObject, modifier: Modifier = Modifier, refresh: () -> Unit) {
    val loads = StockRequests.objects(data.optJSONArray("loadings"))
    var loading by remember { mutableStateOf(loads.isNotEmpty()) }
    Column(modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            SecondaryButton("Check a load", { loading = true }, Modifier.weight(1f).testTag("checker-load-tab"))
            SecondaryButton("Count returns", { loading = false }, Modifier.weight(1f).testTag("checker-count-tab"))
        }
        if (loading) CheckerLoadingScreen(c, data, Modifier.weight(1f), refresh)
        else CheckerCountScreen(c, data, Modifier.weight(1f), refresh)
    }
}

@Composable
private fun CheckerLoadingScreen(c: FieldController, data: JSONObject, modifier: Modifier, refresh: () -> Unit) {
    val loads = StockRequests.objects(data.optJSONArray("loadings"))
    var selected by remember { mutableStateOf<String?>(null) }
    var message by remember { mutableStateOf<String?>(null) }
    val current = loads.firstOrNull { it.getString("id") == selected }
    BackHandler(selected != null) { selected = null }
    if (current != null) {
        key(current.getString("id"), current.toString()) {
            CheckerLoadingEditor(c, data, current, modifier, { selected = null }, {
                selected = null; message = "Load saved on this phone. It sends when there is signal."; refresh()
            })
        }
        return
    }
    Column(modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Check a load", style = MaterialTheme.typography.titleLarge)
        Text("Choose a salesman and enter what actually went onto the truck.")
        message?.let { NoticeCard(it, tone = Look.Tone.GOOD, textTag = "checker-load-message") }
        SecondaryButton("Refresh", refresh, Modifier.fillMaxWidth(), !c.busy)
        if (loads.isEmpty()) Text("No loads waiting. Tap Refresh after the office prepares a load, or use Count returns for unloaded stock.")
        loads.forEach { load ->
            ListRow(load.getString("seller"), StockRequests.weekLabel(load.getString("weekStart")), "box",
                Modifier.testTag("checker-load-${load.getString("id")}"), onClick = { selected = load.getString("id") })
        }
    }
}

@Composable
private fun CheckerLoadingEditor(c: FieldController, data: JSONObject, load: JSONObject, modifier: Modifier,
    onBack: () -> Unit, onSaved: () -> Unit) {
    val scope = rememberCoroutineScope()
    val values = remember { mutableStateMapOf<String, String>() }
    var message by remember { mutableStateOf<String?>(null) }
    val draft = rememberFormDraft(c, "checker-load:${load.getString("id")}") { o ->
        o.optJSONObject("values")?.let { v -> v.keys().forEach { values[it] = v.getString(it) } }
    }
    val queued = CheckerLoading.waiting(data, load.getString("id"))
    Column(modifier.fillMaxSize()) {
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            SecondaryButton("All loads", onBack, Modifier.fillMaxWidth().testTag("checker-load-back"))
            Text(load.getString("seller"), style = MaterialTheme.typography.titleLarge)
            Text(StockRequests.weekLabel(load.getString("weekStart")))
            Text("Enter what you loaded. Use 0 for none; leave a product blank to finish it later.")
            StockRequests.objects(load.getJSONArray("lines")).forEach { line ->
                val id = line.getString("productId")
                Text(line.getString("name"), style = MaterialTheme.typography.titleMedium)
                Text("Approved ${CheckerLoading.display(line, line.getLong("approvedBase"))} · ${line.getString("uom")}")
                if (!line.isNull("loadedBase")) Text("Loaded ${CheckerLoading.display(line, line.getLong("loadedBase"))} · Saved")
                else FieldTextField(values[id].orEmpty(), { values[id] = it; message = null },
                    label = { Text("Actually loaded (${line.getString("uom")})") }, singleLine = true, enabled = !queued && !c.busy,
                    keyboardOptions = KeyboardOptions(keyboardType = if (line.optString("quantityScale", "1") == "1") KeyboardType.Number else KeyboardType.Decimal),
                    modifier = Modifier.fillMaxWidth().testTag("checker-loaded-$id"))
            }
            if (queued) NoticeCard("This load is saved on the phone. Send work, then refresh to continue.")
        }
        if (!queued) ActionBar {
            message?.let { NoticeCard(it, tone = Look.Tone.BAD, textTag = "checker-load-error") }
            PrimaryBottomButton(if (c.busy) "Saving…" else "Save loaded stock", {
                val payload = try { CheckerLoading.payload(load, values) }
                    catch (e: IllegalArgumentException) { message = e.message; null }
                if (payload != null) scope.launch {
                    c.queueDomain(CheckerLoading.OP, payload, load.getString("id")).join()
                    if (c.error == null) { draft.clear(); onSaved() } else message = c.error
                }
            }, Modifier.testTag("checker-load-save"), !c.busy && draft.loaded)
            FormDraftControls(draft, JSONObject().put("values", JSONObject(values.toMap())), !c.busy)
        }
    }
}
