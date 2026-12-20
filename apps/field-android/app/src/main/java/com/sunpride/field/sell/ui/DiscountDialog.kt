package com.sunpride.field.sell.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.sp
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.sunpride.field.sell.pos.ManualDiscountInput
import com.sunpride.field.sell.pos.ManualDiscounts
import com.sunpride.field.sell.pos.PosMoney
import java.math.BigDecimal

/** F-110: line then whole-sale discounts; authority checks are unchanged. */
@Composable fun DiscountDialog(c:VanController,onClose:()->Unit){
    val draft=c.sale?:return
    val base=c.cartQuote(ignoreManual=true)
    var amounts by remember(draft.saleId){mutableStateOf(draft.manualDiscount?.lineMinor.orEmpty().mapValues{BigDecimal.valueOf(it.value,2).toPlainString()})}
    var basket by remember(draft.saleId){mutableStateOf(draft.manualDiscount?.basketMinor?.takeIf{it>0}?.let{BigDecimal.valueOf(it,2).toPlainString()}?:"")}
    var reason by remember(draft.saleId){mutableStateOf(draft.manualDiscount?.reason.orEmpty())}
    fun minor(text:String)=if(text.isBlank())0L else VanRules.parseMoney(text)
    val lineAmounts=amounts.mapValues{minor(it.value)}
    val basketMinor=minor(basket)
    val input=if(basketMinor!=null&&lineAmounts.values.none{it==null})ManualDiscountInput(lineAmounts.mapValues{checkNotNull(it.value)},basketMinor,reason)else null
    val adjusted=runCatching{ManualDiscounts.apply(checkNotNull(base).lines,checkNotNull(input))}.getOrNull()
    val manual=adjusted?.sumOf{it.manualDiscountMinor}
    LookSheet("Discounts",{onClose()},tag="discount-sheet",dismissible=!c.busy,footer={
        PillButton("Apply",{c.setSaleDiscounts(input);onClose()},Modifier.testTag("apply-discounts"),enabled=!c.busy&&adjusted!=null&&input!=null&&(manual==0L||reason.trim().isNotEmpty()),height=56.dp,fontSize=20.sp)
        SecondaryButton("Remove discounts",{c.setSaleDiscounts(null);onClose()},enabled=!c.busy)
        SecondaryButton("Cancel",onClose,enabled=!c.busy)
    }){
        Column(Modifier.padding(horizontal=20.dp).padding(top=14.dp),verticalArrangement=Arrangement.spacedBy(10.dp)){
            Text("Extra discount in pesos.")
            base?.lines?.filter{it.totalMinor>0}?.forEachIndexed{index,line->
                LabeledField("${line.product.name} · ${PosMoney.format(line.totalMinor,base.currency)}",amounts[line.product.productId].orEmpty(),{value->amounts=amounts+(line.product.productId to value)},"discount-line-$index",enabled=!c.busy,maxLength=14,keyboardType=KeyboardType.Decimal)
            }
            LabeledField("Whole sale · ₱",basket,{basket=it},"discount-basket",enabled=!c.busy,maxLength=14,keyboardType=KeyboardType.Decimal)
            LabeledField("Reason",reason,{reason=it},"discount-reason",enabled=!c.busy,maxLength=300)
            if(adjusted==null)Text("Discount too large. Check the amounts.",color=MaterialTheme.colorScheme.error)
            else Text("Discount ${PosMoney.format(manual?:0,"PHP")} · Total ${PosMoney.format(adjusted.sumOf{it.totalMinor},"PHP")}",fontWeight=androidx.compose.ui.text.font.FontWeight.Bold)
        }
    }
}

@Composable fun DiscountApprovalCard(c:VanController,quote:com.sunpride.field.sell.pos.CheckoutQuote){
    var code by remember(c.sale?.saleId){mutableStateOf("")}
    SectionCard("Discount approval"){
        Text("Discount ${PosMoney.format(ManualDiscounts.amount(quote.lines),quote.currency)}")
        Text("Office approval above your limit.",style=MaterialTheme.typography.bodySmall)
        c.discountMessage?.let{Text(it)}
        SecondaryButton("Request approval",c::requestDiscountApproval,enabled=!c.busy)
        SecondaryButton("Check approval",c::checkDiscountApproval,enabled=!c.busy)
        LabeledField("Approval · optional",code,{code=it},"discount-approval-code",enabled=!c.busy,maxLength=6000)
        SecondaryButton("Use approval",{c.pasteDiscountApproval(code)},enabled=!c.busy&&code.isNotBlank())
    }
}
