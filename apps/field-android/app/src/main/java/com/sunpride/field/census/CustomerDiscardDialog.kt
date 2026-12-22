package com.sunpride.field.census

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.sunpride.field.ui.PrimaryBottomButton
import com.sunpride.field.ui.SecondaryButton

/** SP-0406: opening or dismissing this choice must never change the customer draft. */
@Composable
internal fun CustomerDiscardDialog(onKeepEditing: () -> Unit, onSaveDraft: () -> Unit, onDiscard: () -> Unit) {
    AlertDialog(
        onDismissRequest = onKeepEditing,
        title = { Text("Discard this draft?") },
        text = { Text("This removes the details in this draft. Save as draft if you want to finish it later.") },
        confirmButton = {
            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                PrimaryBottomButton("Keep editing", onKeepEditing, Modifier.testTag("customer-discard-keep"))
                SecondaryButton("Save as draft", onSaveDraft, Modifier.fillMaxWidth().testTag("customer-discard-save"))
                SecondaryButton("Discard draft", onDiscard, Modifier.fillMaxWidth().testTag("customer-discard-confirm"), danger = true)
            }
        },
        modifier = Modifier.testTag("customer-discard-dialog"),
    )
}
