package com.sunpride.field.sell.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import com.sunpride.field.sell.pos.*

/** Cash and stock stay explicit; office receipt is not a phone departure gate. */
@Composable fun CloseTripScreen(c: VanController) {
    val summary = c.closeSummary
    val draft = c.closeDraft
    val checklist = summary?.checklist
    val policy = TripCloseRules.policy(c.policy)
    val km = draft.odometer.takeIf { it.isNotBlank() }?.toDoubleOrNull()
    val odometerValid = draft.odometer.isBlank() || km != null && TripCloseRules.validOdometer(km,summary?.startOdometerKm)
    val needsReview = checklist != null && TripCloseRules.needsReview(checklist,policy)
    val held = c.heldOf(HeldCartRules.SURFACE_VAN)
    LaunchedEffect(Unit) { c.refreshHeld() }
    val saved = summary?.saved != null
    val ready = checklist?.ready == true && odometerValid && TripCloseRules.validNote(draft.note) && (!needsReview || draft.reviewed) && held.isEmpty()
    val left = if (saved) null else checklist?.let { VanRules.closeLeftToDo(it,held.size,odometerValid,TripCloseRules.validNote(draft.note),needsReview && !draft.reviewed) }
    ScreenFrame("End day",c::back,action = if (saved) "Done" else "End day",actionTag = "close-trip",
        enabled = saved || ready && !c.busy,onAction = { if (saved) c.back() else c.closeTrip() },message = c.message,
        bottomContent = left?.let { text -> { Text(text,style = MaterialTheme.typography.bodyLarge,modifier = Modifier.testTag("close-left")) } }) {
        when {
            summary == null -> Text("Opening…")
            saved -> {
                Text("Day ended",style = MaterialTheme.typography.headlineMedium,modifier = Modifier.testTag("close-saved"))
                Text("Hand over cash and remaining stock.")
                SecondaryButton("Receipts",{ c.open(Page.RECEIPTS) },Modifier.testTag("close-go-receipts"))
            }
            else -> {
                if (held.isNotEmpty()) SecondaryButton("Finish ${held.size} carts",{ c.open(Page.CUSTOMERS) },Modifier.testTag("close-held"))
                SectionCard("Counts") {
                    SecondaryButton(if (c.cashCounted) "Cash counted ✓" else "Count cash",{ c.open(Page.CASH) },Modifier.testTag("close-go-cash"),!c.busy)
                    SecondaryButton(if (c.stockCounted) "Stock counted ✓" else "Count stock",{ c.open(Page.STOCK_COUNT) },Modifier.testTag("close-go-stock"),!c.busy)
                }
                if (checklist!!.exceptions.isNotEmpty()) SectionCard("Check") {
                    checklist.exceptions.forEach { e ->
                        Text(when(e.kind) {
                            CloseExceptionKind.UNPRINTED_RECEIPTS -> "${e.amount} unprinted receipts"
                            CloseExceptionKind.OFFICE_REFUSED -> "${e.amount} records to check"
                            CloseExceptionKind.CASH_DIFFERENCE -> "Cash difference · ${PosMoney.format(e.amount,"PHP")}"
                            CloseExceptionKind.STOCK_DIFFERENCE -> "${e.amount} stock differences"
                        },Modifier.testTag("close-exception-${e.kind.wire}"))
                    }
                    if (checklist.exceptions.any { it.kind == CloseExceptionKind.UNPRINTED_RECEIPTS })
                        SecondaryButton("Receipts",{ c.open(Page.RECEIPTS) },Modifier.testTag("close-go-receipts"))
                    if (needsReview) Confirmation("I checked",draft.reviewed,{ c.editClose(draft.copy(reviewed = it)) },"close-reviewed")
                }
                LabeledField("Odometer · km",draft.odometer,{ c.editClose(draft.copy(odometer = it)) },"close-odometer",numeric = true,maxLength = 20,enabled = !c.busy)
                if (!odometerValid) Text("Check the reading or leave it blank.",Modifier.testTag("close-odometer-invalid"))
                LabeledField("Note",draft.note,{ c.editClose(draft.copy(note = it)) },"close-note",enabled = !c.busy,maxLength = 300)
            }
        }
    }
}
