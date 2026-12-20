package com.sunpride.field.sell.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.platform.testTag
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.sunpride.field.sell.data.PaymentKind
import com.sunpride.field.sell.storage.SavedSale
import java.math.BigDecimal
import java.util.UUID

/** F-108/F-109/F-111: existing receipt screen, one local collection and frozen OR. */
@Composable fun CollectionDialog(c: VanController, saved: SavedSale, onClose: ()->Unit) {
    val id=remember(saved.receipt.saleId) {UUID.randomUUID().toString()}
    var amount by remember {mutableStateOf("")}
    var method by remember { mutableStateOf(c.paymentMethods.firstOrNull { it.kind == PaymentKind.CASH }?.code
        ?: c.paymentMethods.firstOrNull { it.kind != PaymentKind.CREDIT }?.code.orEmpty()) }
    var reference by remember {mutableStateOf("")}
    var attempted by remember {mutableStateOf(false)}
    val chosen=c.paymentMethods.firstOrNull {it.code==method && it.kind!=PaymentKind.CREDIT}
    val minor=runCatching { if(!Regex("[0-9]{1,10}(\\.[0-9]{1,2})?").matches(amount)) null else BigDecimal(amount).movePointRight(2).longValueExact() }.getOrNull()
    Dialog(onDismissRequest={if(!c.busy)onClose()},properties=DialogProperties(usePlatformDefaultWidth=false)) {
        Surface(Modifier.fillMaxWidth().padding(16.dp).statusBarsPadding().navigationBarsPadding().imePadding(),shape=SunprideTokens.shapes.large) {
            Column(Modifier.padding(16.dp),verticalArrangement=Arrangement.spacedBy(12.dp)) {
                Text("Collect payment",style=MaterialTheme.typography.titleLarge)
                Column(Modifier.weight(1f,false).verticalScroll(rememberScrollState()),verticalArrangement=Arrangement.spacedBy(8.dp)) {
                    Text(saved.receipt.customerName)
                    Text("Against invoice ${saved.receipt.receiptNumber}")
                    Text("Enter what you received. A receipt is saved with the payment.",style=MaterialTheme.typography.bodyMedium)
                    LabeledField("Amount received (₱)",amount,{amount=it},"collection-amount",enabled=!c.busy,maxLength=14,keyboardType=KeyboardType.Decimal)
                    c.paymentMethods.filter {it.kind!=PaymentKind.CREDIT}.forEach { option ->
                        Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).selectable(method == option.code, enabled = !c.busy,
                            role = Role.RadioButton, onClick = { method = option.code; reference = "" })
                            .testTag("collection-method-${option.code}"), verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                            RadioButton(selected = method == option.code, onClick = null, enabled = !c.busy)
                            Text(option.label, Modifier.weight(1f).padding(start = 8.dp))
                        }
                    }
                    if(chosen?.referenceRequired==true) LabeledField(chosen.referenceLabel?:"Payment reference",reference,{reference=it},"collection-reference",enabled=!c.busy,maxLength=40)
                    Text(if(chosen?.kind==PaymentKind.CASH) "Cash received is included in your cash count. No change is given on a collection." else "Recorded evidence only. Noncash payment stays awaiting office confirmation.")
                    if(attempted) c.message?.let {Text(it,color=MaterialTheme.colorScheme.error)}
                }
                PrimaryBottomButton("Save payment",{
                    attempted=true
                    minor?.let {c.recordCollection(id,saved.receipt.saleId,it,method,reference.takeIf {chosen?.referenceRequired==true},onClose)}
                },enabled=!c.busy && chosen!=null && minor!=null && minor>0 && (chosen.referenceRequired.not() || reference.isNotBlank()),tag="save-collection")
                SecondaryButton("Cancel",onClose,enabled=!c.busy)
            }
        }
    }
}
