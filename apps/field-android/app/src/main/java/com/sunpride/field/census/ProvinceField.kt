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

/** A filter never changes the saved answer or offers places outside the selected Region. */
internal class ProvinceChoices(g: CustomerCapture.Geography?, form: CustomerCapture.Form) {
    val options = if (g?.region(form.regionCode) == null) emptyList() else g.provincesOf(form.regionCode)
    val selected = options.singleOrNull { it.code == form.provinceCode }
    fun matching(query: String) = options.filter { pickerMatches(it.code to it.name, query) }
}

/** SP-0356: show the Region's provinces in the form; a single tap saves the code immediately.
 * No staged dialog choice, automatic selection or unlisted typed province. */
@Composable
internal fun ProvinceField(g: CustomerCapture.Geography?, form: CustomerCapture.Form, onChange: (String) -> Unit) {
    val tag = "customer-provinceCode"
    val choices = remember(g, form.regionCode, form.provinceCode) { ProvinceChoices(g, form) }
    var query by remember(form.regionCode, choices.options) { mutableStateOf("") }
    val shown = remember(choices, query) { choices.matching(query) }
    val tracked = LocalTrackedForm.current
    fun choose(code: String) { tracked?.touch("provinceCode"); onChange(code) }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(CustomerCapture.formLabel("provinceCode"), style = MaterialTheme.typography.labelMedium,
            modifier = Modifier.testTag(tag))
        Text(CustomerCapture.provinceHelp(form, g), style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.testTag("$tag-help"))
        Text(choices.selected?.let { "Selected: ${it.name} (${it.code})" } ?: "No province selected.",
            style = MaterialTheme.typography.bodyMedium, modifier = Modifier.testTag("$tag-selected"))
        if (form.provinceCode.isNotBlank() && choices.selected == null)
            Text("Saved answer: ${form.provinceCode}. Choose a province from the selected Region, or use Save as draft to check it later.",
                style = MaterialTheme.typography.bodySmall, modifier = Modifier.testTag("$tag-previous"))
        if (choices.options.isNotEmpty()) {
            FieldTextField(query, { query = it.take(60) }, label = { Text("Province name or code") }, singleLine = true, field = null,
                modifier = Modifier.fillMaxWidth().testTag("$tag-search"))
            Text("${shown.size} of ${choices.options.size} · Tap a province to select it",
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Column(Modifier.fillMaxWidth().selectableGroup()) {
                for (option in shown) {
                    val chosen = choices.selected?.code == option.code
                    Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).selectable(chosen, role = Role.RadioButton,
                        onClick = { choose(option.code) }).testTag("$tag-option-${option.code}"),
                        verticalAlignment = Alignment.CenterVertically) {
                        RadioButton(chosen, onClick = null)
                        Text("${option.name} (${option.code})", modifier = Modifier.weight(1f).padding(start = 8.dp),
                            style = MaterialTheme.typography.bodyLarge)
                    }
                }
            }
            if (shown.isEmpty()) Text("No matching province in this Region. Try its name or code, check Region, or use Save as draft to finish later.",
                style = MaterialTheme.typography.bodySmall, modifier = Modifier.testTag("$tag-no-match"))
        }
        if (form.provinceCode.isNotBlank()) TextButton({ choose("") }, Modifier.testTag("$tag-clear-draft")) {
            Text("Clear province for draft")
        }
    }
}
