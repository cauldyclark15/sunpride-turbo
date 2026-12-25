package com.sunpride.field.sell.ui

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.sunpride.callflow.CallFlowEngine
import org.json.JSONObject

@OptIn(ExperimentalLayoutApi::class)
@Composable fun VanCallPanel(c: VanController, onNoSaleChanged: (Boolean)->Unit = {}) {
    val customer = c.selectedCustomer ?: return
    val flow = c.callFlow ?: return
    val context = LocalContext.current
    var noSale by remember(customer.outletId) { mutableStateOf(false) }
    var reason by remember(customer.outletId) { mutableStateOf("") }
    var shortReason by remember(customer.outletId) { mutableStateOf("") }
    var observation by remember(customer.outletId) { mutableStateOf("") }
    var pendingKind by remember { mutableStateOf("call.start") }
    val current = c.currentCall
    val openHere = current?.optString("outletId") == customer.outletId
    var note by remember(customer.outletId) { mutableStateOf("") }
    fun options() = JSONObject().put("zeroSaleReason",reason).put("shortCallReason",shortReason).put("note",note)
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        c.recordCallFlow(pendingKind,context,options())
    }
    fun record(kind: String) {
        pendingKind = kind
        if (c.callLocationSource == null && ContextCompat.checkSelfPermission(context,Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED)
            permission.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION,Manifest.permission.ACCESS_COARSE_LOCATION))
        else c.recordCallFlow(kind,context,options())
    }
    SectionCard("Visit") {
        when {
            !openHere && current == null && c.openElsewhere == null -> SecondaryButton("Start visit",{record("call.start")},Modifier.testTag("callflow-start"),!c.busy)
            // SP-0435: the Store screen's big button opens the named store.
            !openHere -> Text(com.sunpride.field.sell.storage.openVisitMessage(c.openElsewhere?.name),Modifier.testTag("callflow-state"))
            else -> {
                if (flow.getJSONObject("definition").optString("channelProfile") == "driver_delivery") DriverDeliveryPanel(c)
                if (CallFlowEngine.keyFor(flow,"stock_check") != null) {
                    LabeledField("Stock check",observation,{observation=it},"callflow-stock-observation")
                    SecondaryButton("Save check",{c.recordCallFlowStep(JSONObject().put("adapter","stock_check").put("observation",observation))},Modifier.testTag("callflow-stock"),!c.busy && observation.isNotBlank())
                }
                if (CallFlowEngine.keyFor(flow,"evidence") != null) VanCallEvidenceButton(c)
                SecondaryButton("No sale",{noSale = !noSale;onNoSaleChanged(noSale)},Modifier.testTag("callflow-no-sale"),!c.busy)
                if (noSale) FlowRow(horizontalArrangement=Arrangement.spacedBy(8.dp)) {
                    CallFlowEngine.objects(flow.getJSONArray("reasons")).forEach { choice ->
                        FilterChip(selected = reason == choice.getString("code"),onClick = {reason=choice.getString("code")},label = {Text(choice.getString("label"))},
                            modifier = Modifier.heightIn(min=48.dp).testTag("callflow-zero-${choice.getString("code")}"))
                    }
                }
                if (flow.getJSONObject("policy").getLong("minDwellMs") > 0)
                    LabeledField("Short visit reason",shortReason,{shortReason=it},"callflow-short")
                CompletedVisit(c,note){note=it}
                if(noSale) PrimaryBottomButton("Next store",{record("call.close")},!c.busy,"callflow-close")
                else SecondaryButton("Next store",{record("call.close")},Modifier.testTag("callflow-close"),!c.busy)
            }
        }
    }
}
