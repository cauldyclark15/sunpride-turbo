package com.sunpride.field.ui.truckstock

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.sunpride.field.ui.*
import kotlinx.coroutines.launch
import org.json.JSONObject

@Composable fun CheckerCountScreen(c: FieldController, data: JSONObject, modifier: Modifier = Modifier, refresh: () -> Unit) {
    val audits = data.optJSONArray("checks")
    var selected by remember(data.toString()) { mutableStateOf<JSONObject?>(null) }
    var message by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    Column(modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp).navigationBarsPadding(),
        verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Checker count", style = MaterialTheme.typography.titleLarge)
        FieldButton(refresh, Modifier.fillMaxWidth(), enabled = !c.busy) { Text("Refresh") }
        message?.let { Text(it, modifier = Modifier.testTag("checker-message")) }
        if (selected == null) {
            if (audits == null || audits.length() == 0) Text("No stock weeks")
            else for (i in 0 until audits.length()) {
                val a = audits.getJSONObject(i)
                val f = a.optJSONObject("facts") ?: a.getJSONObject("basis")
                FieldButton({ selected = a }, Modifier.fillMaxWidth()) {
                    Text("${f.getString("seller")} · ${a.getString("status")}")
                }
            }
        } else key(selected!!.getString("weekId"), selected!!.optString("basisHash")) {
            val a = selected!!
            val f = a.optJSONObject("facts") ?: a.getJSONObject("basis")
            Text(f.getString("seller"), style = MaterialTheme.typography.titleMedium)
            FieldButton({ selected = null }) { Text("Back to weeks") }
            if (a.getBoolean("locked")) {
                Text("Signed record · Locked")
                Text(a.getString("status"))
            } else {
                val values = remember { mutableStateMapOf<String, String>() }
                var sign by remember { mutableStateOf<JSONObject?>(null) }
                val lines = a.getJSONObject("basis").getJSONArray("lines")
                val draft = rememberFormDraft(c, "checker:${a.getString("weekId")}") { o ->
                    o.optJSONObject("values")?.let { v -> v.keys().forEach { values[it] = v.getString(it) } }
                }
                for (i in 0 until lines.length()) {
                    val l = lines.getJSONObject(i); val id = l.getString("productId")
                    HorizontalDivider()
                    Text(l.getString("name"), style = MaterialTheme.typography.titleMedium)
                    Text("Loaded ${l.getLong("loadedBase")} · Net sold ${l.getLong("soldBase")} · Depot received ${l.getLong("returnedBase")}",
                        style = MaterialTheme.typography.bodySmall)
                    for ((field, label) in CheckerCount.fields) FieldTextField(values["$id:$field"].orEmpty(),
                        { values["$id:$field"] = it }, label = { Text(label) }, modifier = Modifier.fillMaxWidth())
                    FieldTextField(values["$id:reason"].orEmpty(), { values["$id:reason"] = it },
                        label = { Text("Reason for difference / stock left") }, modifier = Modifier.fillMaxWidth())
                }
                FormDraftControls(draft, JSONObject().put("values", JSONObject(values.toMap())), !c.busy)
                AuditSignature("Checker signature") { sign = it; message = null }
                FieldButton({
                    val payload = try { CheckerCount.payload(a, values, sign) } catch (e: IllegalArgumentException) {
                        message = e.message; null
                    }
                    if (payload != null) scope.launch {
                        c.queueDomain(CheckerCount.OP, payload, a.getString("weekId")).join()
                        if (c.error == null) { message = "Count saved"; selected = null } else message = c.error
                    }
                }, Modifier.fillMaxWidth().testTag("checker-save"), enabled = !c.busy, primary = true) { Text("Save count") }
            }
        }
        Spacer(Modifier.height(16.dp))
    }
}
