package com.sunpride.field.sync

import com.sunpride.field.device.DeviceSigner
import com.sunpride.field.device.KeyProtection
import com.sunpride.field.storage.*
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.util.UUID
import com.sunpride.field.AppEnvironment
import com.sunpride.field.auth.AuthClient
import com.sunpride.field.auth.ServerFunctions
import com.sunpride.field.auth.InMemorySessionVault
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import java.util.Base64

class BootstrapTest {
    private fun fixture(name: String) = javaClass.classLoader!!.getResourceAsStream(name)!!.bufferedReader().use { it.readText() }
    private val first get() = fixture("bootstrap-response.json")
    private val next get() = fixture("bootstrap-next-page.json")
    private fun page(text: String, number: Int, next: String?, cursor: String?) = JSONObject(text)
        .put("page", number).put("nextPageCursor", next ?: JSONObject.NULL).put("syncCursor", cursor ?: JSONObject.NULL).toString()
    @Test fun codecFixturesAndMalformed() {
        val p = BootstrapCodec.page(first)
        assertEquals("scope-v1", p.fingerprint)
        assertEquals("planned-1", p.visits.single().id)
        assertEquals("opaque-page-2", BootstrapCodec.page(next).next)
        for (text in listOf(first, next)) {
            assertEquals(JSONObject(text).toString(), JSONObject(String(BootstrapCodec.encode(BootstrapCodec.page(text)))).toString())
        }
        assertEquals("bootstrap.request", JSONObject(String(BootstrapCodec.request("device-1", "2026-09-26"))).getString("type"))
        listOf("error-invalid-cursor.json", "error-rebootstrap-required.json", "error-device-revoked.json", "error-version-unsupported.json")
            .forEach { name ->
                val text = fixture(name)
                val parsed = BootstrapCodec.error(text)
                assertTrue(parsed.code.isNotBlank())
                assertEquals(JSONObject(text).toString(), JSONObject(String(BootstrapCodec.encode(parsed))).toString())
            }
        assertEquals("version_unsupported", BootstrapCodec.error(
            """{"type":"error.response","contractVersion":1,"serverTime":1790380800000,"code":"version_unsupported","message":"version_unsupported","retryable":false}""").code)
        for (bad in listOf(first.dropLast(7), JSONObject(first).put("contractVersion", 2).toString(),
            JSONObject(first).put("employee", JSONObject.NULL).toString(),
            JSONObject(first).put("nextPageCursor", JSONObject.NULL).put("syncCursor", JSONObject.NULL).toString())) {
            assertThrows(WireFailure::class.java) { BootstrapCodec.page(bad) }
        }
        val unknown = JSONObject(fixture("unknown-response-enum.json"))
        assertFalse(BootstrapCodec.page(JSONObject(first)
            .put("employee", JSONObject(first).getJSONObject("employee").put("role", "future_role")).toString()).supported)
        assertEquals(ResponseStatus.Unknown("future_pending"),
            responseStatus(unknown.getJSONArray("results").getJSONObject(0).getString("status")))
    }
    @Test fun checkerBootstrapIsSupportedWithoutBecomingASalesperson() {
        val input = JSONObject(first)
        input.getJSONObject("employee").put("role", "checker").put("selling", false)
        val decoded = BootstrapCodec.page(input.toString())
        assertTrue(decoded.supported)
        assertEquals("checker", JSONObject(BootstrapCodec.snapshot(listOf(decoded)).employeeJson).getString("role"))
        assertFalse(decoded.employee.getBoolean("selling"))
    }

    @Test fun callSheetFixtureAndAbsentFieldDecode() {
        val sheet = BootstrapCodec.page(fixture("bootstrap-call-sheet-response.json")).callSheets.single()
        assertEquals("outlet-1", sheet.outletId)
        assertEquals(2L, sheet.revision)
        assertEquals("Puregold Example", sheet.header.accountName)
        assertNull(sheet.header.receivingInCharge)
        assertEquals(listOf("product-1", "product-2"), sheet.lines.map { it.productId })
        assertEquals("₱189.00", sheet.lines.first().pricing)
        assertNull(sheet.lines.last().barcode)
        assertTrue(BootstrapCodec.page(first).callSheets.isEmpty())
    }
    @Test fun activityRulesDecodeStrictlyAndStayOptional() {
        val text = fixture("bootstrap-activity-rules-response.json")
        val rules = BootstrapCodec.page(text).activityRules!!
        assertEquals(listOf("merchandise", "complaint", "future-intent"), rules.map { it.intent })
        assertEquals(RuleActivity("merchandising", true), rules.first().activities.first())
        // Unknown intents/kinds stay raw; they never become a form this phone pretends to support.
        assertEquals("future_form", rules.last().activities.single().kind)
        assertNull(BootstrapCodec.page(first).activityRules)
        assertTrue(BootstrapCodec.snapshot(listOf(BootstrapCodec.page(first))).activityRules.isEmpty())
        assertEquals(rules, BootstrapCodec.snapshot(listOf(BootstrapCodec.page(text))).activityRules)
        val mutations: List<(JSONObject) -> Unit> = listOf(
            { it.put("activityRules", JSONObject.NULL) },
            { it.getJSONArray("activityRules").getJSONObject(0).remove("version") },
            { it.getJSONArray("activityRules").getJSONObject(0).put("label", "x") },
            { it.getJSONArray("activityRules").getJSONObject(0).getJSONArray("activities").getJSONObject(0).put("required", "yes") },
            { it.getJSONArray("activityRules").put(it.getJSONArray("activityRules").getJSONObject(0)) })
        for (mutate in mutations) {
            val bad = JSONObject(text).also(mutate).toString()
            assertThrows(WireFailure::class.java) { BootstrapCodec.page(bad) }
        }
        // Pages of one download must agree on the rule set.
        val one = BootstrapCodec.page(page(text, 1, "next", null))
        val other = JSONObject(text).also { it.getJSONArray("activityRules").remove(2) }
        val two = BootstrapCodec.page(page(other.toString(), 2, null, "cursor"))
        assertThrows(IllegalArgumentException::class.java) { BootstrapCodec.snapshot(listOf(one, two)) }
    }
    @Test fun activityRulesSurviveStagingInTheGenericSnapshotTable() = runBlocking {
        val store = com.sunpride.field.support.FakeFieldStore(StoreScope("a", "d", "s"))
        val snapshot = BootstrapCodec.snapshot(listOf(BootstrapCodec.page(fixture("bootstrap-activity-rules-response.json"))))
        store.swap(store.stage(snapshot), "cursor", Long.MAX_VALUE, Long.MAX_VALUE)
        assertEquals(3, store.activityRules().size)
    }
    @Test fun callSheetMalformedRequiredFieldsAndWrongPageOutletFailClosed() {
        val original = fixture("bootstrap-call-sheet-response.json")
        val mutations: List<(JSONObject) -> Unit> = listOf(
            { it.put("callSheets", JSONObject.NULL) },
            { it.getJSONArray("callSheets").getJSONObject(0).put("revision", 0) },
            { it.getJSONArray("callSheets").getJSONObject(0).put("revision", 1.5) },
            { it.getJSONArray("callSheets").getJSONObject(0).put("outletId", "not-in-page") },
            { it.getJSONArray("callSheets").getJSONObject(0).getJSONObject("header").remove("foc") },
            { it.getJSONArray("callSheets").getJSONObject(0).getJSONObject("header").put("accountName", "") },
            { it.getJSONArray("callSheets").getJSONObject(0).getJSONArray("lines").getJSONObject(0).remove("pricing") },
            { it.getJSONArray("callSheets").getJSONObject(0).put("lines", org.json.JSONArray().apply {
                repeat(101) { put(JSONObject().put("productId", "p$it").put("code", "").put("name", "")
                    .put("uom", "").put("barcode", JSONObject.NULL).put("pricing", JSONObject.NULL)) }
            }) }
        )
        mutations.forEach { mutate ->
            val o = JSONObject(original); mutate(o)
            assertThrows(WireFailure::class.java) { BootstrapCodec.page(o.toString()) }
        }
    }
    @Test fun nullableCallSheetTextAllowsEmptyStringButRequiresKeys() {
        val o = JSONObject(fixture("bootstrap-call-sheet-response.json"))
        o.getJSONArray("callSheets").getJSONObject(0).getJSONObject("header").put("address", "")
        assertEquals("", BootstrapCodec.page(o.toString()).callSheets.single().header.address)
    }
    private fun v2OffRoute(): JSONObject = JSONObject(fixture("bootstrap-call-sheet-response.json")).apply {
        // This marker is added by the production V2Wire boundary after scope/epoch validation.
        put("v2SnapshotId", "validated-v2-snapshot")
        getJSONArray("outlets").put(JSONObject(getJSONArray("outlets").getJSONObject(0).toString()).put("id", "outlet-2"))
        getJSONArray("callSheets").put(JSONObject(getJSONArray("callSheets").getJSONObject(0).toString()).put("outletId", "outlet-2"))
    }
    @Test fun F310_v2ScopedOffRouteSheetsDoNotRequireAPlannedVisit() {
        val snapshot = BootstrapCodec.snapshot(listOf(BootstrapCodec.page(v2OffRoute().toString())))
        assertEquals(1, snapshot.visits.size)
        assertEquals(listOf("outlet-1", "outlet-2"), snapshot.callSheets.map { it.outletId })
        assertEquals(2, snapshot.outlets.size)
    }
    @Test fun F310_v2ScopedRosterCanHaveNoPlanWhileV1RemainsPlannedOnly() {
        val o = v2OffRoute().put("plannedVisits", org.json.JSONArray())
        assertEquals(2, BootstrapCodec.snapshot(listOf(BootstrapCodec.page(o.toString()))).callSheets.size)
        o.remove("v2SnapshotId")
        assertThrows(WireFailure::class.java) { BootstrapCodec.page(o.toString()) }
    }
    @Test fun F310_v2NeverAcceptsSheetsOutsideTheAuthorizedOutletRoster() {
        val o = v2OffRoute()
        o.getJSONArray("callSheets").getJSONObject(1).put("outletId", "foreign-outlet")
        assertThrows(IllegalArgumentException::class.java) { BootstrapCodec.snapshot(listOf(BootstrapCodec.page(o.toString()))) }
    }
    @Test fun multipageCallSheetsMergeAndPromoteOnlyAtFinalCursor() {
        val one = page(fixture("bootstrap-call-sheet-response.json"), 1, "page-2", null)
        val two = JSONObject(fixture("bootstrap-call-sheet-response.json"))
        two.getJSONArray("plannedVisits").getJSONObject(0).put("id", "planned-2").put("outletId", "outlet-2")
        two.getJSONArray("outlets").getJSONObject(0).put("id", "outlet-2")
        two.getJSONArray("callSheets").getJSONObject(0).put("outletId", "outlet-2")
        val store = Store()
        val transport = Transport(mutableListOf(200 to one, 200 to page(two.toString(), 2, null, "final")))
        BootstrapClient(transport, Signer(), "device-1", { store }).fetch("2026-09-26", "issuer|person")
        assertEquals(listOf("outlet-1", "outlet-2"), store.snapshot!!.callSheets.map { it.outletId })
        assertEquals(2, store.snapshot!!.outlets.size)
        assertEquals(1, store.swaps)
        assertEquals("final", store.token)
    }
    @Test fun conflictingCallSheetAcrossPagesNeverPromotes() {
        val one = page(fixture("bootstrap-call-sheet-response.json"), 1, "page-2", null)
        val two = JSONObject(fixture("bootstrap-call-sheet-response.json"))
        two.getJSONArray("callSheets").getJSONObject(0).put("revision", 3)
        val store = Store()
        val transport = Transport(mutableListOf(200 to one, 200 to page(two.toString(), 2, null, "final")))
        assertThrows(BootstrapFailure::class.java) {
            BootstrapClient(transport, Signer(), "device-1", { store }).fetch("2026-09-26", "issuer|person")
        }
        assertNull(store.snapshot); assertEquals(0, store.swaps)
    }
    @Test fun optionalSequenceIsValidatedAndRoundTripsWithoutRequiringIt() {
        val absent = JSONObject(first).apply { getJSONArray("plannedVisits").getJSONObject(0).remove("sequence") }
        assertFalse(JSONObject(BootstrapCodec.page(absent.toString()).visits.single().json).has("sequence"))
        for (value in listOf(0, 4, Int.MAX_VALUE)) {
            val wire = JSONObject(absent.toString()).apply { getJSONArray("plannedVisits").getJSONObject(0).put("sequence", value) }
            assertEquals(value, JSONObject(BootstrapCodec.page(wire.toString()).visits.single().json).getInt("sequence"))
        }
        for (value in listOf(-1, 1.5, "2", true, JSONObject.NULL, 2147483648L)) {
            val wire = JSONObject(absent.toString()).apply { getJSONArray("plannedVisits").getJSONObject(0).put("sequence", value) }
            assertThrows(WireFailure::class.java) { BootstrapCodec.page(wire.toString()) }
        }
    }
    @Test fun optionalRouteOutletFieldsAreValidatedAndOlderServersStillDecode() {
        val outlet = BootstrapCodec.page(first).outlets.single()
        val json = JSONObject(outlet.json)
        assertEquals("OUT-0001", json.getString("code"))
        assertEquals(14.5764, json.getDouble("latitude"), 0.0)
        val bare = JSONObject(first).apply {
            val o = getJSONArray("outlets").getJSONObject(0)
            listOf("code", "address", "latitude", "longitude").forEach { o.remove(it) }
        }
        assertFalse(JSONObject(BootstrapCodec.page(bare.toString()).outlets.single().json).has("latitude"))
        val bad = listOf<(JSONObject) -> Unit>(
            { it.remove("longitude") }, { it.put("latitude", 91) }, { it.put("longitude", "121") },
            { it.put("address", "") }, { it.put("customerId", 7) }, { it.put("code", 5) })
        for (mutate in bad) {
            val wire = JSONObject(first).apply { mutate(getJSONArray("outlets").getJSONObject(0)) }
            assertThrows(WireFailure::class.java) { BootstrapCodec.page(wire.toString()) }
        }
    }
    @Test fun optionalOutletTerritoryIsBothOrNeither() {
        val json = JSONObject(BootstrapCodec.page(first).outlets.single().json)
        assertEquals("territory-1", json.getString("territoryId")); assertEquals("PASIG-01", json.getString("territoryCode"))
        val bare = JSONObject(first).apply {
            getJSONArray("outlets").getJSONObject(0).apply { remove("territoryId"); remove("territoryCode") }
        }
        assertFalse(JSONObject(BootstrapCodec.page(bare.toString()).outlets.single().json).has("territoryId"))
        val bad = listOf<(JSONObject) -> Unit>({ it.remove("territoryCode") }, { it.remove("territoryId") },
            { it.put("territoryId", "") }, { it.put("territoryCode", 3) }, { it.put("territoryId", JSONObject.NULL) })
        for (mutate in bad) {
            val wire = JSONObject(first).apply { mutate(getJSONArray("outlets").getJSONObject(0)) }
            assertThrows(WireFailure::class.java) { BootstrapCodec.page(wire.toString()) }
        }
    }
    private class Store : FieldStore {
        var snapshot: ScopedSnapshot? = null; var token: String? = "old"; var held = false; var swaps = 0
        override suspend fun stage(snapshot: ScopedSnapshot): String { this.snapshot = snapshot; return "generation" }
        override suspend fun swap(generation: String, cursor: String, leaseExpiresAt: Long, cacheExpiresAt: Long, releaseHeld: Boolean) {
            token = cursor; if (releaseHeld) held = false; swaps++
        }
        override suspend fun todaysVisits(day: String) = snapshot?.visits ?: emptyList()
        override suspend fun outlets() = snapshot?.outlets ?: emptyList()
        override suspend fun isLeaseValid(now: Long) = !held
        override suspend fun enqueue(intent: IntentRow, now: Long) = Unit
        override suspend fun pending() = emptyList<Pair<IntentRow, OutboxRow>>()
        override suspend fun recordAck(requestId: String, entityId: String, eventIdsJson: String, serverTime: Long) = Unit
        override suspend fun recordRejection(requestId: String, code: String, kept: Boolean) = Unit
        override suspend fun ack(requestId: String): AckRow? = null
        override suspend fun cursor() = token
        override suspend fun setCursor(cursor: String?) { token = cursor }
        override suspend fun syncHealth() = "synced"
        override suspend fun setSyncHealth(value: String) = Unit
        override suspend fun holdForReview() { held = true; token = null }
    }
    private class Signer : DeviceSigner {
        override val publicKeySpki = byteArrayOf(1)
        override val protection = KeyProtection.SOFTWARE
        override fun signDer(message: ByteArray) = byteArrayOf()
        override fun sign(message: String) = message
    }
    private class Transport(var responses: MutableList<Pair<Int,String>>) : BootstrapTransport {
        var challenges = 0; var refreshes = 0; val bodies = mutableListOf<ByteArray>()
        override fun challenge(deviceId: String): Pair<String,Long> {
            challenges++; return UUID.randomUUID().toString() to 1790380800000L
        }
        override fun token(refresh: Boolean): String { if (refresh) refreshes++; return "jwt" }
        override fun post(body: ByteArray, headers: Map<String,String>, bearer: String): Pair<Int,String> {
            bodies.add(body)
            val request = JSONObject(String(body))
            if (request.has("pageCursor")) assertFalse(request.has("referenceData"))
            else assertTrue(request.getBoolean("referenceData"))
            assertEquals(com.sunpride.field.device.RequestSigner.bodyDigest(body), headers["x-mobile-body-digest"])
            assertEquals("1", headers["x-mobile-contract-version"])
            assertEquals("ANDROID", headers["x-mobile-app"])
            assertEquals("POST|/mobile/v1/bootstrap|${headers["x-mobile-body-digest"]}|${headers["x-mobile-nonce"]}|${headers["x-mobile-timestamp"]}", headers["x-mobile-signature"])
            return responses.removeAt(0)
        }
    }
    @Test fun multipageFailureDoesNotPromoteAndRetryUsesFreshProof() {
        val store = Store(); val t = Transport(mutableListOf(200 to next, 503 to ""))
        val client = BootstrapClient(t, Signer(), "device-1", { store })
        assertEquals(BootstrapFailure.Kind.RETRYABLE, assertThrows(BootstrapFailure::class.java) {
            client.fetch("2026-09-26", "issuer|person")
        }.kind)
        assertEquals("old", store.token); assertEquals(0, store.swaps)
        t.responses.addAll(listOf(200 to next, 200 to page(first, 2, null, "new")))
        client.fetch("2026-09-26", "issuer|person")
        assertEquals("new", store.token); assertEquals(1, store.swaps)
        assertEquals(4, t.challenges)
        assertEquals("opaque-page-2", JSONObject(String(t.bodies.last())).getString("pageCursor"))
    }
    @Test fun mockWebServerUsesExactSignedPostAndNoOrigin() {
        MockWebServer().use { server ->
            server.start()
            val url = server.url("/").toString().trimEnd('/')
            val env = AppEnvironment(url)
            val vault = InMemorySessionVault().apply { saveSession("sps_test-session") }
            val now = System.currentTimeMillis()
            val data = JSONObject(first)
            listOf("type", "contractVersion", "page", "serverTime", "nextPageCursor", "syncCursor").forEach { data.remove(it) }
            data.getJSONObject("appConfig").put("offlineLeaseExpiresAt", now+900000).put("cacheExpiresAt", now+900000)
            val fingerprint = data.getJSONObject("scope").getString("fingerprint")
            val scope = JSONObject().put("id", "scope").put("fingerprint", fingerprint).put("epoch", "epoch")
            val me = JSONObject().put("version", 2).put("scope", scope).put("profile", data.getJSONObject("employee"))
                .put("device", JSONObject().put("id", "device-1").put("status", "active").put("bound", true))
            server.enqueue(MockResponse().setBody("""{"version":2,"serverTime":$now,"accessToken":"spa_test","accessExpiresAt":${now+900000}}"""))
            server.enqueue(MockResponse().setBody(me.toString()))
            server.enqueue(MockResponse().setBody(JSONObject().put("version", 2)
                .put("nonce", UUID.randomUUID().toString()).put("serverTime", now).put("expiresAt", now+60000).toString()))
            val bundle = JSONObject().put("scopeId", "scope").put("scopeFingerprint", fingerprint).put("projection", "field.bundle")
                .put("params", JSONObject().put("dayFrom", "2026-09-26")).put("mode", "snapshot").put("complete", true)
                .put("authorization", JSONObject().put("epoch", "epoch").put("expiresAt", now+900000))
                .put("offlineLease", JSONObject().put("expiresAt", now+900000)).put("data", data).put("changes", org.json.JSONArray())
            server.enqueue(MockResponse().setBody(JSONObject().put("version", 2).put("serverTime", now).put("snapshotId", "snap")
                .put("nextPageCursor", JSONObject.NULL).put("nextCursor", "v2-cursor").put("hasMore", false)
                .put("bundles", org.json.JSONArray().put(bundle)).toString()))
            val auth = AuthClient(env, vault)
            val transport = LiveBootstrapTransport(env, auth, ServerFunctions(env, auth))
            BootstrapClient(transport, Signer(), "device-1", { Store() }, { 10_000L }).fetch("2026-09-26", "v2|person")
            val token = server.takeRequest(); val identity = server.takeRequest(); val challenge = server.takeRequest(); val post = server.takeRequest()
            assertEquals("/api/auth/refresh", token.path); assertEquals("/api/me", identity.path)
            assertEquals("/api/devices/challenge", challenge.path); assertEquals("/api/sync/pull", post.path)
            assertNull(post.getHeader("Origin"))
            val bytes = post.body.readByteArray()
            assertTrue(post.getHeader("x-device-signature")!!.contains(com.sunpride.field.device.RequestSigner.bodyDigest(bytes)))
            assertEquals("device-1", JSONObject(String(bytes)).getString("deviceId"))
            assertEquals(2, JSONObject(String(bytes)).getInt("version"))
            assertEquals("Bearer spa_test", post.getHeader("Authorization"))
            assertNull(post.getHeader("x-mobile-signature"))
            assertEquals("device-1", post.getHeader("x-device-id"))
        }
    }
    @Test fun unknownOrMalformedConflictIsNotAQuietRefresh() {
        for (body in listOf("{}", """{"version":2,"serverTime":123,"error":{"code":"future_conflict","retryable":false}}""")) {
            val store = Store()
            val transport = Transport(mutableListOf(409 to body))
            val error = assertThrows(BootstrapFailure::class.java) {
                BootstrapClient(transport, Signer(), "device-1", { store }).fetch("2026-09-26", "issuer|person")
            }
            assertEquals(BootstrapFailure.Kind.INVALID_RESPONSE, error.kind)
            assertFalse(SyncRefresh.pending(error))
            assertEquals(1, transport.challenges)
        }
    }

    @Test fun unauthorizedRefreshOnceAndRestart() {
        val store = Store()
        val t = Transport(mutableListOf(401 to "", 200 to first))
        BootstrapClient(t, Signer(), "device-1", { store }).fetch("2026-09-26", "issuer|person")
        assertEquals(1, t.refreshes); assertEquals(2, t.challenges)
        val r = Transport(mutableListOf(409 to fixture("error-rebootstrap-required.json"), 200 to first))
        BootstrapClient(r, Signer(), "device-1", { store }).fetch("2026-09-26", "issuer|person")
        assertEquals(2, r.challenges)
        val removed = Transport(mutableListOf(403 to fixture("error-device-revoked.json")))
        assertEquals(BootstrapFailure.Kind.REMOVED, assertThrows(BootstrapFailure::class.java) {
            BootstrapClient(removed, Signer(), "device-1", { store }).fetch("2026-09-26", "issuer|person")
        }.kind)
    }
}
