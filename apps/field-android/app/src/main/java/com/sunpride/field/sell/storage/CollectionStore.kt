package com.sunpride.field.sell.storage

import androidx.room.withTransaction
import com.sunpride.field.sell.data.*
import com.sunpride.field.sell.pos.PaymentReference
import com.sunpride.field.sell.pos.CheckoutRules
import com.sunpride.field.sell.fiscal.FiscalNumbers
import com.sunpride.field.sell.sync.VanBootstrapCodec
import org.json.JSONObject
import org.json.JSONArray
import java.util.UUID

object CollectionRules {
    fun reference(method: PaymentMethod, amount: Long, remaining: Long, reference: String?): String? {
        require(method.kind != PaymentKind.CREDIT) { "Choose cash or GCash." }
        require(amount > 0 && amount <= remaining && amount <= CheckoutRules.MAX_MINOR) { "Amount exceeds the balance. Enter a smaller amount." }
        if(!method.referenceRequired) return null
        val normalized=PaymentReference.normalize(reference)
        require(normalized != null && !(method.code == "card" && normalized.count(Char::isDigit)>=12)) { "Enter a payment reference, never a card number." }
        return normalized
    }
}

/** Payment, frozen receipt and immutable upload share the existing encrypted transaction.
 * Route Sales can collect an earlier downloaded invoice without a document-range or printer gate. */
class CollectionStore(private val store: RoomVanStore) {
    private val db=store.db
    private val dao=db.sellRows()
    private val s=store.scope.fullAuthSubject
    private val d=store.scope.deviceId
    suspend fun record(paymentId: String, saleId: String, amount: Long, methodCode: String, reference: String?): SaleReceipt = db.withTransaction {
        UUID.fromString(paymentId)
        check(store.canSync()) { "Sign in again. Then retry." }
        val trip=checkNotNull(dao.trip(s,d))
        val policy=JSONObject(checkNotNull(dao.meta(s,d)?.policyJson))
        val route=policy.optJSONObject("routeStore")!=null
        val ops=dao.outboxRows(s,d).filter {it.kind=="payment.record" && it.tripId==trip.tripId}
        val prior=ops.firstOrNull {JSONObject(it.operationJson).getJSONObject("payload").getString("paymentId")==paymentId}
        if(prior != null) {
            val p=JSONObject(prior.operationJson).getJSONObject("payload")
            check(p.getString("saleId")==saleId && p.getString("amountMinor").toLong()==amount && p.getString("method")==methodCode && p.optString("reference").ifBlank {null}==reference?.let(PaymentReference::normalize)) { "Payment already saved with different details." }
            return@withTransaction FrozenReceipts.decode(checkNotNull(db.sellPrints().saleReceipt(s,d,paymentId)).documentJson).first
        }
        val original=dao.saleRows(s,d).singleOrNull {it.saleId==saleId && it.tripId==trip.tripId}
        val frozen=original?.let {db.sellPrints().saleReceipt(s,d,saleId)}?.let {FrozenReceipts.decode(it.documentJson).first}
        val remote=RouteDayStore(store).snapshot()?.optJSONArray("receivables")?.let(VanBootstrapCodec::objects)?.singleOrNull {it.getString("saleId")==saleId}
        check(frozen!=null || route && remote!=null) { "Choose an unpaid bill. Then tap Collect." }
        check((frozen==null || frozen.paymentKind==PaymentKind.CREDIT) && dao.saleVoid(s,d,saleId)==null) { "Choose an unpaid bill." }
        val method=VanBootstrapCodec.policy(policy).paymentMethods.singleOrNull {it.code==methodCode} ?: error("Choose a payment method.")
        check(dao.tripClose(s,d,trip.tripId)==null && dao.cashReconciliation(s,d,trip.tripId)==null && dao.stockReconciliation(s,d,trip.tripId)==null) { "Day ended. Start a new day." }
        check(trip.status=="active" || dao.outboxRows(s,d).any {it.tripId==trip.tripId && it.kind=="trip.start" && it.status in setOf("pending","sending","done")}) { "Tap Start day before collecting." }
        val paid=ops.filter {it.status !in OutboxRules.REFUSED}.map {JSONObject(it.operationJson).getJSONObject("payload")}.filter {it.getString("saleId")==saleId}.fold(0L) {sum,p->Math.addExact(sum,p.getString("amountMinor").toLong())}
        val remaining=remote?.getString("remainingMinor")?.toLong() ?: Math.subtractExact(checkNotNull(frozen).totalMinor,paid)
        val normalized=CollectionRules.reference(method,amount,remaining,reference)
        if(normalized != null) check(dao.paymentRows(s,d).none {it.method==methodCode && it.reference==normalized}) { "Payment reference already saved. Check your receipts." }
        val now=store.now(); val at=maxOf(now,Math.addExact(dao.latestCreatedAt(s,d)?:0L,1L))
        val issued=if(route) null else FiscalNumbers.issue(db,store.scope,policy,"official_receipt",now)
        val number=issued?.number ?: com.sunpride.field.sell.ids.TransactionIds(db,store.scope).issue(trip.tripId,trip.tripNumber).receiptNumber
        val invoiceNumber=frozen?.receiptNumber ?: checkNotNull(remote).getString("number")
        val fiscal=issued?.let {JSONObject(FiscalNumbers.snapshot(it,amount,"official_receipt")).put("invoiceNumber",invoiceNumber)
            .put("invoiceTax",frozen?.fiscalJson?.let {json->JSONObject(json).optJSONObject("tax")}?:JSONObject.NULL)}
        val key=UUID.randomUUID().toString()
        val status=if(method.kind==PaymentKind.CASH) "paid" else "awaiting_confirmation"
        val receipt=SaleReceipt(paymentId,number,frozen?.customerName ?: checkNotNull(remote).getString("customerName"),emptyList(),"PHP",amount,amount,0,at,false,method.code,method.label,method.kind,status,normalized,null,fiscal?.toString())
        dao.insertPayment(PaymentRow(s,d,paymentId,saleId,method.code,amount,at,normalized,status,if(method.kind==PaymentKind.CASH)amount else null))
        val payload=JSONObject().put("tripId",trip.tripId).put("saleId",saleId).put("paymentId",paymentId).put("method",method.code)
            .put("amountMinor",amount.toString()).put("deviceTime",now).put("receiptNumber",number)
        issued?.let {payload.put("fiscal",JSONObject().put("allocationId",it.allocationId).put("serial",it.serial.toString()))}
        normalized?.let {payload.put("reference",it)}
        val outlet=original?.customerId ?: checkNotNull(remote).getString("outletId")
        if(route) VanCallStore(store).bindAdapter(payload,outlet,listOf("payment"))
        RouteOpsStore(store).prepare(payload)
        val deps=mutableListOf<String>()
        original?.let {deps.add(it.idempotencyKey)}
        if(route) dao.outboxRows(s,d).lastOrNull {it.tripId==trip.tripId && it.kind=="call.start" && JSONObject(it.operationJson).getJSONObject("payload").optString("clientCallId")==payload.optString("clientCallId")}?.let {deps.add(it.clientRequestId)}
        val op=JSONObject().put("kind","payment.record").put("clientRequestId",key).put("payload",payload).put("dependsOn",JSONArray(deps))
        dao.insertOutbox(OutboxRow(s,d,key,trip.tripId,"payment.record",op.toString(),at,null,store.capturedStatus))
        db.sellPrints().insertSaleReceipt(SaleReceiptRow(s,d,paymentId,FrozenReceipts.encode(receipt,currentReceiptHeader(dao,s,d,trip))))
        receipt
    }
    suspend fun printableCollections(): List<SaleRow> {
        val tripId=dao.trip(s,d)?.tripId ?: return emptyList()
        return dao.outboxRows(s,d).filter {it.tripId==tripId && it.kind=="payment.record"}.map {op->
            val p=JSONObject(op.operationJson).getJSONObject("payload");val id=p.getString("paymentId")
            val receipt=FrozenReceipts.decode(checkNotNull(db.sellPrints().saleReceipt(s,d,id)).documentJson).first
            SaleRow(s,d,id,tripId,receipt.receiptNumber,op.clientRequestId,"","collection",receipt.totalMinor,receipt.createdAt,receipt.paymentStatus)
        }
    }
}
