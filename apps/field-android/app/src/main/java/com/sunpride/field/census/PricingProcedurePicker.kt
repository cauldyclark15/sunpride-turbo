package com.sunpride.field.census

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import com.sunpride.field.telemetry.LocalTrackedForm
import com.sunpride.field.ui.PickerField

/** SP-0313: no guessed tax treatment, typed identifiers or automatic default, even with one choice. */
internal class PricingProcedureChoices(val options: List<CustomerCapture.Option>) {
    fun selected(code: String): CustomerCapture.Option? = options.singleOrNull { it.code == code }

    fun guidance(value: String): String = when {
        options.isEmpty() -> "The pricing procedure list is not saved on this phone. Save as draft, connect to the internet, then reopen Add customer to download the list."
        value.isNotBlank() && selected(value) == null -> "The saved pricing procedure is not in the current list. Choose a listed procedure before submitting, or Save as draft to keep it for later."
        else -> "Choose the customer's pricing procedure before submitting for approval. If you are unsure, Save as draft and confirm it later."
    }
}

/** A deliberate, confirmed selection instead of an ambiguous required-field 'Leave blank' action. */
@Composable
internal fun PricingProcedurePicker(label: String, options: List<CustomerCapture.Option>, value: String,
    onChange: (String) -> Unit) {
    val tag = "customer-pricingProcedureCode"
    val choices = remember(options) { PricingProcedureChoices(options) }
    val tracked = LocalTrackedForm.current
    var expanded by remember { mutableStateOf(false) }
    var pending by remember { mutableStateOf("") }
    fun change(code: String) {
        tracked?.touch("pricingProcedureCode")
        onChange(code)
        expanded = false
    }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        PickerField(label, choices.selected(value)?.label ?: value.takeIf { it.isNotBlank() }, "Choose pricing procedure…", {
            pending = choices.selected(value)?.code.orEmpty()
            expanded = true
        }, Modifier.testTag(tag))
        Text(choices.guidance(value), style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.testTag("$tag-help"))
    }
    if (expanded) AlertDialog(onDismissRequest = { expanded = false }, title = { Text(label) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(choices.guidance(value))
                Column(Modifier.fillMaxWidth().heightIn(max = 320.dp).verticalScroll(rememberScrollState())) {
                    choices.options.forEach { option ->
                        Row(Modifier.fillMaxWidth().heightIn(min = 48.dp)
                            .selectable(pending == option.code, role = Role.RadioButton, onClick = { pending = option.code })
                            .testTag("$tag-option-${option.code}").padding(vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically) {
                            RadioButton(selected = pending == option.code, onClick = null)
                            Text(option.label, modifier = Modifier.padding(start = 8.dp))
                        }
                    }
                }
                if (value.isNotBlank()) TextButton({ change("") }, Modifier.testTag("$tag-clear-draft")) {
                    Text("Clear for draft")
                }
            }
        },
        confirmButton = {
            TextButton({ choices.selected(pending)?.let { change(it.code) } }, enabled = choices.selected(pending) != null,
                modifier = Modifier.testTag("$tag-confirm")) { Text("Use selected procedure") }
        },
        dismissButton = { TextButton({ expanded = false }, Modifier.testTag("$tag-cancel")) { Text("Cancel") } },
        modifier = Modifier.testTag("$tag-dialog"))
}
