package com.sunpride.field.census

import com.sunpride.field.storage.*
import com.sunpride.field.orders.OrderDraftCodec
import com.sunpride.field.orders.OrderDraftRules
import com.sunpride.field.orders.OrderSubmission
import com.sunpride.field.support.FakeFieldStore
import com.sunpride.field.sync.BootstrapCodec
import com.sunpride.field.ui.diagnosticvisit.VisitIntentFactory
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

/** SP-0408: exercise the capture overlay before the same preparation used by Room enqueue. */
class LocalCustomerProjectionTest {
    private val scope = StoreScope("sample-person", "sample-phone", "sample-scope")
    private val root = "589ddba0-1399-4f25-ac7a-363597427d46"
    private val server = "b0599748-37c9-4b4f-87f8-ebae2a8c6486"
    private val alias = LocalCustomers.reference(root)
    private fun config(id: String = "sample-flow") = JSONObject("""{"definition":{"id":"$id","channelProfile":"field_selling","version":1,"steps":[{"key":"in","adapter":"check_in","label":"Start","required":true,"condition":"always"},{"key":"out","adapter":"check_out","label":"End","required":true,"condition":"always"}]},"policy":{"radiusMeters":100,"maxAccuracyMeters":50,"maxFixAgeMs":60000,"minDwellMs":0},"pin":{"latitude":10,"longitude":123},"reasons":[],"geofenceApprovals":[]}""")
    private fun canonical(flow: JSONObject = config()) = SnapshotItem(server, JSONObject()
        .put("id", server).put("name", "Approved sample store").put("code", "SAMPLE-408")
        .put("customerId", "sample-accounting-customer").put("customerState", "active")
        .put("routeId", "sample-route").put("territoryId", "sample-territory")
        .put("callFlow", flow).put("futureField", JSONObject().put("nested", org.json.JSONArray("[1,null,true]")))
        .put("explicitNull", JSONObject.NULL).toString())
    private fun store(state: String = "done", acknowledged: Boolean = true): FieldStore {
        val p = JSONObject().put("captureId", root).put("name", "Phone sample store").put("draftIncomplete", false)
            .put("customer", JSONObject().put("customerName", "Sample owner"))
        val row = IntentRow(scope.account, scope.deviceId, scope.fingerprint, root, root, CensusRules.KIND,
            JSONObject().put("payload", p).toString(), 123)
        return object : FieldStore by FakeFieldStore(scope) {
            override suspend fun history() = listOf(row to OutboxRow(scope.account, scope.deviceId, scope.fingerprint, root, 123, state))
            override suspend fun intent(requestId: String) = row.takeIf { requestId == root }
            override suspend fun ack(requestId: String) = if (acknowledged && requestId == root)
                AckRow(scope.account, scope.deviceId, scope.fingerprint, root, server, "[]", 123) else null
        }
    }
    @Test fun acknowledgedCaptureKeepsEveryDownloadedFieldAndOnlyOverridesLocalIdentity(): Unit = runBlocking {
        val source = canonical()
        val untouched = SnapshotItem("office-store", "{\"name\":\"Office store\"}")
        val rows = LocalCustomers.outlets(store(), listOf(source, untouched))
        assertEquals(listOf("office-store", alias), rows.map { it.id })
        assertSame(untouched, rows.first())
        val merged = JSONObject(rows.last().json)
        val original = JSONObject(source.json)
        original.keys().forEach { key -> if (key != "id") assertEquals(key, original.get(key).toString(), merged.get(key).toString()) }
        assertEquals(alias, merged.getString("id"))
        assertEquals(root, merged.getString("localCaptureId"))
        assertEquals(server, merged.getString("serverOutletId"))
        assertEquals(server, JSONObject(source.json).getString("id"))
    }
    @Test fun unplannedStartFreezesDownloadedFlowAndMaterializesOnlyTheAcknowledgedCustomer(): Unit = runBlocking {
        val cache = store()
        val downloaded = canonical()
        val projected = object : FieldStore by cache {
            override suspend fun outlets() = LocalCustomers.outlets(cache, listOf(downloaded))
        }
        val start = VisitIntentFactory.create(scope, "visit.checkIn", null, null, null, null, alias,
            listOf("sell"), "Sample new customer", null, null, null, null, 1000)
        val prepared = ConfiguredFieldCalls.prepare(projected, start)
        val payload = ConfiguredFieldCalls.payload(prepared)
        assertEquals("sample-flow", payload.getString("flowDefinitionId"))
        assertEquals(JSONObject(downloaded.json).getJSONObject("callFlow").toString(), payload.getJSONObject("callFlowSnapshot").toString())
        val wire = LocalCustomers.materialize(projected, JSONObject(prepared.serializedOperation))!!
        assertEquals(server, wire.getJSONObject("payload").getString("outletId"))
        assertEquals("sample-flow", wire.getJSONObject("payload").getString("flowDefinitionId"))
        assertEquals(alias, ConfiguredFieldCalls.payload(prepared).getString("outletId"))
        assertFalse(ConfiguredFieldCalls.payload(start).has("flowDefinitionId"))
    }
    @Test fun nextDownloadReplacesFlowAndExplicitNullWithoutChangingAlias(): Unit = runBlocking {
        val cache = store()
        val first = LocalCustomers.outlets(cache, listOf(canonical())).single()
        val next = canonical(config("sample-flow-2"))
        val json = JSONObject(next.json).put("routeId", JSONObject.NULL).put("callFlow", config("sample-flow-2"))
        val refreshed = LocalCustomers.outlets(cache, listOf(next.copy(json = json.toString()))).single()
        assertEquals(first.id, refreshed.id)
        assertEquals("sample-flow-2", JSONObject(refreshed.json).getJSONObject("callFlow").getJSONObject("definition").getString("id"))
        assertTrue(JSONObject(refreshed.json).isNull("routeId"))
        assertEquals("sample-flow", JSONObject(first.json).getJSONObject("callFlow").getJSONObject("definition").getString("id"))
    }
    @Test fun missingAcknowledgementNeverAssociatesASimilarDownloadedCustomerAndPendingEditsRemainLocal(): Unit = runBlocking {
        val missing = LocalCustomers.outlets(store(acknowledged = false), listOf(canonical()))
        assertEquals(2, missing.size)
        assertFalse(JSONObject(missing.last().json).has("callFlow"))
        assertTrue(JSONObject(missing.last().json).isNull("serverOutletId"))
        val pending = LocalCustomers.outlets(store(state = "pending"), listOf(canonical())).single()
        assertEquals(alias, pending.id)
        assertEquals("Phone sample store", JSONObject(pending.json).getString("name"))
    }

    private suspend fun orderStore(unquoted: Boolean = false): Pair<FieldStore, IntentRow> {
        val cache = store()
        val check = VisitIntentFactory.create(scope, "visit.checkIn", null, null, null, null, alias,
            listOf("sell"), "Sample new customer", null, null, null, null, 1000)
        val context = JSONObject().put("engineVersion", 1).put("outletId", server).put("quotedAt", 0).put("validUntil", 10000)
            .put("channelKey", "sample").put("accountLinked", true).put("products", org.json.JSONArray())
            .put("prices", org.json.JSONArray().put(JSONObject().put("productId", "sample-product").put("uom", "PC").put("unitPriceCentavos", 1250)))
            .put("promotions", org.json.JSONArray()).put("authority", org.json.JSONArray())
        // SP-0408: with no call sheet or assortment the office quotes nothing at all.
        if (unquoted) context.put("prices", org.json.JSONArray())
        val terms = if (unquoted) OrderTerms(server, null, emptyList(), context.toString())
            else OrderTerms(server, OrderPriceList("sample-prices", "SAMPLE", "Sample prices", "PHP", true),
                listOf(OrderUnit("sample-product", "PC", 1250)), context.toString())
        val source = canonical().let { it.copy(json = JSONObject(it.json).put("orderTerms", OrderTermsCodec.encode(terms)).toString()) }
        val packet = checkNotNull(javaClass.getResourceAsStream("/bootstrap-call-sheet-response.json")).bufferedReader().use { it.readText() }
        val sheet = BootstrapCodec.snapshot(listOf(BootstrapCodec.page(packet))).callSheets.first().copy(outletId = server,
            lines = listOf(CallSheetProduct("sample-product", "SAMPLE-408", "Sample product", "PC", null, null)))
        val history = cache.history() + (check to OutboxRow(scope.account, scope.deviceId, scope.fingerprint, check.requestId, 1000))
        val projected = object : FieldStore by cache {
            override suspend fun history() = history
            override suspend fun intent(requestId: String) = check.takeIf { it.requestId == requestId } ?: cache.intent(requestId)
            override suspend fun outlets() = LocalCustomers.outlets(this, listOf(source))
            override suspend fun callSheet(outletId: String) = sheet.copy(outletId = outletId).takeIf { outletId in setOf(alias, server) }
        }
        return projected to check
    }

    @Test fun approvedCaptureOrderUsesAcknowledgedOfficeIdentityWithoutRewritingQuoteOrAlias(): Unit = runBlocking {
        val (cache, check) = orderStore()
        val snapshot = cache.orderTerms(alias)!!.schemesJson
        val draft = OrderDraftRules.build(cache, null, check.clientVisitId, check.requestId, listOf("sample-product" to 2), 1100)
        assertEquals(alias, draft.outletId)
        assertEquals(server, draft.serverOutletId)
        assertEquals(snapshot, draft.schemesJson)
        val restored = OrderDraftCodec.decode(OrderDraftCodec.encode(draft))
        assertEquals(draft, restored)
        val totals = OrderSubmission.totals(restored)
        assertNull(totals.schemeProblem)
        assertEquals(2L * 1250, totals.totalMinor)
        // The old alias-only comparison refuses exactly the same downloaded quote.
        assertNotNull(OrderSubmission.totals(restored.copy(serverOutletId = null)).schemeProblem)
        val intent = OrderSubmission.intent(scope, restored, check.requestId, 1200)
        val payload = JSONObject(intent.serializedOperation).getJSONObject("payload")
        assertEquals("@checkin:${check.requestId}", payload.getString("visitId"))
        assertFalse(payload.has("outletId"))
        val wire = LocalCustomers.materialize(cache, JSONObject(intent.serializedOperation))!!
        assertEquals(payload.getString("visitId"), wire.getJSONObject("payload").getString("visitId"))
        assertTrue(OrderSubmission.sameActivity(OrderSubmission.activity(restored), wire.getJSONObject("payload").getJSONObject("activity")))
        assertFalse(OrderSubmission.activity(restored).has("serverOutletId"))
        assertEquals(snapshot, cache.orderTerms(alias)!!.schemesJson)
    }

    @Test fun orderCannotSubstituteAnotherCustomersAcknowledgement(): Unit = runBlocking {
        val (cache, check) = orderStore()
        val draft = OrderDraftRules.build(cache, null, check.clientVisitId, check.requestId, listOf("sample-product" to 2), 1100)
        for (forged in listOf(draft.copy(serverOutletId = null), draft.copy(serverOutletId = "other-outlet"))) {
            assertTrue(runCatching { OrderDraftRules.validate(cache, forged, null) }.isFailure)
        }
    }

    @Test fun approvedCaptureWithNothingQuotedStillSavesAnUnpricedOrder(): Unit = runBlocking {
        val (cache, check) = orderStore(unquoted = true)
        val draft = OrderDraftRules.build(cache, null, check.clientVisitId, check.requestId, listOf("sample-product" to 2), 1100)
        assertNull(draft.lines.single().unitPriceMinor)
        assertEquals("PC", draft.lines.single().uom)
        val restored = OrderDraftCodec.decode(OrderDraftCodec.encode(draft))
        OrderDraftRules.validate(cache, restored, null)
        val totals = OrderSubmission.totals(restored)
        assertNull(totals.schemeProblem)
        assertEquals("Priced by the office", totals.amountText)
        val wire = JSONObject(OrderSubmission.intent(scope, restored, check.requestId, 1200).serializedOperation)
        assertEquals("PC", wire.getJSONObject("payload").getJSONObject("activity").getJSONArray("lines").getJSONObject(0).getString("uom"))
    }
}
