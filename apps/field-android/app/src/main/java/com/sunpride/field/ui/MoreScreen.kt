package com.sunpride.field.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.sunpride.field.ui.syncstatus.SyncStatus

/** Everyday tools. A missing callback hides only that row. */
@Composable
fun MoreScreen(
    status: SyncStatus, now: Long, onSync: () -> Unit, onAccount: () -> Unit, onSupport: () -> Unit,
    onCatalogue: () -> Unit, onWorkforce: (() -> Unit)?, onCollections: (() -> Unit)?, onIncentives: (() -> Unit)?,
    onSignOut: () -> Unit, modifier: Modifier = Modifier,
    onProfiles: (() -> Unit)? = null,
    onCensus: (() -> Unit)? = null, onJointCall: (() -> Unit)? = null, onTeam: (() -> Unit)? = null,
    onRemitCash: (() -> Unit)? = null,
    onBatteryGuide: (() -> Unit)? = null,
    onTruckStock: (() -> Unit)? = null,
    stockRequestUnread: Int = 0,
    modes: List<AppMode> = emptyList(), mode: AppMode? = null, onSwitchMode: ((AppMode) -> Unit)? = null,
) {
    var picking by rememberSaveable { mutableStateOf(false) }
    val canSwitch = onSwitchMode != null && modes.size > 1
    Column(modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Group("Your work") {
            ListRow("Products", "", "box", Modifier.testTag("catalogue-open"), onClick = onCatalogue)
            if (onCensus != null) { Rule(); ListRow("Add customer", "", "shop", Modifier.testTag("census-open"), onClick = onCensus) }
            if (onProfiles != null) { Rule(); ListRow("Customer profiles", "", "shop", Modifier.testTag("customer-profiles-open"), onClick = onProfiles) }
            if (onWorkforce != null) { Rule(); ListRow("Attendance", "", "clock", Modifier.testTag("workforce-open"), onClick = onWorkforce) }
            if (onCollections != null) { Rule(); ListRow("Collections", "", "cash", Modifier.testTag("collections-open"), onClick = onCollections) }
            if (onRemitCash != null) { Rule(); ListRow("Remit cash", "", "cash", Modifier.testTag("remit-open"), onClick = onRemitCash) }
            if (onTruckStock != null) { Rule(); ListRow(if(stockRequestUnread>0)"Truck stock · $stockRequestUnread new" else "Truck stock", "", "box", Modifier.testTag("truckstock-open"), onClick = onTruckStock) }
            if (onJointCall != null) { Rule(); ListRow("Work-With", "", "person", Modifier.testTag("jointcall-open"), onClick = onJointCall) }
            if (onTeam != null) { Rule(); ListRow("Your team", "", "team", Modifier.testTag("team-open"), onClick = onTeam) }
            if (onIncentives != null) { Rule(); ListRow("Earnings", "", "list", Modifier.testTag("earned-statements-open"), onClick = onIncentives) }
        }
        Group("This phone") {
            ListRow("Send work", status.label(now), "sync", Modifier.testTag("more-sync"), onClick = onSync)
            if (canSwitch) { Rule(); ListRow("Switch mode", mode?.label ?: "", "sliders", Modifier.testTag("more-switch-mode"), onClick = { picking = true }) }
            if (onBatteryGuide != null) { Rule(); ListRow("Location settings", "", "battery", Modifier.testTag("more-battery"), onClick = onBatteryGuide) }
        }
        Group("Account") {
            ListRow("Account", "", "person", Modifier.testTag("more-account"), onClick = onAccount)
            Rule(); ListRow("App details", "", "info", Modifier.testTag("more-support"), onClick = onSupport)
        }
        if (picking && canSwitch) SwitchModeDialog(modes, mode, onPick = { picked -> picking = false; onSwitchMode?.invoke(picked) },
            onDismiss = { picking = false })
        SecondaryButton("Sign out", onSignOut, Modifier.fillMaxWidth().testTag("more-sign-out"), danger = true)
    }
}

@Composable
private fun Group(title: String, content: @Composable () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        SectionTitle(title)
        LookCard { content() }
    }
}

@Composable
private fun Rule() = HorizontalDivider(Modifier.padding(start = 68.dp), color = Look.hairline.copy(alpha = 0.7f))

/** Choose only office-enabled modes; keep the original initial-choice behavior. */
@Composable
internal fun SwitchModeDialog(modes: List<AppMode>, current: AppMode?, onPick: (AppMode) -> Unit, onDismiss: () -> Unit,
    required: Boolean = false) {
    androidx.compose.material3.AlertDialog(onDismissRequest = onDismiss, modifier = Modifier.testTag("switch-mode-dialog"),
        title = { Text(if (required) "Choose mode" else "Switch mode") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                modes.forEach { m ->
                    ChoiceRow(m.label, selected = m == current, onClick = { onPick(m) },
                        modifier = Modifier.fillMaxWidth().testTag("switch-mode-${m.wire}"))
                }
            }
        },
        confirmButton = { if (!required) androidx.compose.material3.TextButton(onClick = onDismiss,
            modifier = Modifier.testTag("switch-mode-cancel")) { Text("Cancel") } })
}
