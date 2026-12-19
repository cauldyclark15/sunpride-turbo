package com.sunpride.field.census

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import com.sunpride.field.telemetry.LocalTrackedForm

/** No guessed tax treatment, typed identifiers or automatic default, even with one choice. */
internal class PricingProcedureChoices(val options: List<CustomerCapture.Option>) {
    fun selected(code: String): CustomerCapture.Option? = options.singleOrNull { it.code == code }

    fun guidance(value: String): String = when {
        options.isEmpty() -> "List missing. Connect, then reopen Add customer."
        value.isNotBlank() && selected(value) == null -> "Choice changed. Tap a listed procedure."
        selected(value) != null -> "${selected(value)!!.label}"
        else -> "Tap a pricing procedure."
    }
}

/** SP-0331: the short required list stays visible and a tap updates the form immediately.
 * A staged dialog answer could look selected but disappear on Back without the second confirmation. */
@Composable
internal fun PricingProcedurePicker(label: String, options: List<CustomerCapture.Option>, value: String,
    onChange: (String) -> Unit) {
    val tag = "customer-pricingProcedureCode"
    val choices = remember(options) { PricingProcedureChoices(options) }
    val tracked = LocalTrackedForm.current
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(label, style = MaterialTheme.typography.labelMedium, modifier = Modifier.testTag(tag))
        Text(choices.guidance(value), style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.testTag("$tag-help"))
        if (value.isNotBlank() && choices.selected(value) == null)
            Text("Saved answer: $value", style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.testTag("$tag-previous"))
        Column(Modifier.fillMaxWidth().selectableGroup()) {
            for (option in choices.options) {
                val chosen = choices.selected(value)?.code == option.code
                Row(Modifier.fillMaxWidth().heightIn(min = 56.dp)
                    .selectable(chosen, role = Role.RadioButton, onClick = {
                        tracked?.touch("pricingProcedureCode")
                        onChange(option.code)
                    }).testTag("$tag-option-${option.code}"), verticalAlignment = Alignment.CenterVertically) {
                    RadioButton(selected = chosen, onClick = null)
                    Text(option.label, modifier = Modifier.weight(1f).padding(start = 8.dp), style = MaterialTheme.typography.bodyLarge)
                }
            }
        }
    }
}
