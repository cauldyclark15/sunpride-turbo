package com.sunpride.field.sell.ui

import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import com.sunpride.field.sell.pos.PosMoney

@Composable fun CompletedVisit(c: VanController,note: String,onNote: (String)->Unit) {
    var summary by remember(c.currentCall?.optString("clientCallId"),c.page) {mutableStateOf("")}
    LaunchedEffect(c.page,c.savedSales.size,c.currentCall?.optString("clientCallId")) {summary=c.repository.callSummary()}
    if(summary.isNotBlank()) Text(summary,Modifier.testTag("visit-summary"),style=MaterialTheme.typography.bodyMedium)
    LabeledField("Note · optional",note,onNote,"visit-note",maxLength=300)
}

@Composable fun RouteCashHandinCard(c: VanController) {
    val cash=c.routeDay?.optJSONObject("cashHandin") ?: return
    SectionCard("Cash hand-in") {
        Text("Expected · ${PosMoney.format(cash.getString("expectedMinor").toLong(),"PHP")}")
        Text("Counted · ${PosMoney.format(cash.getString("countedMinor").toLong(),"PHP")}")
        if(cash.optBoolean("saved")) Text("Hand-in saved",Modifier.testTag("route-cash-handed"))
        else PrimaryBottomButton("Hand in cash",c::handinRouteCash,!c.busy,"route-cash-handin")
    }
}
