package com.sunpride.field.ui.location

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.sunpride.field.location.EndReason
import com.sunpride.field.location.WorkDayView
import com.sunpride.field.ui.PrimaryBottomButton
import com.sunpride.field.ui.SecondaryButton
import com.sunpride.field.ui.SectionCard
import com.sunpride.field.ui.StatusPill
import com.sunpride.field.ui.ValueRow
import java.time.Instant
import java.time.format.DateTimeFormatter
import java.util.Locale

object LocationPermissionRequest {
    fun permissions(sdk: Int = android.os.Build.VERSION.SDK_INT): Array<String> = buildList {
        add(android.Manifest.permission.ACCESS_FINE_LOCATION); add(android.Manifest.permission.ACCESS_COARSE_LOCATION)
        if (sdk >= 33) add(android.Manifest.permission.POST_NOTIFICATIONS)
    }.toTypedArray()
}

/** Presentation only: work hours, permissions and consent rules are unchanged. */
object WorkDayCopy {
    private val clock = DateTimeFormatter.ofPattern("h:mm a", Locale.ENGLISH)
    fun time(ms: Long): String = Instant.ofEpochMilli(ms).atZone(com.sunpride.field.location.WorkHours.zone).format(clock)
    fun status(view: WorkDayView): String = when {
        view.sharing -> "Sharing since ${view.startedAt?.let(::time) ?: "today"}"
        view.started && !view.locationAllowed -> "Location off"
        !view.withinHours -> "Work hours · 5 AM–10 PM"
        view.endReason == EndReason.END_DAY -> "Day ended"
        view.endReason == EndReason.DAILY_CLOSE -> "Closed · 10 PM"
        else -> "Not started"
    }
    fun indicator(view: WorkDayView): String? = when {
        view.sharing -> "Location on"
        view.started && !view.locationAllowed -> "Location off"
        else -> null
    }
}

@Composable
fun LocationIndicator(view: WorkDayView, modifier: Modifier = Modifier) {
    val label = WorkDayCopy.indicator(view) ?: return
    StatusPill(label, modifier.testTag("location-indicator"), warning = !view.sharing)
}

@Composable
fun WorkDayCard(view: WorkDayView, busy: Boolean, onStart: () -> Unit, onEnd: () -> Unit,
    onAllowLocation: () -> Unit, modifier: Modifier = Modifier, onKeepSharing: (() -> Unit)? = null) {
    if (!view.available) return
    SectionCard("Work day", modifier.testTag("work-day")) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(WorkDayCopy.status(view), style = MaterialTheme.typography.bodyMedium,
                color = if (view.started && !view.locationAllowed) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.testTag("work-day-status"))
            when {
                view.started -> {
                    if (!view.locationAllowed) SecondaryButton("Allow location", onAllowLocation,
                        Modifier.fillMaxWidth().testTag("work-day-allow"), !busy)
                    if (onKeepSharing != null) SecondaryButton("Location settings", onKeepSharing,
                        Modifier.fillMaxWidth().testTag("work-day-battery"), !busy)
                    SecondaryButton("End day", onEnd, Modifier.fillMaxWidth().testTag("work-day-end"), !busy)
                }
                else -> PrimaryBottomButton("Start day", onStart, Modifier.testTag("work-day-start"), !busy && view.withinHours)
            }
        }
    }
}

/** Keep the prominent closed-app disclosure and all consent facts, without explanatory paragraphs. */
@Composable
fun LocationConsentScreen(onAgree: () -> Unit, onDecline: () -> Unit, modifier: Modifier = Modifier) {
    Column(modifier.fillMaxSize().padding(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 12.dp)) {
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("Share location?", style = MaterialTheme.typography.headlineMedium, modifier = Modifier.testTag("location-consent-title"))
            Text("Sunpride tracks work routes, even when this app is closed.", modifier = Modifier.testTag("location-consent-next"))
            SectionCard("During work only") {
                ValueRow("Starts", "Start day / first visit")
                ValueRow("Stops", "End day / sign out")
                ValueRow("Hours", "5 AM–10 PM")
                ValueRow("Reminder", "Always-on notification")
            }
            SectionCard("What is shared") {
                ValueRow("Position", "Location + accuracy")
                ValueRow("Movement", "Speed + direction")
                ValueRow("Phone", "Battery + time")
                ValueRow("Location check", "Fake-location detection")
            }
            SectionCard("Your privacy") {
                ValueRow("Visible to", "Sunpride office + area managers")
                ValueRow("Office", "View only")
                ValueRow("Outside Sunpride", "Never shared")
                ValueRow("Kept for", "90 days · then deleted")
                ValueRow("Your choice", "App works without sharing")
                ValueRow("When off", "Manager sees Location off")
                ValueRow("Change later", "Phone Settings")
                ValueRow("View / correct", "Ask Sunpride · RA 10173")
            }
        }
        Spacer(Modifier.height(12.dp))
        SecondaryButton("Not now", onDecline, Modifier.fillMaxWidth().testTag("location-consent-decline"))
        Spacer(Modifier.height(8.dp))
        PrimaryBottomButton("I agree", onAgree, Modifier.testTag("location-consent-agree"))
    }
}

@Composable
fun BatteryGuideScreen(view: com.sunpride.field.location.BatteryGuideView, onBattery: () -> Unit,
    onAutostart: () -> Unit, onDone: () -> Unit, modifier: Modifier = Modifier) {
    Column(modifier.fillMaxSize().padding(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 12.dp)) {
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            Text("Location settings", style = MaterialTheme.typography.headlineMedium, modifier = Modifier.testTag("battery-guide-title"))
            Text("Keep sharing until End day.", style = MaterialTheme.typography.bodyMedium)
            SectionCard("1. Battery", Modifier.testTag("battery-guide-battery-step")) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text(view.batteryStep, style = MaterialTheme.typography.bodyMedium)
                    Text(if (view.unrestricted) "Done" else "Not set", style = MaterialTheme.typography.bodySmall,
                        modifier = Modifier.testTag("battery-guide-battery-state"))
                    SecondaryButton("Battery settings", onBattery, Modifier.fillMaxWidth().testTag("battery-guide-battery"))
                }
            }
            if (view.autostart) SectionCard("2. Autostart", Modifier.testTag("battery-guide-autostart-step")) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text(view.autostartStep, style = MaterialTheme.typography.bodyMedium)
                    SecondaryButton("Autostart settings", onAutostart, Modifier.fillMaxWidth().testTag("battery-guide-autostart"))
                }
            }
        }
        Spacer(Modifier.height(12.dp))
        PrimaryBottomButton("Done", onDone, Modifier.testTag("battery-guide-done"))
    }
}
