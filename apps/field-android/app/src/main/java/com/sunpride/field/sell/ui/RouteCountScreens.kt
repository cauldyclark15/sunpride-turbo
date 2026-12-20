package com.sunpride.field.sell.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardType
import com.sunpride.field.sell.pos.*

@Composable fun CashCountScreen(c: VanController) {
    if(c.policy?.routeStoreJson==null) {LegacyCashCountScreen(c);return}
    val summary=c.cashSummary
    val saved=summary?.saved
    val draft=c.cashDraft
    val parsed=draft.pieces.mapValues {CashReconciliationRules.parsePieces(it.value)}
    val counted=if(parsed.values.all {it!=null}) CashReconciliationRules.declared(parsed.mapValues {checkNotNull(it.value)}) else null
    val expected=summary?.expectation?.expectedMinor
    ScreenFrame("Count cash",c::back,action=if(saved!=null) "Done" else "Confirm",actionTag="save-cash",enabled=saved!=null || !c.busy && summary?.countable==true && counted!=null,
        onAction={if(saved!=null)c.back() else expected?.let(c::saveCashCount)},message=c.message) {
        if(summary==null) Text("Opening…") else {
            SectionCard("Cash") {
                Text("Expected · ${PosMoney.format(saved?.expectedMinor ?: expected ?: 0,"PHP")}",Modifier.testTag("cash-expected"))
                Text("Counted · ${(saved?.declaredMinor ?: counted)?.let {PosMoney.format(it,"PHP")} ?: "—"}",Modifier.testTag("cash-counted"))
                Text("Difference · ${(saved?.varianceMinor ?: counted?.let {it-(expected ?: 0)})?.let {PosMoney.format(it,"PHP")} ?: "—"}",Modifier.testTag("cash-variance"))
            }
            if(saved==null) {
                SectionCard("Bills and coins") {
                    CashDenominations.PHP.forEach {denomination ->
                        LabeledField("${denomination.label} · pieces",draft.pieces[denomination.minor] ?: "",{value->c.editCash(draft.copy(pieces=draft.pieces+(denomination.minor to value)))},"pieces-${denomination.minor}",keyboardType=KeyboardType.Number,maxLength=6,enabled=!c.busy)
                    }
                }
                LabeledField("Note · optional",draft.note,{c.editCash(draft.copy(note=it))},"cash-note",maxLength=300)
            } else Text("Cash counted",Modifier.testTag("cash-saved-variance"))
        }
    }
}

@Composable fun StockCountScreen(c: VanController) {
    if(c.policy?.routeStoreJson==null) {LegacyStockCountScreen(c);return}
    val summary=c.stockSummary
    val saved=summary?.saved
    val draft=c.stockDraft
    val lines=summary?.lines.orEmpty()
    val complete=lines.isNotEmpty() && lines.all {VanRules.parseQuantity(draft.counts[it.productId to it.status] ?: "",it.quantityScale)!=null} &&
        c.batchCountPositions.all { b->val p=c.products.singleOrNull {it.productId==b.productId};p!=null && VanRules.parseQuantity(draft.batchCounts["${b.lotId}:${b.status}"] ?: "",p.quantityScale)!=null}
    ScreenFrame("Count stock",c::back,action=if(saved!=null) "Done" else "Confirm",actionTag="save-stock",enabled=saved!=null || !c.busy && summary?.countable==true && complete,
        onAction={if(saved!=null)c.back() else c.saveStockCount()},message=c.message) {
        if(summary==null) Text("Opening…") else {
            lines.groupBy {it.productId}.forEach {(_,productLines)->
                SectionCard(productLines.first().productName) {
                    productLines.forEach {line->
                        val key=line.productId to line.status
                        val actual=saved?.lines?.firstOrNull {it.productId==line.productId && it.status==line.status}?.countedBase
                            ?: draft.counts[key]?.let {VanRules.parseQuantity(it,line.quantityScale)}
                        Text(if(line.status=="available") "Sellable" else "Damaged",style=MaterialTheme.typography.labelMedium)
                        Text("Expected · ${VanRules.quantity(line.expectedBase,line.quantityScale)} ${line.uomCode}")
                        if(saved==null) LabeledField("Counted",draft.counts[key] ?: "",{c.editStock(draft.copy(counts=draft.counts+(key to it)))},"stock-count-${line.productId}-${line.status}",numeric=true,maxLength=24,enabled=!c.busy)
                        else Text("Counted · ${VanRules.quantity(checkNotNull(actual),line.quantityScale)}")
                        Text("Difference · ${actual?.let {VanRules.quantity(it-line.expectedBase,line.quantityScale)} ?: "—"}",Modifier.testTag("stock-difference-${line.productId}-${line.status}"))
                    }
                }
            }
            c.batchCountPositions.forEach {b->val p=c.products.single {it.productId==b.productId};val key="${b.lotId}:${b.status}"
                SectionCard("${p.name} · ${b.batch}") {
                    LabeledField("Counted",draft.batchCounts[key] ?: "",{c.editStock(draft.copy(batchCounts=draft.batchCounts+(key to it)))},"batch-count-$key",numeric=true,enabled=saved==null && !c.busy)
                }
            }
            if(saved==null) LabeledField("Note · optional",draft.note,{c.editStock(draft.copy(note=it))},"stock-note",maxLength=300)
            else Text("Stock counted",Modifier.testTag("stock-saved"))
        }
    }
}
