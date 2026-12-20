package com.sunpride.field.sell.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.sunpride.field.sell.data.PaymentKind
import com.sunpride.field.sell.pos.PosMoney
import com.sunpride.field.sell.storage.SavedSale
import java.math.BigDecimal
import java.util.UUID

@Composable fun CollectionDialog(c: VanController, saved: SavedSale, onClose: ()->Unit) =
    CollectPaymentDialog(c,saved.receipt.saleId,saved.receipt.customerName,saved.receipt.receiptNumber,null,onClose)

@Composable fun CollectPaymentDialog(c: VanController, saleId: String, customer: String, number: String, remaining: Long?, onClose: ()->Unit) {
    val id=remember(saleId) {UUID.randomUUID().toString()}
    var amount by remember {mutableStateOf(remaining?.let {BigDecimal.valueOf(it,2).toPlainString()} ?: "")}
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
                    Text(customer);Text(number.takeLast(13),style=MaterialTheme.typography.bodySmall)
                    remaining?.let {Text("Balance · ${PosMoney.format(it,"PHP")}")}
                    LabeledField("Amount · ₱",amount,{amount=it},"collection-amount",enabled=!c.busy,maxLength=14,keyboardType=KeyboardType.Decimal)
                    FlowRow(horizontalArrangement=Arrangement.spacedBy(8.dp)) {
                        c.paymentMethods.filter {it.kind!=PaymentKind.CREDIT}.forEach { option ->
                            FilterChip(selected=method==option.code,onClick={method=option.code;reference=""},label={Text(option.label)},modifier=Modifier.heightIn(min=56.dp).testTag("collection-method-${option.code}"))
                        }
                    }
                    if(chosen?.referenceRequired==true) LabeledField("Reference",reference,{reference=it},"collection-reference",enabled=!c.busy,maxLength=40)
                }
                if(attempted) c.message?.let {Text(it,color=MaterialTheme.colorScheme.error)}
                PrimaryBottomButton("Save payment",{
                    attempted=true
                    minor?.let {c.recordCollection(id,saleId,it,method,reference.takeIf {chosen?.referenceRequired==true},onClose)}
                },enabled=!c.busy && chosen!=null && minor!=null && minor>0 && (remaining==null || minor<=remaining) && (chosen.referenceRequired.not() || reference.isNotBlank()),tag="save-collection")
                SecondaryButton("Cancel",onClose,enabled=!c.busy)
            }
        }
    }
}

@Composable fun RouteCollectionCard(c: VanController) {
    val customer=c.selectedCustomer ?: return
    var selected by remember(customer.outletId) {mutableStateOf<org.json.JSONObject?>(null)}
    val invoices=c.routeDay?.optJSONArray("receivables")?.let(com.sunpride.field.sell.sync.VanBootstrapCodec::objects).orEmpty()
        .filter {it.getString("outletId")==customer.outletId && it.getString("remainingMinor").toLong()>0}
    if(invoices.isNotEmpty()) SectionCard("Unpaid bills") {
        invoices.forEach {invoice ->
            ListRow(invoice.getString("number"),PosMoney.format(invoice.getString("remainingMinor").toLong(),"PHP"),"collect-${invoice.getString("saleId")}",enabled=!c.busy && c.currentCall?.optString("outletId")==customer.outletId,
                onClick={selected=invoice},glyph=GlyphKind.WALLET)
        }
    }
    selected?.let {invoice -> CollectPaymentDialog(c,invoice.getString("saleId"),customer.name,invoice.getString("number"),invoice.getString("remainingMinor").toLong()){selected=null} }
}
