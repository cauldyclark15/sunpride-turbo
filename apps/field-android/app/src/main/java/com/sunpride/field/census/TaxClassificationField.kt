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
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import com.sunpride.field.telemetry.LocalTrackedForm

/** SP-0316: show the short official list without hiding the required choice behind a menu.
 * No default or typed fallback: an unknown tax status belongs in a saved draft, not a guessed code. */
@Composable
internal fun TaxClassificationField(setup: CustomerCapture.Setup?, value: String, onChange: (String) -> Unit,
    error: String?, modifier: Modifier = Modifier) {
    val key = "taxClassificationCode"
    val options = CustomerCapture.refOptions(setup?.options(CustomerMaster.field(key).list!!).orEmpty())
    val selected = value.trim()
    val tracked = LocalTrackedForm.current
    val choice = options.firstOrNull { it.code == selected }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        // SP-0357: return to a compact heading, not a five-row group taller than the viewport.
        // Keep the missing answer and its correction above the options, including with the keyboard open.
        Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(CustomerCapture.formLabel(key), style = MaterialTheme.typography.labelMedium,
                modifier = Modifier.testTag("customer-$key"))
            Text(when {
                choice != null -> "Selected: ${choice.label}"
                selected.isEmpty() -> "No tax classification selected."
                else -> "No listed tax classification selected."
            }, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.testTag("customer-$key-selected"))
            error?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error,
                modifier = Modifier.testTag("customer-missing-$key")) }
            Text(CustomerCapture.taxClassificationHelp(setup),
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.testTag("customer-$key-help"))
            if (selected.isNotEmpty() && choice == null)
                Text("Saved answer: $value. Choose a classification from the list before submitting. Save as draft keeps this answer for later.",
                    style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.testTag("customer-$key-previous"))
        }
        Column(Modifier.fillMaxWidth().selectableGroup()) {
            for (option in options) {
                val chosen = selected == option.code
                Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).selectable(chosen, role = Role.RadioButton,
                    onClick = { tracked?.touch(key); onChange(option.code) }).testTag("customer-$key-option-${option.code}"),
                    verticalAlignment = Alignment.CenterVertically) {
                    RadioButton(chosen, onClick = null)
                    Text(option.label, modifier = Modifier.weight(1f).padding(start = 8.dp), style = MaterialTheme.typography.bodyLarge)
                }
            }
        }
    }
}
