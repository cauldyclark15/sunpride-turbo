package com.sunpride.field.ui.truckstock

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.text.input.KeyboardType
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

/** SP-0227: this week's loaded stock and the Saturday count. Saved on the phone, sent by the usual sync. */
@Composable
fun TruckStockScreen(c: FieldController, modifier: Modifier = Modifier) {
    val life = c.sapMasterLifetime(); val scope = rememberCoroutineScope()
    var data by remember(life) { mutableStateOf<JSONObject?>(null) }
    var refresh by remember { mutableStateOf(1) }
    var loading by remember { mutableStateOf(false) }
    val counts = remember(life, data?.optJSONObject("week")?.optString("id")) { mutableStateMapOf<String, String>() }
    val reasons = remember(life, data?.optJSONObject("week")?.optString("id")) { mutableStateMapOf<String, String?>() }
    val notes = remember(life, data?.optJSONObject("week")?.optString("id")) { mutableStateMapOf<String, String>() }
    val conditions = remember(life, data?.optJSONObject("week")?.optString("id")) { mutableStateMapOf<String, String>() }
    var message by remember(life) { mutableStateOf<String?>(null) }
    var saved by remember { mutableStateOf<String?>(null) }
    var flagged by remember(life) { mutableStateOf<Set<String>>(emptySet()) }
    val scroll = rememberScrollState()
    LaunchedEffect(life, refresh, c.today.lastSynced) {
        loading = true; val before = life
        val next = try { withContext(Dispatchers.IO) { c.domainForms(TruckStock.KIND, true) } }
            catch (e: Exception) { if (e is kotlinx.coroutines.CancellationException) throw e; null }
        if (before == c.sapMasterLifetime()) data = next
        loading = false
    }
    val now = System.currentTimeMillis()
    val d = data?.takeIf { it.optLong("authorizationExpiresAt") > now }
    val week = runCatching { TruckStock.decode(d) }.getOrNull()
    var sign by remember(life, week?.id) { mutableStateOf<JSONObject?>(null) }
    val draft=rememberFormDraft(c,"truck-stock:${week?.id ?: "none"}") { o ->
        fun restore(key:String,target:MutableMap<String,String>){ o.optJSONObject(key)?.let { a->a.keys().forEach { target[it]=a.getString(it) } } }
        restore("counts",counts);restore("notes",notes);restore("conditions",conditions)
        o.optJSONObject("reasons")?.let { a->a.keys().forEach { reasons[it]=if(a.isNull(it))null else a.getString(it) } }
    }
    LaunchedEffect(week?.id, week?.status) {
        week?.lines?.forEach { l ->
            if (l.counted != null && counts[l.productId] == null) counts[l.productId] = l.counted.toString()
            if (l.reasonId != null && reasons[l.productId] == null) reasons[l.productId] = l.reasonId
            if (l.note != null && notes[l.productId] == null) notes[l.productId] = l.note
            l.remainingStock?.forEach { (kind, value) -> if (conditions["${l.productId}:$kind"] == null) conditions["${l.productId}:$kind"] = value.toString() }
        }
    }
    if (d?.optBoolean("canCheck") == true) {
        CheckerCountScreen(c, d, modifier) { refresh++ }
        return
    }
    Column(modifier.fillMaxSize().testTag("truck-stock")) {
      Column(Modifier.weight(1f).verticalScroll(scroll).padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text("Truck count", style = MaterialTheme.typography.titleLarge)
        NoticeCard("Count what is left, then sign and save.")
        FieldButton({ refresh++ }, Modifier.fillMaxWidth(), enabled = !loading && !c.busy) { Text(if (loading) "Refreshing…" else "Refresh") }
        c.error?.let { NoticeCard(it, tone = Look.Tone.BAD) }
        saved?.let { NoticeCard(it, tone = Look.Tone.GOOD, glyph = GlyphKind.CHECK, modifier = Modifier.testTag("truck-stock-saved")) }
        if (d == null) { NoticeCard(if (loading) "Loading truck stock…" else "Connect and tap Refresh to download your truck stock.",
            tone = Look.Tone.WARN, glyph = GlyphKind.LOCK); return@Column }
        if (week == null) { EmptyState("No truck stock this week", "Ask the warehouse to record your load, then tap Refresh.", GlyphKind.BOX); return@Column }
        val pending = d.optJSONArray("localOperations")?.let { a -> (0 until a.length()).count { a.getJSONObject(it).optString("state") in setOf("pending", "sending", "held") } } ?: 0
        Text(StockRequests.weekLabel(week.weekStart) + " · " + when (week.status) { "open" -> "Not counted yet"; "counted" -> "Counted, office to check"; else -> "Checked by the office" } +
            if (pending > 0) " · $pending waiting to send" else "", style = MaterialTheme.typography.titleSmall)
        val closed = week.status == "reviewed"
        for (line in week.lines) {
            HorizontalDivider(color = Look.hairline)
            Text(line.name, style = MaterialTheme.typography.titleMedium)
            Text("Asked ${line.requested} · Loaded ${line.served}" + (if (line.short > 0) " (${line.short} short)" else "") +
                (if (line.carried > 0) " · Carried ${line.carried}" else "") +
                " · Sold ${line.sold} · Should be left ${line.expectedLeft}", style = MaterialTheme.typography.bodySmall)
            val typed = counts[line.productId].orEmpty()
            FieldTextField(typed, { counts[line.productId] = it; message = null }, label = { Text("Counted left on truck") },
                modifier = Modifier.fillMaxWidth().testTag("truck-count-${line.code}"), enabled = !closed, singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number))
            val n = typed.trim().toLongOrNull()
            Text("Leftover / carried over", style = MaterialTheme.typography.labelLarge)
            for ((kind, label) in listOf("damaged" to "Damaged", "expired" to "Expired", "customerReturns" to "Customer returns")) {
                val key = "${line.productId}:$kind"
                FieldTextField(conditions[key].orEmpty(), { conditions[key] = it; message = null }, label = { Text(label) },
                    modifier = Modifier.fillMaxWidth().testTag("truck-$kind-${line.code}"), enabled = !closed, singleLine = true,
                    placeholder = { Text("0 if none") }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number))
            }
            val other = listOf("damaged", "expired", "customerReturns").sumOf { conditions["${line.productId}:$it"]?.toLongOrNull() ?: 0L }
            Text("Unsold · ${n?.minus(other)?.takeIf { it >= 0 } ?: "—"}", style = MaterialTheme.typography.bodyMedium)
            if (n != null) Text(TruckStock.difference(line, n), style = MaterialTheme.typography.bodyMedium)
            if (n != null && TruckStock.needsReason(line, n) || reasons[line.productId] != null) {
                Text("Reason", style = MaterialTheme.typography.labelLarge)
                if (line.productId in flagged) Text(TruckStock.REASON_MISSING, color = MaterialTheme.colorScheme.error,
                    style = MaterialTheme.typography.bodyMedium, modifier = Modifier.testTag("truck-reason-missing-${line.code}"))
                for (r in week.reasons) ChoiceRow(r.name, reasons[line.productId] == r.id, { reasons[line.productId] = r.id; message = null; flagged = flagged - line.productId }, enabled = !closed)
                FieldTextField(notes[line.productId].orEmpty(), { notes[line.productId] = it }, label = { Text("Note (optional)") },
                    modifier = Modifier.fillMaxWidth(), enabled = !closed)
            }
        }
        HorizontalDivider(color = Look.hairline)
        if (!closed) key(week.id) { AuditSignature("Salesman signature") { sign = it; message = null } }
      }
      if (week != null && d != null && week.status != "reviewed") ActionBar {
        FormDraftControls(draft,JSONObject().put("counts",JSONObject(counts.toMap())).put("reasons",JSONObject(reasons.toMap())).put("notes",JSONObject(notes.toMap())).put("conditions",JSONObject(conditions.toMap())),!c.busy)
        message?.let { NoticeCard(it, tone = Look.Tone.BAD, textTag = "truck-stock-message") }
        FieldButton({
            message = null; saved = null
            flagged = TruckStock.missingReasons(week, counts, reasons).toSet()
            if (flagged.isNotEmpty()) message = TruckStock.REASON_MISSING
            val payload = if (flagged.isNotEmpty()) null else try {
                require(sign != null) { "Sign in the box" }
                TruckStock.payload(week, counts, reasons, notes, conditions).put("signature", sign)
            } catch (e: IllegalArgumentException) { message = e.message; null }
            if (payload == null) scope.launch { scroll.animateScrollTo(if (sign == null && flagged.isEmpty()) scroll.maxValue else 0) }
            if (payload != null) scope.launch {
                c.queueDomain(TruckStock.OP, payload, week.id).join()
                if (c.error == null) { draft.clear(); saved = "Count saved. Send work, then the checker can check it." }
                data = withContext(Dispatchers.IO) { c.domainForms(TruckStock.KIND, false) } ?: data
            }
        }, Modifier.fillMaxWidth().testTag("truck-stock-save"), enabled = !c.busy && draft.loaded, primary = true) {
            Text(if (c.busy) "Saving…" else if (week.status == "open") "Save count" else "Save corrected count")
        }
      }
    }
}
