package com.sunpride.field.ui.truckstock

import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.sunpride.field.ui.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.util.UUID

/** Requests and decisions remain in the encrypted field partition, just like Saturday counts. */
@Composable
fun StockRequestScreen(c: FieldController, modifier: Modifier = Modifier, initialId: String? = null) {
    val life = c.sapMasterLifetime()
    val scope = rememberCoroutineScope()
    var data by remember(life) { mutableStateOf<JSONObject?>(null) }
    var refresh by remember { mutableStateOf(0) }
    var selected by remember(life, initialId) { mutableStateOf(initialId) }
    var counts by remember { mutableStateOf(false) }
    var message by remember(life) { mutableStateOf<String?>(null) }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { }
    LaunchedEffect(life,refresh,c.today.lastSynced) {
        val next = try { withContext(Dispatchers.IO) { c.domainForms("truckweek",refresh > 0) } }
            catch(e:Exception) { if(e is kotlinx.coroutines.CancellationException)throw e;null }
        if (life == c.sapMasterLifetime()) data = next
    }
    if (data?.optBoolean("canCheck") == true) {
        TruckStockScreen(c, modifier)
        return
    }
    if (counts) {
        Column(modifier) { SecondaryButton("Stock requests", { counts = false }); TruckStockScreen(c,Modifier.weight(1f)) }
        return
    }
    val rows = StockRequests.objects(data?.optJSONArray("requests"))
    val current = rows.firstOrNull { it.getString("id") == selected }
    val pending = StockRequests.objects(data?.optJSONArray("localOperations")).filter { it.optString("kind") == StockRequests.OP && it.optString("state") != "done" }
    Column(modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),verticalArrangement=Arrangement.spacedBy(12.dp)) {
        Text("Stock requests",style=MaterialTheme.typography.titleLarge)
        Row(horizontalArrangement=Arrangement.spacedBy(8.dp)) {
            SecondaryButton("Refresh", { refresh++ })
            SecondaryButton("Truck count", { counts = true })
        }
        if (data == null) { Text("Sync once to load your products."); return@Column }
        val unread = rows.count { it.optBoolean("unread") }
        if (unread > 0) Text("$unread new decisions",Modifier.testTag("stock-request-badge"))
        if (pending.isNotEmpty()) Text("${pending.size} waiting to send",Modifier.testTag("stock-request-pending"))
        pending.forEach { p -> Text("${StockRequests.label(if(p.getJSONObject("payload").optBoolean("submit"))"submitted" else "draft")} · Saved on phone") }
        if (selected == null || (current == null && selected != "new")) {
            for (r in rows) {
                SecondaryButton("${r.optString("number")} · ${StockRequests.label(r.getString("status"))}${if(r.optBoolean("unread"))" · New" else ""}", {
                    selected=r.getString("id")
                    scope.launch { withContext(Dispatchers.IO) { c.markStockRequestSeen(r.getString("id"),r.getInt("revision")) }; refresh++ }
                },Modifier.fillMaxWidth().testTag("stock-request-${r.getString("id")}"))
            }
            SecondaryButton("Add request", { selected="new";message=null },Modifier.fillMaxWidth().testTag("stock-request-new"))
        } else SecondaryButton("All requests", { selected=null },Modifier.fillMaxWidth())
        if (selected != null && (current != null || selected=="new")) key(selected, current?.optInt("revision")) {
            var id by remember { mutableStateOf(current?.getString("id") ?: UUID.randomUUID().toString()) }
            val revision = current?.optInt("revision") ?: 0
            var vehicle by remember { mutableStateOf(current?.optString("vehicleId").orEmpty()) }
            var week by remember { mutableStateOf(current?.optString("weekStart") ?: StockRequests.weekStart()) }
            var search by remember { mutableStateOf("") }
            val quantities = remember { mutableStateMapOf<String,String>().apply { StockRequests.objects(current?.optJSONArray("lines")).forEach { put(it.getString("productId"),it.getLong("requestedBase").toString()) } } }
            var notes by remember { mutableStateOf(current?.optString("notes").orEmpty()) }
            val pullout = remember { mutableStateMapOf<String,String>().apply { StockRequests.objects(current?.optJSONArray("pullout")).forEach { put(it.getString("productId"),it.getLong("quantityBase").toString()) } } }
            val draft=rememberFormDraft(c,"stock-request:${current?.getString("id") ?: "new"}") { o ->
                id=o.optString("requestId",id)
                vehicle=o.optString("vehicleId",vehicle);week=o.optString("weekStart",week)
                notes=o.optString("notes",notes)
                o.optJSONObject("quantities")?.let { q -> q.keys().forEach { quantities[it]=q.getString(it) } }
                o.optJSONObject("pullout")?.let { q -> q.keys().forEach { pullout[it]=q.getString(it) } }
            }
            val editable = current == null || current.optString("status") in StockRequests.editable
            val queued = pending.any { it.optString("aggregateId")==id }
            if (current != null) {
                Text(current.optString("number"),style=MaterialTheme.typography.titleMedium)
                Text(StockRequests.label(current.getString("status")),style=MaterialTheme.typography.titleMedium)
                current.optString("rejectionReason").takeIf { it.isNotBlank() && it != "null" }?.let { Text(it,Modifier.testTag("stock-request-reason")) }
                StockRequests.objects(current.optJSONArray("lines")).forEach { l ->
                    Text(l.getString("name"),style=MaterialTheme.typography.titleSmall)
                    Text("Requested ${l.getLong("requestedBase")} · Approved ${if(l.isNull("approvedBase"))"—" else l.getLong("approvedBase")} · Served ${l.getLong("servedBase")} · Counted ${if(l.isNull("countedBase"))"—" else l.getLong("countedBase")}",style=MaterialTheme.typography.bodySmall)
                }
                Text("Remaining stock to pull out",style=MaterialTheme.typography.titleMedium)
                val remaining = StockRequests.objects(current.optJSONArray("pullout"))
                if (remaining.isEmpty()) Text("None requested")
                remaining.forEach { l -> Text("${l.getString("name")} · ${l.getLong("quantityBase")} ${l.getString("uomCode")}${if(l.optString("quantityScale","1")!="1")" / ${l.getString("quantityScale")}" else ""}",Modifier.testTag("stock-request-pullout-${l.getString("code")}")) }
                if (!editable) current.optString("notes").takeIf { it.isNotBlank() }?.let { Text(it) }
            }
            if (editable && !queued) {
                Text("Truck",style=MaterialTheme.typography.labelLarge)
                StockRequests.objects(data!!.optJSONArray("vehicles")).forEach { v -> ChoiceRow(v.getString("name"),vehicle==v.getString("id"),{vehicle=v.getString("id")}) }
                FieldTextField(week,{week=it},label={Text("Week starting Monday")},modifier=Modifier.fillMaxWidth())
                FieldTextField(search,{search=it},label={Text("Find product")},modifier=Modifier.fillMaxWidth())
                val matches=StockRequests.objects(data!!.optJSONArray("products")).filter {search.isBlank()||it.getString("name").contains(search,true)||it.getString("code").contains(search,true)}
                if(matches.size>50)Text("${matches.size} products · Search to narrow")
                Text("Extra stock needed",style=MaterialTheme.typography.titleMedium)
                matches.take(50).forEach { p ->
                    val pid=p.getString("id")
                    FieldTextField(quantities[pid].orEmpty(),{quantities[pid]=it},label={Text("${p.getString("name")} · ${p.getString("uom")}${if(p.optString("quantityScale","1")!="1")" / ${p.getString("quantityScale")}" else ""}")},modifier=Modifier.fillMaxWidth().testTag("request-qty-${p.getString("code")}"))
                }
                Text("Remaining stock to pull out",style=MaterialTheme.typography.titleMedium)
                matches.take(50).forEach { p ->
                    val pid=p.getString("id")
                    FieldTextField(pullout[pid].orEmpty(),{pullout[pid]=it},label={Text("${p.getString("name")} · ${p.getString("uom")}${if(p.optString("quantityScale","1")!="1")" / ${p.getString("quantityScale")}" else ""}")},modifier=Modifier.fillMaxWidth().testTag("request-pullout-${p.getString("code")}"))
                }
                FieldTextField(notes,{notes=it},label={Text("Notes (optional)")},modifier=Modifier.fillMaxWidth().testTag("request-notes"))
                FormDraftControls(draft,JSONObject().put("requestId",id).put("vehicleId",vehicle).put("weekStart",week).put("quantities",JSONObject(quantities.toMap())).put("pullout",JSONObject(pullout.toMap())).put("notes",notes),!c.busy)
                FieldButton({
                    message=null
                    val payload=try { StockRequests.payload(id,revision,week,vehicle,quantities,true,pullout,notes) } catch(e:IllegalArgumentException) {message=e.message;null}
                    if(payload!=null)scope.launch {
                        c.queueDomain(StockRequests.OP,payload,id).join()
                        if(c.error==null){draft.clear();selected=null;message="Request saved";data=withContext(Dispatchers.IO){c.domainForms("truckweek",false)}}else message=c.error
                    }
                    if(Build.VERSION.SDK_INT>=33)permission.launch(Manifest.permission.POST_NOTIFICATIONS)
                },Modifier.fillMaxWidth().testTag("stock-request-submit"),enabled=!c.busy&&draft.loaded,primary=true){Text(if(current?.optString("status") in setOf("rejected","revised"))"Resubmit" else "Submit request")}
            }
            if (queued) Text("Sync before changing this request.")
        }
        message?.let {Text(it,Modifier.testTag("stock-request-message"))}
        Spacer(Modifier.height(16.dp))
    }
    LaunchedEffect(current?.optString("id"),current?.optInt("revision")) {
        current?.let { withContext(Dispatchers.IO) { c.markStockRequestSeen(it.getString("id"),it.getInt("revision")) } }
    }
}
