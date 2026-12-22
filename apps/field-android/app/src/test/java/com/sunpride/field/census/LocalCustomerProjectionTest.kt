package com.sunpride.field.census

import com.sunpride.field.storage.*
import com.sunpride.field.support.FakeFieldStore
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
}
