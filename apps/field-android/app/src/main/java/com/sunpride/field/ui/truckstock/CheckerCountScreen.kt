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
import org.json.JSONObject

@Composable fun CheckerCountScreen(c: FieldController, data: JSONObject, modifier: Modifier = Modifier, refresh: () -> Unit) {
    var selected by remember { mutableStateOf<String?>(null) }
    var message by remember { mutableStateOf<String?>(null) }
    val audits = StockRequests.objects(data.optJSONArray("checks"))
    val current = audits.firstOrNull { it.getString("weekId") == selected }
    BackHandler(current != null) { selected = null }
    if (current != null && !current.getBoolean("locked")) {
        key(current.getString("weekId"), current.optString("basisHash")) {
            CheckerCountEditor(c, current, modifier, { selected = null }, { message = "Count saved"; selected = null })
        }
        return
    }
    Column(modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Checker count", style = MaterialTheme.typography.titleLarge)
        Text("Choose a salesman, count the unloaded stock, then sign and save.")
        FieldButton(refresh, Modifier.fillMaxWidth(), enabled = !c.busy) { Text("Refresh") }
        message?.let {
            NoticeCard(it, tone = Look.Tone.GOOD, textTag = "checker-message")
            Text("Your warehouse manager can now check the count after it sends.")
        }
        if (current != null) {
            val facts = current.optJSONObject("facts") ?: current.getJSONObject("basis")
            Text(facts.getString("seller"), style = MaterialTheme.typography.titleMedium)
            Text("Signed record · Read only")
            SecondaryButton("Back to weeks", { selected = null }, Modifier.fillMaxWidth())
        } else if (audits.isEmpty()) Text("Nothing to count yet. Tap Refresh after the salesman records this week's stock.")
        else audits.forEach { a ->
            val f = a.optJSONObject("facts") ?: a.getJSONObject("basis")
            FieldButton({ selected = a.getString("weekId") }, Modifier.fillMaxWidth().testTag("checker-week-${a.getString("weekId")}")) {
                val status = if (a.getBoolean("locked")) "Checked by warehouse manager" else if (!a.isNull("check") && a.has("check")) "Count checked" else "Awaiting checker"
                Text("${f.getString("seller")} · $status")
            }
        }
    }
}

@Composable
private fun CheckerCountEditor(c: FieldController, audit: JSONObject, modifier: Modifier, onBack: () -> Unit, onSaved: () -> Unit) {
    val scope = rememberCoroutineScope()
    val scroll = rememberScrollState()
    val values = remember { mutableStateMapOf<String, String>() }
    var sign by remember { mutableStateOf<JSONObject?>(null) }
    var message by remember { mutableStateOf<String?>(null) }
    val basis = audit.getJSONObject("basis")
    val lines = StockRequests.objects(basis.getJSONArray("lines"))
    val draft = rememberFormDraft(c, "checker:${audit.getString("weekId")}") { o ->
        o.optJSONObject("values")?.let { v -> v.keys().forEach { values[it] = v.getString(it) } }
    }
    Column(modifier.fillMaxSize()) {
        Column(Modifier.weight(1f).verticalScroll(scroll).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("Checker count", style = MaterialTheme.typography.titleLarge)
            SecondaryButton("Back to weeks", onBack, Modifier.fillMaxWidth())
            Text(basis.getString("seller"), style = MaterialTheme.typography.titleMedium)
            Text(StockRequests.weekLabel(basis.optString("weekStart")))
            Text("Enter each count. Use 0 when there is none.")
            lines.forEach { line ->
                val id = line.getString("productId")
                HorizontalDivider()
                Text(line.getString("name"), style = MaterialTheme.typography.titleMedium)
                Text("Loaded ${line.getLong("loadedBase")} · Sold ${line.getLong("soldBase")} · Received at depot ${line.getLong("returnedBase")}")
                for ((field, label) in CheckerCount.fields) FieldTextField(values["$id:$field"].orEmpty(),
                    { values["$id:$field"] = it; message = null }, label = { Text(label) }, singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    modifier = Modifier.fillMaxWidth().testTag("checker-$id-$field"))
                FieldTextField(values["$id:reason"].orEmpty(), { values["$id:reason"] = it; message = null },
                    label = { Text("Reason if the count differs") }, modifier = Modifier.fillMaxWidth())
            }
            AuditSignature("Checker signature") { sign = it; message = null }
        }
        ActionBar {
            message?.let { NoticeCard(it, tone = Look.Tone.BAD, textTag = "checker-message") }
            PrimaryBottomButton(if (c.busy) "Saving…" else "Save count", {
                val payload = try { CheckerCount.payload(audit, values, sign) }
                    catch (e: IllegalArgumentException) { message = e.message; null }
                if (payload == null && sign == null) scope.launch { scroll.animateScrollTo(scroll.maxValue) }
                if (payload != null) scope.launch {
                    c.queueDomain(CheckerCount.OP, payload, audit.getString("weekId")).join()
                    if (c.error == null) { draft.clear(); onSaved() } else message = c.error
                }
            }, Modifier.testTag("checker-save"), !c.busy && draft.loaded)
            FormDraftControls(draft, JSONObject().put("values", JSONObject(values.toMap())), !c.busy)
        }
    }
}
