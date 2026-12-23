package com.sunpride.field.ui.diagnosticvisit

import com.sunpride.field.ui.bottomSafe

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Switch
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.sunpride.field.ui.FieldController
import com.sunpride.field.ui.LabeledField
import com.sunpride.field.ui.ListRow
import com.sunpride.field.ui.PrimaryBottomButton
import com.sunpride.field.ui.SectionCard
import com.sunpride.field.ui.VisitDisplay
import kotlinx.coroutines.launch
import org.json.JSONObject

@Composable
fun DiagnosticVisitScreen(visit: VisitDisplay, controller: FieldController, location: VisitLocation,
    onBack: () -> Unit, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var reason by remember { mutableStateOf("") }
    var note by remember { mutableStateOf("") }
    var collectionAmount by remember { mutableStateOf("") }
    var collectionMethod by remember { mutableStateOf("cash") }
    var collectionReference by remember { mutableStateOf("") }
    var outcome by remember { mutableStateOf<String?>(null) }
    var reasonCode by remember { mutableStateOf("") }
    var sequenceReason by remember { mutableStateOf("") }
    var zeroSaleReason by remember { mutableStateOf("") }
    var shortCallReason by remember { mutableStateOf("") }
    var geofenceReason by remember { mutableStateOf("") }
    var locationNotice by remember { mutableStateOf<LocationNotice?>(null) }
    var capturing by remember { mutableStateOf(false) }
    var pendingKind by remember { mutableStateOf("visit.checkIn") }
    val draft = com.sunpride.field.ui.rememberFormDraft(controller, "visit:${visit.plannedVisitId ?: visit.outletId}") { o ->
        reason = o.optString("reason"); note = o.optString("note"); collectionAmount = o.optString("collectionAmount")
        collectionMethod = o.optString("collectionMethod", "cash"); collectionReference = o.optString("collectionReference")
        outcome = o.optString("outcome").takeIf { it.isNotBlank() }; reasonCode = o.optString("reasonCode")
        sequenceReason = o.optString("sequenceReason"); zeroSaleReason = o.optString("zeroSaleReason")
        shortCallReason = o.optString("shortCallReason"); geofenceReason = o.optString("geofenceReason")
    }
    suspend fun captureAndQueue(kind: String) {
        try {
            // Even a precise-permission denial may leave approximate/network location available.
            val capture = location.captureOrUnavailable()
            // F-106: the shared engine refuses weak, mock, stale or outside-radius fixes before outbox insertion.
            // FLD-080: NO fix at all (location off / no signal) still starts the call, flagged for supervisor review.
            // F-024: the client spec supersedes the legacy mock-fix exception. No check-in is queued.
            if (kind == "visit.checkIn" && (capture as? LocationCapture.Captured)?.fix?.mockSignal == true) {
                locationNotice = LocationNotice("Check-in refused. Turn off mock location and try again.", true)
                controller.queueMockRefusal(visit.outletId).join()
                return
            }
            locationNotice = LocationAssessment.notice(capture, System.currentTimeMillis())
            controller.queueDiagnostic(kind, if (kind == "visit.checkIn") reason else reasonCode,
                null, if (kind == "visit.checkOut") outcome else null, capture.wire,
                JSONObject().put("sequenceReason",sequenceReason).put("zeroSaleReason",zeroSaleReason).put("shortCallReason",shortCallReason)
                    .apply { capture.unavailableWire?.let { put("locationUnavailable", it) } }).join()
        } finally { capturing = false }
    }
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        com.sunpride.field.telemetry.Telemetry.permissions(context, it) // SP-0277
        scope.launch { captureAndQueue(pendingKind) }
    }
    fun record(kind: String) {
        locationNotice = null; capturing = true; pendingKind = kind
        // Ask for precise and approximate together so Android 12+ lets the person choose either.
        if (location.requiresPermission && ContextCompat.checkSelfPermission(context,
                Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED)
            launcher.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
        else scope.launch { captureAndQueue(kind) }
    }
    val related = controller.relatedCall(visit)
    val checkedIn = com.sunpride.field.storage.VisitCallRules.started(related)
    val checkedOut = com.sunpride.field.storage.VisitCallRules.closed(related) || controller.endedElsewhere(visit)
    val startFailure = controller.startFailure(visit)
    // SP-0432: name the visit that blocks Start, and open it with one tap when this phone can finish it.
    val blocking = if (!checkedIn && startFailure?.code == com.sunpride.field.storage.VisitRuleFailure.Code.CALL_OPEN)
        controller.openCall() else null
    val flow = controller.diagnosticFlow
    val canDeviate = flow != null && startFailure?.code == com.sunpride.field.storage.VisitRuleFailure.Code.MCP_ORDER
    val intents = controller.visitIntents(visit)
    val checklist = controller.activityChecklist(visit)
    val missing = com.sunpride.field.storage.ActivityRules.missing(checklist)
    val review = controller.endReview
    val result = if (checkedOut) controller.visitResult(visit) else null
    Column(modifier.fillMaxSize().bottomSafe().padding(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 12.dp)) {
        val scroll = rememberScrollState()
        androidx.compose.runtime.LaunchedEffect(controller.outsideRadius) {
            if (controller.outsideRadius) scroll.animateScrollTo(scroll.maxValue)
        }
        Column(Modifier.weight(1f).verticalScroll(scroll),
            verticalArrangement = Arrangement.spacedBy(12.dp)) {
            com.sunpride.field.ui.FormDraftControls(draft, JSONObject().put("reason", reason).put("note", note)
                .put("collectionAmount", collectionAmount).put("collectionMethod", collectionMethod).put("collectionReference", collectionReference)
                .put("outcome", outcome).put("reasonCode", reasonCode).put("sequenceReason", sequenceReason)
                .put("zeroSaleReason", zeroSaleReason).put("shortCallReason", shortCallReason).put("geofenceReason", geofenceReason), !controller.busy && !capturing)
            // The header names the store; this line says where the call stands.
            Text(listOfNotNull(visit.planned.takeUnless { it == "Scheduled" },
                when { checkedOut -> "Done"; checkedIn -> "In progress"; else -> "Not started" }).joinToString(" · "),
                style = MaterialTheme.typography.titleMedium, modifier = Modifier.testTag("diagnostic-title"))
            if (!checkedIn) SectionCard("Before you start") {
                com.sunpride.field.ui.ValueRow("Address", visit.address ?: "No address yet")
                visit.outletCode?.let { com.sunpride.field.ui.ValueRow("Outlet code", it) }
                visit.customerCode?.let { com.sunpride.field.ui.ValueRow("Customer code", it) }
                visit.agenda?.let { agenda ->
                    com.sunpride.field.ui.ValueRow("Last call", agenda.lastVisit ?: "None before today")
                    com.sunpride.field.ui.ValueRow("Open AR", agenda.arLabel)
                    if (agenda.objectives.isNotEmpty()) Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text("Call objectives", style = MaterialTheme.typography.labelLarge)
                        agenda.objectives.forEach { Text("• $it", style = MaterialTheme.typography.bodyMedium) }
                    }
                }
            }
            // Wave 1: no extra reason is needed to choose a customer.
            flow?.let { configured ->
                SectionCard(configured.getJSONObject("definition").getString("label")) {
                    com.sunpride.callflow.CallFlowEngine.objects(configured.getJSONObject("definition").getJSONArray("steps")).forEach { step ->
                        Text(step.getString("label") + if (step.getBoolean("required")) " · Required" else " · Optional",
                            Modifier.padding(horizontal = 16.dp,vertical = 4.dp),style = MaterialTheme.typography.bodySmall)
                    }
                }
                if (!checkedIn && canDeviate) LabeledField("Why visit out of sequence?",sequenceReason,{sequenceReason=it},
                    Modifier.fillMaxWidth().testTag("sequence-reason"))
                if (checkedIn && !checkedOut) {
                    // FLD-105: a missing no-order reason brings these choices into view with the reason inline.
                    val noOrderMissing = controller.diagnosticError == com.sunpride.callflow.CallFlowEngine.NO_ORDER_REASON && zeroSaleReason.isBlank()
                    val noOrderView = remember { androidx.compose.foundation.relocation.BringIntoViewRequester() }
                    androidx.compose.runtime.LaunchedEffect(noOrderMissing) { if (noOrderMissing) noOrderView.bringIntoView() }
                    SectionCard("No order this call", Modifier.testTag("no-order-reasons").bringIntoViewRequester(noOrderView)) {
                        if (noOrderMissing) Text(com.sunpride.callflow.CallFlowEngine.NO_ORDER_REASON,
                            Modifier.padding(horizontal = 16.dp, vertical = 8.dp).testTag("no-order-reason-error"),
                            color = MaterialTheme.colorScheme.error)
                        com.sunpride.callflow.CallFlowEngine.objects(configured.getJSONArray("reasons")).forEach { choice ->
                            ChoiceRow(choice.getString("label"),zeroSaleReason == choice.getString("code"),
                                { zeroSaleReason=choice.getString("code"); if (outcome == "nonproductive") reasonCode=zeroSaleReason; controller.cancelEnd() },
                                Modifier.testTag("zero-sale-${choice.getString("code")}"),!controller.busy)
                        }
                    }
                    LabeledField("Reason if shorter than ${configured.getJSONObject("policy").getLong("minDwellMs")/60000} min",shortCallReason,{shortCallReason=it;controller.cancelEnd()},
                        Modifier.fillMaxWidth().testTag("short-call-reason"))
                }
            }
            visit.agenda?.storeWork?.takeIf { it.activities.isNotEmpty() }?.let { work ->
                SectionCard(work.routineName?.let { "Planned activities · $it" } ?: "Planned activities") {
                    Text("Tick only what you actually did. Cash, orders and stock still need their own forms.", Modifier.padding(16.dp), style = MaterialTheme.typography.bodySmall)
                    work.activities.forEach { task ->
                        val (done, label) = com.sunpride.field.storage.StoreWork.state(task, related)
                        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                            androidx.compose.material3.Checkbox(checked = done, onCheckedChange = { value ->
                                controller.queueActivity(com.sunpride.field.storage.StoreWork.activity(task.activityId, value))
                            }, enabled = checkedIn && !checkedOut && !controller.busy, modifier = Modifier.testTag("store-activity-${task.activityId}"))
                            Column(Modifier.weight(1f).padding(4.dp)) { Text(task.name); Text(label, style = MaterialTheme.typography.bodySmall) }
                        }
                    }
                }
            }
            // AND-013: the visit's purposes drive which activity forms the backend rules require.
            if (checkedIn || visit.plannedVisitId != null) {
                if (intents.isNotEmpty()) Text("Purpose · " + intents.joinToString(", ") {
                    com.sunpride.field.storage.ActivityRules.intentLabel(it) },
                    style = MaterialTheme.typography.bodyMedium, modifier = Modifier.testTag("visit-intents"))
            } else SectionCard("Visit purpose") {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Choose one or more", style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant)
                    com.sunpride.field.storage.ActivityRules.INTENTS.forEach { intent ->
                        ChoiceRow(com.sunpride.field.storage.ActivityRules.intentLabel(intent), intent in intents,
                            { controller.toggleIntent(intent) }, Modifier.testTag("intent-$intent"), !controller.busy)
                    }
                }
            }
            val visibleChecklist = checklist.filterNot { flow?.getJSONObject("definition")?.optString("channelProfile")=="merchandiser" && it.kind in setOf("order_intent","promotion") }
            if (checkedIn && !checkedOut && visibleChecklist.isNotEmpty()) SectionCard("Activities") {
                visibleChecklist.forEach { item ->
                    val label = com.sunpride.field.storage.ActivityRules.kindLabel(item.kind)
                    val meta = when (item.status) {
                        com.sunpride.field.storage.ActivityRequirement.Status.DONE -> "Recorded"
                        com.sunpride.field.storage.ActivityRequirement.Status.UNAVAILABLE ->
                            "Not available on this phone" + if (item.required) " · noted for the office" else ""
                        else -> if (item.required) "Required" else "Optional"
                    }
                    val open: (() -> Unit)? = when {
                        item.status == com.sunpride.field.storage.ActivityRequirement.Status.UNAVAILABLE -> null
                        item.kind == "note" -> null // the Note card below
                        item.kind == "call_sheet" -> { { controller.openCallSheet() } }
                        item.kind == "order_intent" -> { { controller.openOrder() } }
                        else -> { { controller.openActivityForm(item.kind) } }
                    }
                    ListRow(label, meta, "activity", Modifier.testTag("activity-${item.kind}"),
                        trailingContent = if (item.status == com.sunpride.field.storage.ActivityRequirement.Status.DONE) ({
                            com.sunpride.field.ui.StatusChip("Recorded", com.sunpride.field.ui.Look.Tone.GOOD) }) else null,
                        onClick = open)
                }
            }
            if (checkedIn && !checkedOut) flow?.optJSONObject("retail")?.let { retail ->
                RetailAuditPanel(retail,controller.busy,controller.diagnosticPhotos.count { it.state in setOf("pending","uploaded") },
                    related.firstOrNull { it.first.kind == "visit.checkIn" }?.first?.clientVisitId ?: visit.outletId,
                    backend=controller.formDraftBackend()) { kind,data,onSaved ->
                    scope.launch {
                        if(kind=="issue_log" && !data.optBoolean("noneObserved")) {
                            val capture=location.captureOrUnavailable()
                            if(capture.wire==null) { locationNotice=LocationAssessment.notice(capture,System.currentTimeMillis());return@launch }
                            data.put("geo",capture.wire)
                        }
                        controller.queueRetail(kind,data,onSaved).join()
                    }
                }
            }
            // AND-016: photos belong to the open call; after End they stay listed until uploaded.
            val photos = controller.diagnosticPhotos
            if (checkedIn && (!checkedOut || photos.isNotEmpty())) SectionCard("Photos · ${photos.size}",
                Modifier.testTag("visit-photos")) {
                Column {
                    photos.forEach { photo ->
                        ListRow(com.sunpride.field.storage.EvidencePhotos.label(photo.photoType, controller.diagnosticPhotoTypes),
                            com.sunpride.field.storage.EvidencePhotos.stateLabel(photo), "photo",
                            Modifier.semantics(mergeDescendants = true) {}.testTag("visit-photo"))
                    }
                    if (!checkedOut) ListRow("Take photo", "Store front, shelf, price tags and more", "photo",
                        Modifier.testTag("photo-open"), onClick = { controller.openPhotoCapture() })
                }
            }
            if (checkedIn && !checkedOut) {
                controller.retailCall?.let { call ->
                    SectionCard("Availability · required") {
                        Column(Modifier.padding(16.dp)) {
                            com.sunpride.retail.RetailAvailabilityStep(call,controller.busy,controller.retailSaved,
                                ordering = !controller.executionOnlyCall) { answers,quantities -> controller.saveRetail(answers,quantities) }
                        }
                    }
                }
                SectionCard("Call sheet") {
                    if (controller.diagnosticCallSheet == null) Text(
                        "No call sheet set up for this account yet. Ask your office.",
                        Modifier.padding(16.dp).testTag("call-sheet-unavailable"),
                        style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    else ListRow("Call sheet", "Quantities for this visit", "activity",
                        Modifier.testTag("call-sheet-open"), onClick = { controller.openCallSheet() })
                }
                // A merchandiser call takes no order; an older build's unsent draft still shows so it can be discarded.
                if (!controller.executionOnlyCall || controller.visitOrderDrafts.any { it.submittedRequestId == null }) SectionCard("Order") {
                    controller.visitOrderDrafts.forEach { draft ->
                        val status = controller.orderStatus(draft)
                        ListRow(if (draft.submittedRequestId == null) "Edit order" else "Order",
                            "${draft.lines.size} product${if (draft.lines.size == 1) "" else "s"} · ${status.label}" +
                                (controller.orderRejectionReason(draft)?.let { " · $it" } ?: ""),
                            "activity", Modifier.testTag(if (draft.submittedRequestId == null) "order-draft" else "order-sent"),
                            onClick = { controller.openOrder(draft.draftId) })
                    }
                    if (controller.executionOnlyCall) Text(
                        "This merchandising call takes no order. Open the draft and discard it.",
                        Modifier.padding(16.dp).testTag("order-execution-only"),
                        style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    else if (controller.diagnosticCallSheet == null) Text(
                        "No products set up for this account yet. Ask your office.",
                        Modifier.padding(16.dp).testTag("order-unavailable"),
                        style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    else ListRow("Add order", "Search this customer's products", "activity",
                        Modifier.testTag("order-new"), onClick = { controller.openOrder() })
                }
                SectionCard("Collection") {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("Record only money actually received. The office confirms it; this does not mark an invoice paid.", style = MaterialTheme.typography.bodySmall)
                        LabeledField("Amount received · pesos", collectionAmount, { collectionAmount = it }, Modifier.testTag("visit-collection-amount"))
                        com.sunpride.field.storage.VisitCollection.METHODS.forEach { method ->
                            ChoiceRow(method.replace('_', ' '), collectionMethod == method, { collectionMethod = method })
                        }
                        LabeledField("Reference (optional)", collectionReference, { collectionReference = it }, Modifier.testTag("visit-collection-reference"))
                        com.sunpride.field.ui.SecondaryButton("Record collection", {
                            controller.recordCollection(collectionAmount, collectionMethod, collectionReference)
                        }, enabled = !controller.busy, modifier = Modifier.testTag("visit-collection-save"))
                        related.filter { it.first.kind == com.sunpride.field.storage.VisitCollection.KIND }.forEach {
                            Text("Collection saved on this phone · ${com.sunpride.field.ui.syncstatus.SyncStatus.itemState(it.second)}", style = MaterialTheme.typography.bodySmall)
                        }
                    }
                }
                SectionCard("Note") {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Row {
                            androidx.compose.material3.OutlinedTextField(note, { note = it }, singleLine = true,
                                modifier = Modifier.fillMaxWidth().height(56.dp).testTag("diagnostic-note"),
                                placeholder = { Text("Add a note (optional)") },
                                shape = com.sunpride.field.ui.SunprideTokens.shapes.small,
                                textStyle = MaterialTheme.typography.bodyMedium,
                                colors = androidx.compose.material3.OutlinedTextFieldDefaults.colors(
                                    focusedBorderColor = MaterialTheme.colorScheme.outline.copy(alpha = 0.5f),
                                    unfocusedBorderColor = MaterialTheme.colorScheme.outline.copy(alpha = 0.28f)))
                        }
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                            com.sunpride.field.ui.SecondaryButton("Add note", onClick = {
                                controller.queueDiagnostic("visit.activity", null, note, null, null); note = ""
                            }, enabled = !controller.busy && note.isNotBlank(),
                                modifier = Modifier.testTag("diagnostic-add-note"))
                        }
                    }
                }
                SectionCard("How did the call go?") {
                    Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        // Two pills with a gap between them. A tap on the gap (or the control as a whole) flips the choice,
                        // which keeps the old single-control behaviour for the device tests; fingers hit a pill directly.
                        Row(Modifier.fillMaxWidth().testTag("diagnostic-outcome").pointerInput(outcome) {
                            detectTapGestures { outcome = if (outcome == "completed") "nonproductive" else "completed"; controller.cancelEnd() }
                        }, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            com.sunpride.field.ui.FilterPill("Completed", outcome == "completed",
                                { outcome = "completed"; controller.cancelEnd() }, Modifier.weight(1f).testTag("diagnostic-outcome-completed"))
                            com.sunpride.field.ui.FilterPill("Not productive", outcome == "nonproductive",
                                { outcome = "nonproductive"; controller.cancelEnd() }, Modifier.weight(1f).testTag("diagnostic-outcome-nonproductive"))
                        }
                        if (outcome == null) Text("Choose one to end the call.", style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
            // SP-0060: an unsent draft stays on this phone once the call ends; say so before End.
            val unsent = controller.visitOrderDrafts.count { it.submittedRequestId == null }
            if (checkedIn && !checkedOut && unsent > 0) Text(
                "$unsent order draft${if (unsent == 1) " is" else "s are"} not sent. Review and send before End call, " +
                    "or it stays on this phone.", color = MaterialTheme.colorScheme.onSurfaceVariant,
                style = MaterialTheme.typography.bodySmall, modifier = Modifier.testTag("order-unsent"))
            if (checkedIn && !checkedOut && outcome == "completed" && missing.isNotEmpty()) Text(
                "Still required: " + missing.joinToString(", ") { com.sunpride.field.storage.ActivityRules.kindLabel(it) },
                color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.testTag("activities-missing"))
            if (checkedIn && !checkedOut && outcome == "nonproductive") SectionCard("Nonproductive reason") {
                LabeledField("Reason code", reasonCode, { reasonCode = it; controller.cancelEnd() },
                    Modifier.fillMaxWidth().padding(16.dp).testTag("diagnostic-reason"))
            }
            // AND-017: confirm what End records; once queued the call cannot change on this phone.
            if (checkedIn && !checkedOut && review != null) SectionCard("Review and end", Modifier.testTag("end-review")) {
                Column {
                    com.sunpride.field.ui.ValueRow("Outcome", listOfNotNull(
                        com.sunpride.field.storage.VisitCompletion.outcomeLabel(review.outcome), review.reasonCode)
                        .joinToString(" · "), Modifier.semantics(mergeDescendants = true) {}.testTag("end-review-outcome"))
                    com.sunpride.field.ui.ValueRow("Time so far", "${review.minutes ?: 0} min")
                    com.sunpride.field.ui.ValueRow("Activities", review.recorded.takeIf { it.isNotEmpty() }
                        ?.joinToString(", ") { com.sunpride.field.storage.ActivityRules.kindLabel(it) } ?: "None recorded",
                        Modifier.semantics(mergeDescendants = true) {}.testTag("end-review-activities"))
                    if (review.officeReview.isNotEmpty()) com.sunpride.field.ui.ValueRow("Noted for the office",
                        review.officeReview.joinToString(", ") { com.sunpride.field.storage.ActivityRules.kindLabel(it) },
                        Modifier.semantics(mergeDescendants = true) {}.testTag("end-review-office"))
                    Text("Your location is recorded when you confirm. You can't change this call after it ends.",
                        Modifier.padding(16.dp), style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            if (checkedOut) SectionCard("Done", Modifier.testTag("visit-result")) {
                Column {
                    result?.let { r ->
                        com.sunpride.field.ui.ValueRow("Outcome", listOfNotNull(
                            com.sunpride.field.storage.VisitCompletion.outcomeLabel(r.outcome), r.reasonCode)
                            .joinToString(" · "), Modifier.semantics(mergeDescendants = true) {}.testTag("result-outcome"))
                        com.sunpride.field.ui.ValueRow("Activities", r.recorded.takeIf { it.isNotEmpty() }
                            ?.joinToString(", ") { com.sunpride.field.storage.ActivityRules.kindLabel(it) } ?: "None recorded",
                            Modifier.semantics(mergeDescendants = true) {}.testTag("result-activities"))
                        if (r.officeReview.isNotEmpty()) com.sunpride.field.ui.ValueRow("Noted for the office",
                            r.officeReview.joinToString(", ") { com.sunpride.field.storage.ActivityRules.kindLabel(it) },
                            Modifier.semantics(mergeDescendants = true) {}.testTag("result-office"))
                        com.sunpride.field.ui.ValueRow("Sync", r.sync, Modifier.semantics(mergeDescendants = true) {}.testTag("result-sync"))
                        com.sunpride.field.storage.EvidencePhotos.summary(controller.diagnosticPhotos)?.let {
                            com.sunpride.field.ui.ValueRow("Photos", it,
                                Modifier.semantics(mergeDescendants = true) {}.testTag("result-photos"))
                        }
                        Text(r.location, Modifier.padding(horizontal = 16.dp, vertical = 10.dp)
                            .testTag(if (r.locationReview) "result-location-review" else "result-location"),
                            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    Text("Visit saved · ${com.sunpride.field.storage.VisitCallRules.timeSpent(related) ?: "0 min"}",
                        Modifier.padding(16.dp).testTag("call-time-spent"))
                }
            }
            if (checkedOut && controller.visitOrderDrafts.isNotEmpty()) SectionCard("Order") {
                controller.visitOrderDrafts.forEach { draft ->
                    ListRow(if (draft.submittedRequestId == null) "Order draft" else "Order",
                        "${draft.lines.size} product${if (draft.lines.size == 1) "" else "s"} · ${controller.orderStatus(draft).label}" +
                            (controller.orderRejectionReason(draft)?.let { " · $it" } ?: ""),
                        "activity", Modifier.testTag("order-draft-closed"),
                        onClick = if (draft.submittedRequestId == null) null else { { controller.openOrder(draft.draftId) } })
                }
            }
            // FLD-084 / F-106: an outside-radius Start or End needs a supervisor's approval before capture.
            // The request shows only after the phone refused a fix outside the radius, next to the refusal.
            if (flow != null && !checkedOut && controller.outsideRadius) SectionCard("Supervisor approval",
                Modifier.testTag("geofence-card")) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    LabeledField("Outside-radius exception reason", geofenceReason, { geofenceReason = it },
                        Modifier.fillMaxWidth().testTag("geofence-reason"))
                    com.sunpride.field.ui.SecondaryButton("Request supervisor approval",
                        { controller.requestCallGeofence(geofenceReason, checkedIn) },
                        Modifier.testTag("geofence-request"), enabled = !controller.busy && geofenceReason.isNotBlank())
                    Text("After approval, sync, then tap ${if (checkedIn) "End call" else "Start"} again.",
                        style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            if (!checkedIn) startFailure?.let {
                if (blocking == null && controller.openElsewhere() == null) Text(it.code.text, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.testTag("start-blocked"))
            }
            if (related.isNotEmpty()) SectionCard("Activity · ${related.size}") {
                related.forEach { (intent, state) ->
                    ListRow(when (intent.kind) {
                        "visit.checkIn" -> "Start"; "visit.activity" ->
                            com.sunpride.field.storage.ActivityRules.kindLabel(JSONObject(intent.serializedOperation)
                                .getJSONObject("payload").getJSONObject("activity").optString("kind"));
                        "visit.checkOut" -> "End call"; else -> "Visit action"
                    }, com.sunpride.field.ui.syncstatus.SyncStatus.itemState(state, controller.refusalCodes[intent.requestId]),
                        "activity", Modifier.testTag("diagnostic-operation"))
                }
            }
            locationNotice?.let { Text(it.text, style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.testTag(if (it.review) "location-review" else "location-recorded")) }
            controller.diagnosticError?.let { Text(it, color = MaterialTheme.colorScheme.error,
                modifier = Modifier.testTag("queue-error")) }
            androidx.compose.foundation.layout.Spacer(Modifier.height(16.dp).testTag("visit-bottom-space"))
        }
        // The reason a tap did nothing (no fix, outside the radius, a refused save) sits by the button, not at the end of the scroll.
        if (!checkedOut) {
            val pinned = controller.diagnosticError ?: locationNotice?.takeIf { it.review }?.text
            if (pinned != null) {
                androidx.compose.foundation.layout.Spacer(Modifier.height(8.dp))
                com.sunpride.field.ui.NoticeCard(pinned, tone = if (controller.diagnosticError != null) com.sunpride.field.ui.Look.Tone.BAD
                    else com.sunpride.field.ui.Look.Tone.WARN)
            }
            androidx.compose.foundation.layout.Spacer(Modifier.height(12.dp))
        }
        // SP-0434: a visit this phone never started (new phone or new sign-in) is ended from here.
        val elsewhere = if (checkedIn) null else controller.openElsewhere()
        elsewhere?.let {
            com.sunpride.field.ui.NoticeCard(
                "Visit still open at ${it.outletName}. It was started on another phone. Anything that phone has not sent yet will not be added.",
                tone = com.sunpride.field.ui.Look.Tone.WARN, textTag = "start-blocked")
            androidx.compose.foundation.layout.Spacer(Modifier.height(12.dp))
        }
        if (elsewhere == null) blocking?.let { (call, other) ->
            com.sunpride.field.ui.NoticeCard(
                if (call.onThisPhone) "Visit still open at ${other.outlet}. End it first."
                else "Visit still open at ${other.outlet}. It was not started on this phone. Connect to the internet, then open this store again to end it.",
                tone = com.sunpride.field.ui.Look.Tone.WARN, textTag = "start-blocked")
            androidx.compose.foundation.layout.Spacer(Modifier.height(12.dp))
        }
        if (elsewhere != null) PrimaryBottomButton("End that visit", { controller.endElsewhere() },
            Modifier.testTag("end-elsewhere-visit"), !controller.busy)
        else if (blocking?.first?.onThisPhone == true) PrimaryBottomButton("Open that visit",
            { controller.openDiagnostic(blocking.second) }, Modifier.testTag("open-blocking-visit"), !controller.busy)
        else if (!checkedIn && !checkedOut) PrimaryBottomButton(if (capturing) "Getting location…" else "Start", { record("visit.checkIn") }, Modifier.testTag("diagnostic-checkin"),
            !controller.busy && !capturing && (startFailure == null || canDeviate && sequenceReason.isNotBlank()) &&
                (visit.plannedVisitId != null || intents.isNotEmpty()))
        else if (!checkedOut && review != null) Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            com.sunpride.field.ui.SecondaryButton("Back", { controller.cancelEnd() },
                Modifier.weight(1f).testTag("end-review-back"), enabled = !controller.busy && !capturing)
            androidx.compose.foundation.layout.Box(Modifier.weight(2f)) {
                PrimaryBottomButton(if (capturing) "Getting location…" else "Confirm end", { record("visit.checkOut") }, Modifier.testTag("diagnostic-confirm-end"),
                    !controller.busy && !capturing)
            }
        }
        else if (!checkedOut) PrimaryBottomButton("End call", { controller.reviewEnd(outcome, reasonCode, zeroSaleReason) },
            Modifier.testTag("diagnostic-checkout"), !controller.busy && !capturing && outcome != null &&
                (outcome != "nonproductive" || reasonCode.isNotBlank()) && (outcome != "completed" || missing.isEmpty()))
    }
}
