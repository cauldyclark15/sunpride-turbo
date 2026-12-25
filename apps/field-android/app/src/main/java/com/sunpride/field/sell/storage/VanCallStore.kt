package com.sunpride.field.sell.storage

import androidx.room.withTransaction
import com.sunpride.callflow.CallFlowEngine
import com.sunpride.callflow.CallFlowRefused
import com.sunpride.field.sell.callflow.RouteCallRules
import org.json.JSONObject
import java.util.UUID

/** SP-0435: a refusal names the store whose visit is still open. */
fun openVisitMessage(storeName: String?): String =
    if (storeName.isNullOrBlank()) "Finish your open visit first." else "Visit still open at $storeName. End it first."

/** F-006 F-107: existing SQLCipher outbox is the local event journal; no second queue or stock writer. */
class VanCallStore(private val store: RoomVanStore) {
    private val db = store.db
    private val dao = db.sellRows()
    private val s = store.scope.fullAuthSubject
    private val d = store.scope.deviceId
    private val usable = setOf("pending","sending","done")
    private fun payload(row: OutboxRow) = JSONObject(row.operationJson).getJSONObject("payload")
    private suspend fun openVisitRefusal(start: JSONObject) = openVisitMessage(
        dao.customerRows(s,d).firstOrNull { it.outletId == start.getString("outletId") }?.name)
    private suspend fun trip() = checkNotNull(dao.trip(s,d)) { "Tap Start day." }
    suspend fun deliveries(): List<JSONObject> {
        val journal=rows()
        return CallFlowEngine.objects(JSONObject(trip().json).optJSONArray("_deliveries") ?: org.json.JSONArray()).map { original ->
            JSONObject(original.toString()).apply {
                val own=journal.filter { it.kind in setOf("delivery.confirm","delivery.timing") && payload(it).getString("dropId")==getString("dropId") }
                if(getString("status")=="scheduled" && own.any { it.kind=="delivery.confirm" }) put("status","saved_on_phone")
                own.filter { it.kind=="delivery.timing" }.forEach { row ->
                    val event=payload(row);val key=when(event.getString("stage")) { "arrival"->"arrivedAt";"unloading"->"unloadingAt";else->"departedAt" }
                    put(key,event.getLong("deviceTime"))
                }
            }
        }
    }
    suspend fun config(outletId: String): JSONObject? = JSONObject(trip().json).optJSONObject("_callFlows")?.optJSONObject(outletId)
        ?: dao.customerRows(s,d).firstOrNull { it.outletId == outletId && it.localOnly && !it.outletId.startsWith("local:") }?.let {
            dao.meta(s,d)?.policyJson?.let { json -> JSONObject(json).optJSONObject("routeStore")?.optJSONObject("callFlow") }
        }
    private suspend fun rows(): List<OutboxRow> {
        val tripId=trip().tripId
        return dao.outboxRows(s,d).filter { it.tripId == tripId && it.status in usable }.sortedWith(compareBy({it.createdAt},{it.clientRequestId}))
    }
    suspend fun current(): JSONObject? {
        val rows = rows()
        val closed = rows.filter { it.kind == "call.close" }.map { payload(it).getString("clientCallId") }.toSet()
        return rows.lastOrNull { it.kind == "call.start" && payload(it).getString("clientCallId") !in closed }?.let(::payload)
    }
    suspend fun summary(): String {
        val start=current() ?: return ""
        val id=start.getString("clientCallId")
        val activities=rows().filter {payload(it).optString("clientCallId")==id}
        val parts=mutableListOf<String>()
        val voided=dao.salevoidRows(s,d).map {it.saleId}.toSet()
        val sales=activities.filter {it.kind=="sale.record"&&payload(it).getString("saleId") !in voided}.sumOf {payload(it).getString("totalMinor").toLong()}
        val collected=activities.filter {it.kind=="payment.record"}.sumOf {payload(it).getString("amountMinor").toLong()}
        val returns=activities.count {it.kind=="return.record"}
        if(sales>0)parts.add("Sale ${com.sunpride.field.sell.pos.PosMoney.format(sales,"PHP")}")
        if(collected>0)parts.add("Collected ${com.sunpride.field.sell.pos.PosMoney.format(collected,"PHP")}")
        if(returns>0)parts.add("Return $returns")
        return parts.joinToString(" · ")
    }
    private suspend fun done(start: JSONObject): MutableSet<String> {
        val config = start.getJSONObject("callFlowSnapshot"); val id = start.getString("clientCallId")
        val done = mutableSetOf<String>()
        rows().filter { payload(it).optString("clientCallId") == id }.forEach { row ->
            val adapters = when(row.kind) {
                "call.start" -> listOf("check_in"); "call.step" -> listOf(payload(row).getString("adapter"))
                "sale.record" -> listOf("order_build","discount","invoice","payment")
                "delivery.confirm" -> listOf("delivery_confirm")
                "payment.record" -> listOf("payment")
                "return.record" -> listOf("return_pickup"); "call.close" -> listOf("check_out"); else -> emptyList()
            }
            adapters.mapNotNull { CallFlowEngine.keyFor(config,it) }.forEach(done::add)
        }
        return done
    }
    private suspend fun hasOrder(start: JSONObject): Boolean {
        val voided = dao.salevoidRows(s,d).map { it.saleId }.toSet()
        val saleIds = rows().filter { it.kind == "sale.record" && payload(it).optString("clientCallId") == start.getString("clientCallId") }
            .map { payload(it).getString("saleId") }.toSet() - voided
        return dao.saleRows(s,d).any { it.saleId in saleIds }
    }
    /** Called inside the existing checkout/return transaction, after validation and before outbox insertion. */
    suspend fun bindAdapter(payload: JSONObject, outletId: String, adapters: List<String>) {
        if (config(outletId) == null) return
        val start = current() ?: throw CallFlowRefused("Tap Start visit first.")
        if (start.getString("outletId") != outletId) throw CallFlowRefused(openVisitRefusal(start))
        val config = start.getJSONObject("callFlowSnapshot"); val done = done(start)
        adapters.forEach { adapter -> CallFlowEngine.keyFor(config,adapter)?.let { key ->
            CallFlowEngine.advance(config,done,adapter,adapters.contains("order_build") || hasOrder(start)); done.add(key)
        } }
        payload.put("clientCallId",start.getString("clientCallId"))
        if (RouteCallRules.isRoute(config)) payload.put("routeSales",1)
    }
    suspend fun record(kind: String, outletId: String, fix: JSONObject?, options: JSONObject): String = db.withTransaction {
        check(store.canSync()) { "Connect and try again." }
        val trip = trip(); check(trip.status == "active" || rows().any { it.kind == "trip.start" }) { "Start the trip first" }
        check(dao.tripClose(s,d,trip.tripId) == null && dao.stockReconciliation(s,d,trip.tripId) == null) { "Trip is closing" }
        val at = if(kind == "delivery.confirm") options.getLong("deviceTime") else store.now()
        val payload = JSONObject().put("tripId",trip.tripId).put("outletId",outletId).put("deviceTime",at)
        if (config(outletId)?.let(RouteCallRules::isRoute) == true) payload.put("routeSales",1)
        options.keys().asSequence().forEach { key -> if (key in setOf("sequenceReason","unplannedReason","zeroSaleReason","shortCallReason","adapter","observation","note","geofenceApprovalId","photoSha256","dropId","signature","receiverName","lines","watermark","stage","reason")) payload.put(key,options.get(key)) }
        when(kind) {
            "call.start" -> {
                current()?.let { throw CallFlowRefused(openVisitRefusal(it)) }
                val config = config(outletId) ?: throw CallFlowRefused("Connect and try again.")
                val approval = CallFlowEngine.approval(config,"geofence_start",at,rows().map { payload(it).optString("geofenceApprovalId") }.toSet())
                if(RouteCallRules.location(config,fix,at,approval != null))
                    approval?.let { payload.put("geofenceApprovalId",it) }
                dao.customerRows(s,d).single { it.outletId == outletId }
                // Wave 1: choose any customer, in any order.
                payload.put("clientCallId",UUID.randomUUID().toString()).put("flowDefinitionId",config.getJSONObject("definition").getString("id"))
                    .put("callFlowSnapshot",config).put("location",fix)
            }
            "call.step","call.close","delivery.confirm","delivery.timing" -> {
                val start = current() ?: throw CallFlowRefused("Check in first.")
                if (start.getString("outletId") != outletId) throw CallFlowRefused("This is not the open store.")
                val config = start.getJSONObject("callFlowSnapshot")
                if (kind == "call.close" && RouteCallRules.isRoute(config)) {
                    val recorded=summary()
                    val note=payload.optString("note").trim()
                    payload.put("note",listOf(recorded,note).filter {it.isNotBlank()}.joinToString(" · "))
                }
                payload.put("clientCallId",start.getString("clientCallId"))
                if(kind == "delivery.confirm") {
                    val drop=deliveries().single { it.getString("dropId")==payload.getString("dropId") && it.getString("outletId")==outletId }
                    check(drop.getString("status")=="scheduled") { "Delivery is already saved or is not assigned." }
                    payload.put("location",fix)
                    CallFlowEngine.location(config,fix,at)
                    checkNotNull(store.evidence).read(payload.getString("photoSha256"),96_000)
                    com.sunpride.field.sell.delivery.DeliveryProofRules.validate(drop,payload)
                    CallFlowEngine.advance(config,done(start),"delivery_confirm",hasOrder(start))
                } else if(kind == "delivery.timing") {
                    payload.put("location",fix)
                    val drop=deliveries().single { it.getString("dropId")==payload.getString("dropId") && it.getString("outletId")==outletId }
                    com.sunpride.field.sell.delivery.DeliveryProofRules.validateTiming(drop,payload.getString("stage"),at,payload.optString("reason"))
                } else if (kind == "call.close") {
                    val approval = CallFlowEngine.approval(config(outletId) ?: config,"geofence_end",at,rows().map { payload(it).optString("geofenceApprovalId") }.toSet(),config.getJSONObject("policy").optString("id"))
                    if(RouteCallRules.location(config,fix,at,approval != null))
                        approval?.let { payload.put("geofenceApprovalId",it) }
                    payload.put("location",fix)
                    CallFlowEngine.close(config,done(start),hasOrder(start),start.getLong("deviceTime"),payload)
                } else {
                    val adapter = payload.getString("adapter")
                    require(adapter in setOf("stock_check","note","evidence"))
                    if (adapter == "evidence") {
                        val sha=payload.getString("photoSha256")
                        require(sha.matches(Regex("[0-9a-f]{64}")))
                        checkNotNull(store.evidence).read(sha,96_000) // actual saved capture, not a done checkbox
                    }
                    if (adapter != "evidence" && payload.optString(if (adapter == "note") "note" else "observation").isBlank()) throw CallFlowRefused("Record the stock observation or note.")
                    CallFlowEngine.advance(config,done(start),adapter,hasOrder(start))
                }
            }
            else -> error("Unknown call action")
        }
        val id = UUID.randomUUID().toString()
        val previous = rows().lastOrNull { payload(it).optString("clientCallId") == payload.getString("clientCallId") }
        val operation = JSONObject().put("kind",kind).put("clientRequestId",id).put("payload",payload)
        val dependencies = listOfNotNull(previous?.clientRequestId) + rows().filter {
            it.kind == "trip.start" || it.kind == "route.store.capture" && payload(it).optString("outletId") == outletId
        }.map { it.clientRequestId }
        if (dependencies.isNotEmpty()) operation.put("dependsOn",org.json.JSONArray(dependencies.distinct()))
        val created = maxOf(at,Math.addExact(dao.latestCreatedAt(s,d) ?: 0L,1))
        dao.insertOutbox(OutboxRow(s,d,id,trip.tripId,kind,operation.toString(),created))
        id
    }
}
