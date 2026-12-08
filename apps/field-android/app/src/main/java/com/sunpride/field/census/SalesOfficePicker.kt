package com.sunpride.field.census

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import com.sunpride.field.telemetry.LocalTrackedForm
import com.sunpride.field.ui.FieldTextField
import com.sunpride.field.ui.PickerField

/** SP-0315: search is only a filter; tapping an official result commits its code immediately.
 * Missing lists/unknown older answers remain draft work, never an invented official office. */
@Composable
internal fun SalesOfficePicker(setup: CustomerCapture.Setup?, form: CustomerCapture.Form, onChange: (String) -> Unit) {
    val state = SalesOfficeSelection.state(setup, form)
    val tag = "customer-salesOfficeCode"
    val tracked = LocalTrackedForm.current
    var expanded by remember(form.salesOrgCode, state.options) { mutableStateOf(false) }
    fun choose(code: String) {
        tracked?.touch("salesOfficeCode")
        onChange(code)
        expanded = false
    }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        PickerField(CustomerCapture.formLabel("salesOfficeCode", setup, form),
            state.selected?.label ?: form.detail("salesOfficeCode").takeIf { it.isNotBlank() },
            "Choose Sales Office…", { expanded = true }, Modifier.testTag(tag))
        Text(state.guidance, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.testTag("$tag-help"))
    }
    if (expanded) {
        var query by remember { mutableStateOf("") }
        val shown = remember(query, state.options) { SalesOfficeSelection.search(state.options, query) }
        Dialog(onDismissRequest = { expanded = false }) {
            Surface(shape = RoundedCornerShape(20.dp), modifier = Modifier.fillMaxWidth().fillMaxHeight(0.85f)
                .imePadding().testTag("$tag-dialog")) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Sales Office", style = MaterialTheme.typography.titleMedium)
                    if (state.options.isNotEmpty()) {
                        Text("Search, then tap an office to select it. Searching alone does not select an office.",
                            style = MaterialTheme.typography.bodySmall)
                        FieldTextField(query, { query = it.take(60) }, label = { Text("Office name or code") }, singleLine = true,
                            field = null, modifier = Modifier.fillMaxWidth().testTag("$tag-search"))
                    }
                    Text(state.guidance, style = MaterialTheme.typography.bodySmall)
                    LazyColumn(Modifier.weight(1f)) {
                        items(shown, key = { it.code }) { option ->
                            Text(option.label, style = MaterialTheme.typography.bodyLarge,
                                modifier = Modifier.fillMaxWidth().clickable { choose(option.code) }
                                    .padding(vertical = 12.dp).testTag("$tag-option"))
                        }
                    }
                    if (shown.isEmpty() && state.options.isNotEmpty()) Text(
                        "No matching office. Try another name or code, or Save as draft and finish later.",
                        style = MaterialTheme.typography.bodySmall, modifier = Modifier.testTag("$tag-no-match"))
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                        if (form.detail("salesOfficeCode").isNotEmpty()) TextButton({ choose("") },
                            Modifier.testTag("$tag-clear")) { Text("Clear for draft") }
                        TextButton({ expanded = false }, Modifier.testTag("$tag-cancel")) { Text("Cancel") }
                    }
                }
            }
        }
    }
}
