package com.sunpride.field.census

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import com.sunpride.field.telemetry.LocalTrackedForm
import com.sunpride.field.ui.FieldTextField

/** The supplying plant is a deliberate choice, never the sales organization number or first result.
 * Search only changes the visible options; the saved choice survives filtering and draft reopen. */
internal class DeliveringPlantChoices(setup: CustomerCapture.Setup?, form: CustomerCapture.Form) {
    val options = CustomerCapture.detailOptions("deliveringPlantCode", setup, form)
    val value = form.detail("deliveringPlantCode").trim()
    val selected = options.singleOrNull { it.code == value }
    fun matching(query: String) = options.filter { pickerMatches(it.label, query) }
}

/** SP-0329: keep the required choice in the form instead of an easily dismissed search dialog.
 * A row tap writes the official string code at once. No automatic selection or typed fallback. */
@Composable
internal fun DeliveringPlantField(setup: CustomerCapture.Setup?, form: CustomerCapture.Form, onChange: (String) -> Unit,
    error: String?, modifier: Modifier = Modifier) {
    val key = "deliveringPlantCode"
    val tag = "customer-$key"
    val choices = remember(setup, form.salesOrgCode, form.detail(key)) { DeliveringPlantChoices(setup, form) }
    var query by remember(form.salesOrgCode, choices.options) { mutableStateOf("") }
    val shown = remember(choices, query) { choices.matching(query) }
    val tracked = LocalTrackedForm.current
    fun choose(code: String) { tracked?.touch(key); onChange(code) }
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(CustomerCapture.formLabel(key, setup, form), style = MaterialTheme.typography.labelMedium,
            modifier = Modifier.testTag(tag))
        Text(CustomerCapture.deliveringPlantHelp(setup, form), style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.testTag("$tag-help"))
        Text(choices.selected?.let { "Selected: ${it.label}" } ?: "No delivering plant selected.",
            style = MaterialTheme.typography.bodyMedium, modifier = Modifier.testTag("$tag-selected"))
        if (choices.value.isNotEmpty() && choices.selected == null)
            Text("Saved answer: ${form.detail(key)}. Choose a plant from this sales organization's list before submitting. Save as draft keeps this answer for later.",
                style = MaterialTheme.typography.bodySmall, modifier = Modifier.testTag("$tag-previous"))
        if (choices.options.isNotEmpty()) {
            FieldTextField(query, { query = it.take(60) }, label = { Text("Search by name or number") }, singleLine = true, field = null,
                modifier = Modifier.fillMaxWidth().testTag("$tag-search"))
            Text("${shown.size} of ${choices.options.size} · Tap the supplying plant to select it",
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Column(Modifier.fillMaxWidth().selectableGroup()) {
                for (option in shown) {
                    val chosen = choices.selected?.code == option.code
                    Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).selectable(chosen, role = Role.RadioButton,
                        onClick = { choose(option.code) }).testTag("$tag-option-${option.code}"),
                        verticalAlignment = Alignment.CenterVertically) {
                        RadioButton(chosen, onClick = null)
                        Text(option.label, modifier = Modifier.weight(1f).padding(start = 8.dp), style = MaterialTheme.typography.bodyLarge)
                    }
                }
            }
            if (shown.isEmpty()) Text("No matching plant. Search by name or number, or Save as draft and check with the office.",
                style = MaterialTheme.typography.bodySmall, modifier = Modifier.testTag("$tag-no-match"))
        }
        if (form.detail(key).isNotBlank()) TextButton({ choose("") }, Modifier.testTag("$tag-clear-draft")) { Text("Clear for draft") }
        error?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error,
            modifier = Modifier.testTag("customer-missing-$key")) }
    }
}
