package com.sunpride.field.sell.storage

import androidx.room.withTransaction
import com.sunpride.field.sell.sync.VanBootstrapCodec
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/** Loren flows 3/5. The existing encrypted journal owns every offline confirmation. */
class RouteDayStore(private val store: RoomVanStore) {
    private val dao = store.db.sellRows()
    private val s = store.scope.fullAuthSubject
    private val d = store.scope.deviceId
    private val usable = setOf("pending","sending","done")
    suspend fun snapshot(): JSONObject? {
        if (!store.canSync()) return null
        val trip = dao.trip(s,d) ?: return null
        val route = dao.meta(s,d)?.policyJson?.let { JSONObject(it).optJSONObject("routeStore") } ?: return null
        val ops = dao.outboxRows(s,d).filter { it.tripId == trip.tripId && it.status in usable }
        ops.lastOrNull { it.kind == "route.stock.confirm" }?.let { row -> route.optJSONObject("stockIn")?.put("confirmed",true)?.put("actuals",JSONObject(row.operationJson).getJSONObject("payload").getJSONArray("lines")) }
        ops.lastOrNull { it.kind == "route.audit.confirm" }?.let { row ->
            val audit = route.optJSONObject("audit")
            if (audit?.optString("checkId") == JSONObject(row.operationJson).getJSONObject("payload").optString("checkId")) audit.put("confirmed",true)
        }
        val invoices = route.optJSONArray("receivables")?.let(VanBootstrapCodec::objects).orEmpty()
        val acknowledgements=dao.ackRows(s,d).associateBy {it.clientRequestId}
        val bootstrapAt=dao.meta(s,d)?.lastBootstrapTime ?: 0L
        invoices.forEach { invoice ->
            val paid = ops.filter { it.kind == "payment.record" && !com.sunpride.field.sell.ledger.StockProjection.reflected(acknowledgements[it.clientRequestId]?.serverTime,bootstrapAt) }.map { JSONObject(it.operationJson).getJSONObject("payload") }
                .filter { it.getString("saleId") == invoice.getString("saleId") }.fold(0L) { total,p -> Math.addExact(total,p.getString("amountMinor").toLong()) }
            invoice.put("remainingMinor",Math.subtractExact(invoice.getString("remainingMinor").toLong(),paid).coerceAtLeast(0).toString())
        }
        val cash=dao.cashReconciliation(s,d,trip.tripId)
        if(cash!=null) route.put("cashHandin",JSONObject().put("expectedMinor",cash.expectedMinor.toString()).put("countedMinor",cash.declaredMinor.toString())
            .put("saved",ops.any {it.kind=="route.cash.handin"}))
        return route
    }
    private suspend fun append(kind: String, payload: JSONObject): OutboxRow {
        check(store.canSync()) { "Sign in again. Then retry." }
        val trip = checkNotNull(dao.trip(s,d))
        val at = maxOf(store.now(),Math.addExact(dao.latestCreatedAt(s,d) ?: 0L,1L))
        payload.put("tripId",trip.tripId).put("deviceTime",at)
        RouteOpsStore(store).prepare(payload)
        val id = UUID.randomUUID().toString()
        return OutboxRow(s,d,id,trip.tripId,kind,JSONObject().put("kind",kind).put("clientRequestId",id).put("payload",payload).toString(),at,null,store.capturedStatus).also { dao.insertOutbox(it) }
    }
    suspend fun confirmStock(actuals: Map<String,Long>): String = store.db.withTransaction {
        val trip = checkNotNull(dao.trip(s,d))
        check(trip.status == "loaded" && dao.outboxRows(s,d).none { it.tripId==trip.tripId && it.kind=="trip.start" }) { "Stock is already in use." }
        val sheet = checkNotNull(snapshot()?.optJSONObject("stockIn"))
        check(!sheet.getBoolean("confirmed")) { "Stock is already confirmed." }
        val lines = VanBootstrapCodec.objects(sheet.getJSONArray("lines"))
        require(actuals.keys == lines.map { it.getString("productId") }.toSet() && actuals.values.all { it>=0 })
        val op = append("route.stock.confirm",JSONObject().put("lines",JSONArray(lines.map { l -> JSONObject().put("productId",l.getString("productId")).put("actualBase",actuals.getValue(l.getString("productId")).toString()) })))
        lines.forEach { line ->
            val productId = line.getString("productId")
            val delta = Math.subtractExact(actuals.getValue(productId),line.getString("currentBase").toLong())
            if (delta!=0L) dao.insertMovement(MovementRow(s,d,"${op.clientRequestId}:$productId",trip.tripId,productId,"LOAD","available",delta,null,op.clientRequestId,op.createdAt))
        }
        op.clientRequestId
    }
    suspend fun handinCash(): String = store.db.withTransaction {
        val cash=checkNotNull(snapshot()?.optJSONObject("cashHandin"))
        check(!cash.getBoolean("saved")) { "Cash hand-in already saved." }
        append("route.cash.handin",JSONObject().put("amountMinor",cash.getString("countedMinor"))).clientRequestId
    }
    suspend fun confirmAudit(): String = store.db.withTransaction {
        val audit = checkNotNull(snapshot()?.optJSONObject("audit"))
        check(!audit.getBoolean("confirmed")) { "Count is already confirmed." }
        append("route.audit.confirm",JSONObject().put("checkId",audit.getString("checkId"))).clientRequestId
    }
}
