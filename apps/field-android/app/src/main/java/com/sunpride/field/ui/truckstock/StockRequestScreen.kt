package com.sunpride.field.ui.truckstock

import android.Manifest
import android.app.DatePickerDialog
import android.os.Build
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.sunpride.field.ui.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.time.LocalDate
import java.time.temporal.TemporalAdjusters
import java.util.UUID

/** Requests and decisions stay in the encrypted field partition, including while disconnected. */
@Composable
fun StockRequestScreen(c: FieldController, modifier: Modifier = Modifier, initialId: String? = null) {
    val life = c.sapMasterLifetime()
    val scope = rememberCoroutineScope()
    var data by remember(life) { mutableStateOf<JSONObject?>(null) }
    var refresh by remember { mutableStateOf(0) }
    var loading by remember(life) { mutableStateOf(true) }
    var selected by remember(life, initialId) { mutableStateOf(initialId) }
    var counts by remember { mutableStateOf(false) }
    var message by remember(life) { mutableStateOf<String?>(null) }
    LaunchedEffect(life, refresh, c.today.lastSynced) {
        loading = true
        val next = try { withContext(Dispatchers.IO) { c.domainForms("truckweek", refresh > 0) } }
            catch (e: Exception) { if (e is kotlinx.coroutines.CancellationException) throw e; null }
        if (life == c.sapMasterLifetime()) { data = next; loading = false }
    }
    BackHandler(counts || selected != null) { if (counts) counts = false else selected = null }
    if (data?.optBoolean("canCheck") == true) { TruckStockScreen(c, modifier); return }
    if (counts) {
        Column(modifier.fillMaxSize()) {
            SecondaryButton("Back to stock requests", { counts = false }, Modifier.fillMaxWidth().padding(16.dp))
            TruckStockScreen(c, Modifier.weight(1f))
        }
        return
    }
    val rows = StockRequests.objects(data?.optJSONArray("requests"))
    val current = rows.firstOrNull { it.getString("id") == selected }
    LaunchedEffect(life, current?.optString("id"), current?.optInt("revision")) {
        current?.let { withContext(Dispatchers.IO) { c.markStockRequestSeen(it.getString("id"), it.getInt("revision")) } }
    }
    val pending = StockRequests.objects(data?.optJSONArray("localOperations")).filter {
        it.optString("kind") == StockRequests.OP && it.optString("state") != "done"
    }
    if (selected != null && data != null && (current != null || selected == "new")) {
        key(life, selected, current?.optInt("revision")) {
            StockRequestEditor(c, data!!, current, pending, modifier, onBack = { selected = null }, onSaved = {
                selected = null; message = "Request saved. It sends when there is signal."
                scope.launch { data = withContext(Dispatchers.IO) { c.domainForms("truckweek", false) } }
            })
        }
        return
    }
    Column(modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Stock requests", style = MaterialTheme.typography.titleLarge)
        message?.let { NoticeCard(it, tone = Look.Tone.GOOD, textTag = "stock-request-message") }
        if (data != null) PrimaryBottomButton("Add request", { selected = "new"; message = null },
            Modifier.testTag("stock-request-new"), !c.busy)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            SecondaryButton(if (loading) "Refreshing…" else "Refresh", { refresh++ }, Modifier.weight(1f), !loading && !c.busy)
            SecondaryButton("Truck count", { counts = true }, Modifier.weight(1f))
        }
        if (data == null) {
            NoticeCard(if (loading) "Loading your products…" else "Connect to download your products, then tap Refresh.")
            return@Column
        }
        val unread = rows.count { it.optBoolean("unread") }
        if (unread > 0) Text("$unread new decisions", Modifier.testTag("stock-request-badge"))
        if (pending.isNotEmpty()) {
            Text("${pending.size} waiting to send", Modifier.testTag("stock-request-pending"))
            Text("Saved on this phone. Sends when there is signal.", style = MaterialTheme.typography.bodyMedium)
        }
        if (rows.isEmpty() && pending.isEmpty()) Text("Need stock? Tap Add request. Your Channel Development Manager checks it.")
        rows.forEach { r ->
            ListRow(StockRequests.label(r.getString("status")), StockRequests.weekLabel(r.optString("weekStart")), "box",
                Modifier.testTag("stock-request-${r.getString("id")}"), trailing = if (r.optBoolean("unread")) "New" else null, onClick = {
                    selected = r.getString("id")
                })
        }
    }
}

@Composable
private fun StockRequestEditor(c: FieldController, data: JSONObject, current: JSONObject?, pending: List<JSONObject>,
    modifier: Modifier, onBack: () -> Unit, onSaved: () -> Unit) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { }
    var id by remember { mutableStateOf(current?.getString("id") ?: UUID.randomUUID().toString()) }
    val revision = current?.optInt("revision") ?: 0
    val vehicles = StockRequests.objects(data.optJSONArray("vehicles"))
    var vehicle by remember { mutableStateOf(current?.optString("vehicleId").orEmpty()) }
    var week by remember { mutableStateOf(current?.optString("weekStart") ?: StockRequests.weekStart()) }
    var search by remember { mutableStateOf("") }
    var message by remember { mutableStateOf<String?>(null) }
    val quantities = remember { mutableStateMapOf<String, String>().apply {
        StockRequests.objects(current?.optJSONArray("lines")).forEach { put(it.getString("productId"), it.getLong("requestedBase").toString()) }
    } }
    val draft = rememberFormDraft(c, "stock-request:${current?.getString("id") ?: "new"}") { o ->
        id = o.optString("requestId", id); vehicle = o.optString("vehicleId", vehicle); week = o.optString("weekStart", week)
        o.optJSONObject("quantities")?.let { q -> q.keys().forEach { quantities[it] = q.getString(it) } }
    }
    // Restore a saved choice first. Only a unique truck can be chosen without guessing.
    LaunchedEffect(draft.loaded, vehicles.toString()) {
        if (draft.loaded && vehicle.isBlank() && vehicles.size == 1) vehicle = vehicles.single().getString("id")
    }
    val editable = current == null || current.optString("status") in StockRequests.editable
    val queued = pending.any { it.optString("aggregateId") == id }
    Column(modifier.fillMaxSize()) {
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            SecondaryButton("All requests", onBack, Modifier.fillMaxWidth().testTag("stock-request-back"))
            Text(if (current == null) "Add stock request" else StockRequests.label(current.getString("status")), style = MaterialTheme.typography.titleLarge)
            if (current != null) {
                Text(StockRequests.weekLabel(week))
                current.optString("rejectionReason").takeIf { it.isNotBlank() && it != "null" }?.let { Text(it, Modifier.testTag("stock-request-reason")) }
                Text(when (current.optString("status")) {
                    "approved" -> "The warehouse can now prepare your stock."
                    "rejected", "revised" -> "Change the quantities below, then send again."
                    "submitted" -> "Your Channel Development Manager is checking this request."
                    else -> "Finish the quantities below, then send your request."
                })
                if (!editable) StockRequests.objects(current.optJSONArray("lines")).forEach { l ->
                    Text(l.getString("name"), style = MaterialTheme.typography.titleSmall)
                    Text("Asked ${l.getLong("requestedBase")} · Approved ${if (l.isNull("approvedBase")) "—" else l.getLong("approvedBase")} · Loaded ${l.getLong("servedBase")}")
                }
            }
            if (editable && !queued) {
                Text("Truck", style = MaterialTheme.typography.labelLarge)
                vehicles.forEach { v -> ChoiceRow(v.getString("name"), vehicle == v.getString("id"), { vehicle = v.getString("id") }) }
                if (vehicles.isEmpty()) NoticeCard("No truck is listed. Ask the office to add your truck, then refresh.")
                SecondaryButton(StockRequests.weekLabel(week) + " · Change", {
                    val day = runCatching { LocalDate.parse(week) }.getOrDefault(LocalDate.now())
                    DatePickerDialog(context, { _, year, month, date ->
                        week = LocalDate.of(year, month + 1, date).with(TemporalAdjusters.previousOrSame(java.time.DayOfWeek.MONDAY)).toString()
                    }, day.year, day.monthValue - 1, day.dayOfMonth).show()
                }, Modifier.fillMaxWidth().testTag("stock-request-week"))
                Text("Enter only the products you need. Leave the others blank.")
                FieldTextField(search, { search = it }, label = { Text("Find product") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                val matches = StockRequests.objects(data.optJSONArray("products")).filter {
                    search.isBlank() || it.getString("name").contains(search, true) || it.getString("code").contains(search, true)
                }
                if (matches.isEmpty()) Text(if (search.isBlank()) "No products yet. Go back and tap Refresh." else "No matching product. Try another name.")
                if (matches.size > 50) Text("${matches.size} products · Search to find yours")
                matches.take(50).forEach { p ->
                    FieldTextField(quantities[p.getString("id")].orEmpty(), { quantities[p.getString("id")] = it },
                        label = { Text("${p.getString("name")} · ${p.getString("uom")}${if (p.optString("quantityScale", "1") != "1") " / ${p.getString("quantityScale")}" else ""}") }, placeholder = { Text("Quantity") },
                        singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        modifier = Modifier.fillMaxWidth().testTag("request-qty-${p.getString("code")}"))
                }
            }
            if (queued) Text("Saved on this phone. Send work before changing this request.")
        }
        if (editable && !queued) ActionBar {
            message?.let { NoticeCard(it, tone = Look.Tone.BAD, textTag = "stock-request-message") }
            PrimaryBottomButton(if (c.busy) "Saving…" else if (current?.optString("status") in setOf("rejected", "revised")) "Send again" else "Send request", {
                message = null
                val payload = try { StockRequests.payload(id, revision, week, vehicle, quantities, true) }
                    catch (e: IllegalArgumentException) { message = e.message; null }
                if (payload != null) scope.launch {
                    c.queueDomain(StockRequests.OP, payload, id).join()
                    if (c.error == null) {
                        draft.clear(); onSaved()
                        if (Build.VERSION.SDK_INT >= 33) permission.launch(Manifest.permission.POST_NOTIFICATIONS)
                    } else message = c.error
                }
            }, Modifier.testTag("stock-request-submit"), !c.busy && draft.loaded)
            FormDraftControls(draft, JSONObject().put("requestId", id).put("vehicleId", vehicle).put("weekStart", week)
                .put("quantities", JSONObject(quantities.toMap())), !c.busy)
        }
    }
}
