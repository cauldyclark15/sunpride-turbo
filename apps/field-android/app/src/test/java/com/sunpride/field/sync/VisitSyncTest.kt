package com.sunpride.field.sync

import com.sunpride.field.device.DeviceSigner
import com.sunpride.field.device.KeyProtection
import com.sunpride.field.device.RequestSigner
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import com.sunpride.field.storage.*
import com.sunpride.field.ui.diagnosticvisit.VisitIntentFactory
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.util.UUID

class VisitSyncTest {
    private val identity = StoreScope("issuer|person", "device-1", "scope-v1")
    private val fixture: (String) -> String = { name ->
        javaClass.classLoader!!.getResourceAsStream(name)!!.bufferedReader().use { it.readText() }
    }
    private class Signer : DeviceSigner {
        override val publicKeySpki = byteArrayOf(1)
        override val protection = KeyProtection.SOFTWARE
        override fun signDer(message: ByteArray) = byteArrayOf()
        override fun sign(message: String) = message
    }
    private class Store : FieldStore {
        val rows = mutableListOf<Pair<IntentRow, OutboxRow>>()
        val acks = mutableMapOf<String, AckRow>()
        val deltas = mutableMapOf<String, DeltaRow>()
        var token: String? = "old"; var health = "synced"; var held = false; var expired = false
        var visits: List<SnapshotItem> = emptyList(); var outlets: List<SnapshotItem> = emptyList()
        var workforceCurrent = true
        override suspend fun workforceSnapshotCurrent() = workforceCurrent && !held
        override suspend fun stage(snapshot: ScopedSnapshot) = "g"
        override suspend fun swap(generation: String, cursor: String, leaseExpiresAt: Long, cacheExpiresAt: Long, releaseHeld: Boolean) {
            token = cursor; if (releaseHeld) { held = false; health = "synced" }
        }
        override suspend fun todaysVisits(day: String) = visits
        override suspend fun outlets() = outlets
        override suspend fun isLeaseValid(now: Long) = !held && !expired
        override suspend fun enqueue(intent: IntentRow, now: Long) {
            check(!held && rows.none { it.first.requestId == intent.requestId })
            rows += intent to OutboxRow(intent.account, intent.deviceId, intent.scope, intent.requestId, intent.createdAt)
        }
        override suspend fun pending() = rows.filter { it.second.state in setOf("pending", "sending") }
        override suspend fun history() = rows.toList()
        override suspend fun intent(requestId: String) = rows.find { it.first.requestId == requestId }?.first
        override suspend fun markSending(ids: List<String>) {
            check(ids.all { id -> rows.any { it.first.requestId == id && it.second.state == "pending" } })
            ids.forEach { id ->
                val i = rows.indexOfFirst { it.first.requestId == id }
                rows[i] = rows[i].first to rows[i].second.copy(state = "sending")
            }
        }
        override suspend fun resetSending() {
            rows.indices.forEach { i -> if (rows[i].second.state == "sending")
                rows[i] = rows[i].first to rows[i].second.copy(state = "pending") }
        }
        override suspend fun recordAck(requestId: String, entityId: String, eventIdsJson: String, serverTime: Long) {
            val i = rows.indexOfFirst { it.first.requestId == requestId }
            check(i >= 0 && rows[i].second.state in setOf("pending", "sending", "done"))
            val first = rows[i].first
            val ack = AckRow(first.account, first.deviceId, first.scope, requestId, entityId, eventIdsJson, serverTime)
            check(acks[requestId] == null || acks[requestId] == ack) { "Conflicting ack" }
            acks[requestId] = ack
            rows[i] = rows[i].first to rows[i].second.copy(state = "done")
        }
        override suspend fun recordRejection(requestId: String, code: String, kept: Boolean) {
            check(code.isNotBlank())
            val i = rows.indexOfFirst { it.first.requestId == requestId }
            check(i >= 0 && rows[i].second.state in setOf("pending", "sending"))
            rows[i] = rows[i].first to rows[i].second.copy(state = if (kept) "office" else "review", rejectionCode = code)
        }
        override suspend fun ack(requestId: String) = acks[requestId]
        override suspend fun cursor() = token
        override suspend fun setCursor(cursor: String?) { token = cursor }
        override suspend fun syncHealth() = health
        override suspend fun setSyncHealth(value: String) { check(!held || value == "held_for_review"); health = value }
        var successes = 0
        override suspend fun markSyncSuccess(now: Long) { check(!held); health = "synced"; successes++ }
        override suspend fun holdForReview() { held = true; token = null; health = "held_for_review" }
        var purged = false
        override suspend fun purgeCacheForReview() { holdForReview(); purged = true; visits = emptyList(); outlets = emptyList() }
        override suspend fun delta(entity: String, id: String) = deltas["$entity:$id"]
        override suspend fun applyDelta(changes: List<DeltaRow>, nextCursor: String) {
            changes.forEach { c -> if ((deltas["${c.entity}:${c.entityId}"]?.revision ?: 0) < c.revision)
                deltas["${c.entity}:${c.entityId}"] = c }
            token = nextCursor
        }
    }
    private class Transport : VisitTransport {
        var nonce = 0
        val sent = mutableListOf<Pair<String, ByteArray>>()
        val replies = ArrayDeque<Pair<Int, String>>()
        var handler: ((String, JSONObject) -> Pair<Int, String>)? = null
        override fun challenge(deviceId: String): Pair<String, Long> = UUID.randomUUID().toString().also { nonce++ } to 1790380860000L
        override fun token(refresh: Boolean) = "test-bearer"
        override fun post(path: String, bytes: ByteArray, headers: Map<String, String>, bearer: String): Pair<Int, String> {
            assertEquals(RequestSigner.bodyDigest(bytes), headers["x-mobile-body-digest"])
            assertEquals("POST|$path|${headers["x-mobile-body-digest"]}|${headers["x-mobile-nonce"]}|${headers["x-mobile-timestamp"]}", headers["x-mobile-signature"])
            sent += path to bytes.copyOf()
            return handler?.invoke(path, JSONObject(String(bytes))) ?: replies.removeFirst()
        }
    }
    private fun pull(next: String = "next", more: Boolean = false, changes: JSONArray = JSONArray()) =
        JSONObject().put("type", "pull.response").put("contractVersion", 1).put("serverTime", 1)
            .put("changes", changes).put("nextCursor", next).put("hasMore", more).toString()
    private fun pushResult(ops: JSONArray, status: String = "accepted", code: String = "unsupported_operation") =
        JSONObject().put("type", "push.response").put("contractVersion", 1).put("serverTime", 1)
            .put("results", JSONArray().apply { for (i in 0 until ops.length()) {
                val op = ops.getJSONObject(i)
                put(JSONObject().put("kind", op.getString("kind")).put("clientRequestId", op.getString("clientRequestId"))
                    .put("status", status).apply {
                        if (status == "accepted") put("ack", JSONObject().put("entityId", "server-visit")
                            .put("eventIds", JSONArray().put("event-1")).put("serverTime", 1))
                        else put("code", code)
                    })
            } }).toString()
    private fun engine(store: Store, transport: Transport, bootstrap: suspend () -> Unit = {}) =
        VisitSync(SignedVisitGateway(transport, Signer(), identity.deviceId, { 0L }), store, identity,
            bootstrap, pause = {}, jitter = { 0 })
    private fun enqueue(store: Store, kind: String, client: String? = null, check: String? = null, previous: String? = null): IntentRow {
        val row = VisitIntentFactory.create(identity, kind, client, check, previous, "planned-1", "outlet-1", emptyList(),
            null, if (kind == "visit.activity") "note" else null,
            if (kind == "visit.checkOut") "completed" else null, null, null, at = 1)
        runBlocking { store.enqueue(row, 1) }
        return row
    }
    @Test fun freshEndAfterRefusedAttemptsReachesTransportUsingTheAcceptedVisitAck() = runBlocking {
        val store = Store(); val transport = Transport()
        val start = enqueue(store, "visit.checkIn")
        val order = enqueue(store, "visit.activity", start.clientVisitId, start.requestId, start.requestId)
        store.recordAck(start.requestId, "accepted-visit", "[]", 100)
        store.recordAck(order.requestId, "accepted-order", "[]", 100)
        val refused = enqueue(store, "visit.checkOut", start.clientVisitId, start.requestId, order.requestId)
        store.recordRejection(refused.requestId, "invalid_transition", kept = true)
        val poisoned = enqueue(store, "visit.checkOut", start.clientVisitId, start.requestId, refused.requestId)
        store.recordRejection(poisoned.requestId, "dependency_missing")
        val retry = enqueue(store, "visit.checkOut", start.clientVisitId, start.requestId, order.requestId)
        transport.handler = { path, body ->
            if (path.endsWith("push")) {
                val sent = body.getJSONArray("operations")
                assertEquals(1, sent.length())
                assertEquals(retry.requestId, sent.getJSONObject(0).getString("clientRequestId"))
                assertEquals(order.requestId, sent.getJSONObject(0).getJSONArray("dependsOn").getString(0))
                assertEquals("accepted-visit", sent.getJSONObject(0).getJSONObject("payload").getString("visitId"))
                200 to pushResult(sent)
            } else 200 to pull()
        }
        val sync = engine(store, transport)
        sync.sync()
        assertNull(sync.lastFailure)
        assertEquals("done", store.rows.last().second.state)
        assertEquals(refused.serializedOperation, store.intent(refused.requestId)!!.serializedOperation)
        assertEquals(poisoned.serializedOperation, store.intent(poisoned.requestId)!!.serializedOperation)
        assertEquals(listOf("done", "done", "office", "review", "done"), store.rows.map { it.second.state })
    }

    @Test fun locationFollowUpWaitsForCaptureAckAndNeverNeedsAVisitId() = runBlocking {
        val store = Store(); val transport = Transport()
        val original = enqueue(store, "visit.checkIn")
        val op = JSONObject(original.serializedOperation).put("kind", com.sunpride.field.census.CensusRules.KIND)
        store.rows[0] = original.copy(kind = com.sunpride.field.census.CensusRules.KIND, serializedOperation = op.toString()) to store.rows[0].second
        val at = System.currentTimeMillis()
        val fix = JSONObject().put("latitude", 10.0).put("longitude", 123.0).put("accuracyMeters", 10.0)
            .put("fixTime", at).put("provider", "gps").put("mockSignal", false)
        val session = com.sunpride.field.census.StoreLocationTag.start(original.requestId, null, null, at)
        val tag = com.sunpride.field.census.StoreLocationTag.intent(identity, session, fix, at)
        store.enqueue(tag, at)
        transport.handler = { path, body -> if (path.endsWith("push")) 200 to pushResult(body.getJSONArray("operations")) else 200 to pull() }
        engine(store, transport).sync()
        val pushes = transport.sent.filter { it.first.endsWith("push") }.map { JSONObject(String(it.second)).getJSONArray("operations") }
        assertEquals(2, pushes.size)
        assertEquals(com.sunpride.field.census.CensusRules.KIND, pushes[0].getJSONObject(0).getString("kind"))
        assertEquals(com.sunpride.field.census.StoreLocationTag.KIND, pushes[1].getJSONObject(0).getString("kind"))
        assertEquals(original.requestId, pushes[1].getJSONObject(0).getJSONArray("dependsOn").getString(0))
        assertFalse(pushes[1].getJSONObject(0).getJSONObject("payload").has("visitId"))
        assertEquals(tag.serializedOperation, store.rows.last().first.serializedOperation)
        assertTrue(store.rows.all { it.second.state == "done" })
    }
    @Test fun noFixTimeoutAndNextVisitRetryKeepOneCustomerAndUploadOnlyTheLaterReading() = runBlocking {
        val store = Store(); val transport = Transport()
        val original = enqueue(store, "visit.checkIn")
        val op = JSONObject(original.serializedOperation).put("kind", com.sunpride.field.census.CensusRules.KIND)
        store.rows[0] = original.copy(kind = com.sunpride.field.census.CensusRules.KIND, serializedOperation = op.toString()) to store.rows[0].second
        val customerBytes = store.rows.single().first.serializedOperation
        val now = System.currentTimeMillis()
        val first = com.sunpride.field.census.StoreLocationTag.start(original.requestId, null, null,
            now - com.sunpride.field.census.StoreLocationTag.WINDOW)
        val timeout = com.sunpride.field.census.StoreLocationTag.tick(first, null, now)
        assertFalse(timeout.improved); assertEquals("failed", timeout.report!!.status)
        assertEquals(1, store.rows.size) // no fabricated pin or second customer on timeout
        val retry = com.sunpride.field.census.StoreLocationTag.retry(JSONObject(first.toString()), original.requestId, null, null, now)
        val fix = JSONObject().put("latitude", 10.0).put("longitude", 123.0).put("accuracyMeters", 10.0)
            .put("fixTime", now).put("provider", "gps").put("mockSignal", false)
        assertTrue(com.sunpride.field.census.StoreLocationTag.tick(retry, fix, now).improved)
        val later = com.sunpride.field.census.StoreLocationTag.intent(identity, retry, fix, now)
        store.enqueue(later, now)
        transport.handler = { path, body -> if (path.endsWith("push")) 200 to pushResult(body.getJSONArray("operations")) else 200 to pull() }
        engine(store, transport).sync()
        engine(store, transport).sync()
        val pushes = transport.sent.filter { it.first.endsWith("push") }.map { JSONObject(String(it.second)).getJSONArray("operations") }
        assertEquals(2, pushes.size)
        assertEquals(original.requestId, pushes[0].getJSONObject(0).getString("clientRequestId"))
        val sent = pushes[1].getJSONObject(0)
        assertEquals(later.requestId, sent.getString("clientRequestId"))
        assertEquals(original.requestId, sent.getJSONArray("dependsOn").getString(0))
        assertEquals(original.requestId, sent.getJSONObject("payload").getString("captureId"))
        assertEquals(fix.toString(), sent.getJSONObject("payload").getJSONObject("location").toString())
        assertEquals(customerBytes, store.rows.first().first.serializedOperation)
        assertEquals(later.serializedOperation, store.rows.last().first.serializedOperation)
        assertTrue(store.rows.all { it.second.state == "done" })
    }
    @Test fun missingOriginalStoreFreezesOnlyItsFollowUp() = runBlocking {
        val store = Store(); val transport = Transport(); val at = System.currentTimeMillis()
        val fix = JSONObject().put("latitude", 10.0).put("longitude", 123.0).put("accuracyMeters", 10.0)
            .put("fixTime", at).put("provider", "gps").put("mockSignal", false)
        val session = com.sunpride.field.census.StoreLocationTag.start(UUID.randomUUID().toString(), null, null, at)
        store.enqueue(com.sunpride.field.census.StoreLocationTag.intent(identity, session, fix, at), at)
        transport.handler = { _, _ -> 200 to pull() }
        engine(store, transport).sync()
        assertEquals("review", store.rows.single().second.state)
        assertEquals("dependency_missing", store.rows.single().second.rejectionCode)
        assertFalse(transport.sent.any { it.first.endsWith("push") })
    }
    @Test fun customerDraftSharesWithoutVisitDependenciesAndKeepsBytesAfterOfflineRetry() = runBlocking {
        val store = Store(); val transport = Transport()
        val book = com.sunpride.field.census.CustomerDrafts().save(com.sunpride.field.census.CustomerCapture.Draft(
            com.sunpride.field.census.CustomerCapture.Form(), null, null))
        val draft = com.sunpride.field.census.CustomerDraftSharing.changes(identity, null, book.json(), 1000).single()
        store.enqueue(draft, 1000)
        transport.handler = { path, _ -> if (path.endsWith("push")) throw java.io.IOException("no signal") else 200 to pull() }
        engine(store, transport).sync() // return value means the flight ran, not successful delivery
        assertEquals("retry_pending", store.health)
        assertEquals("pending", store.history().single().second.state)
        assertEquals(draft.serializedOperation, store.history().single().first.serializedOperation)
        assertNull(store.ack(draft.requestId))
        transport.handler = { path, body -> if (path.endsWith("push")) 200 to pushResult(body.getJSONArray("operations")) else 200 to pull() }
        assertTrue(engine(store, transport).sync())
        assertEquals("done", store.history().single().second.state)
        assertEquals(draft.serializedOperation, store.history().single().first.serializedOperation)
        assertNotNull(store.ack(draft.requestId))
    }
    @Test fun enrollmentPhotoSizedSavesAreSplitBeforeTheRequestLimit() = runBlocking {
        val store = Store(); val transport = Transport()
        repeat(2) {
            val row = enqueue(store,"visit.checkIn")
            val op = JSONObject(row.serializedOperation).put("kind",com.sunpride.field.census.CensusRules.KIND)
            op.getJSONObject("payload").put("photoSizedFixture","x".repeat(600000))
            val i = store.rows.indexOfFirst { it.first.requestId == row.requestId }
            store.rows[i] = row.copy(kind=com.sunpride.field.census.CensusRules.KIND,serializedOperation=op.toString()) to store.rows[i].second
        }
        transport.handler = { path,body -> if(path.endsWith("push")) 200 to pushResult(body.getJSONArray("operations")) else 200 to pull() }
        engine(store,transport).sync()
        val pushes = transport.sent.filter { it.first.endsWith("push") }
        assertEquals(2,pushes.size)
        assertTrue(pushes.all { it.second.size < 1024*1024 })
        assertTrue(store.rows.all { it.second.state == "done" })
    }
    /** SP-0198: exercise the same orchestration used by LiveFieldBackend, not just VisitSync in isolation. */
    @Test fun freshDownloadAndRecoveredHoldSendSavedWorkInTheSameAttempt() = runBlocking {
        for (held in listOf(false, true)) {
            val store = Store(); val transport = Transport(); val saved = enqueue(store, "visit.checkIn")
            if (held) store.holdForReview() else store.token = null
            var downloads = 0
            transport.handler = { path, body ->
                assertFalse("only verified same-scope bootstrap releases the hold", store.held)
                if (path.endsWith("push")) 200 to pushResult(body.getJSONArray("operations")) else 200 to pull()
            }
            val response = JSONObject(fixture("bootstrap-response.json"))
                .put("page", 1).put("nextPageCursor", JSONObject.NULL).put("syncCursor", "fresh")
            response.getJSONObject("scope").put("fingerprint", identity.fingerprint)
            val bootstrapTransport = object : BootstrapTransport {
                override fun token(refresh: Boolean) = "test-only"
                override fun challenge(deviceId: String) = UUID.randomUUID().toString() to 1790380860000L
                override fun post(body: ByteArray, headers: Map<String, String>, bearer: String) = 200 to response.toString()
            }
            val session = FieldSyncSession(identity.account, identity.deviceId, { store }, {
                downloads++
                // Real decoder/stage/swap path, with only the network and encrypted-store boundary replaced.
                BootstrapClient(bootstrapTransport, Signer(), identity.deviceId, { store }, { 0L })
                    .fetch(subject = identity.account).fingerprint
            }, SignedVisitGateway(transport, Signer(), identity.deviceId, { 0L }))
            assertEquals(identity, session.sync(identity))
            assertEquals(1, downloads)
            assertEquals("done", store.history().single().second.state)
            assertEquals(saved.serializedOperation, store.history().single().first.serializedOperation)
            assertEquals(saved.requestId, store.acks.keys.single())
            assertEquals(1, transport.sent.count { it.first.endsWith("push") })
        }
    }

    /** SP-0282: exercise the production session + IO sync + HTTP interceptor together.
     * Only the HTTP replies and encrypted-store boundary are fixtures, not a live phone proof. */
    @Test fun recoveredCursorRefreshIsNotARefusedSaveButFailedRefreshesStillReport() = runBlocking {
        for (outcome in listOf("completed", "offline", "held", "followup_failed", "changed_scope")) {
            MockWebServer().use { server ->
                server.start()
                val store = Store(); val transport = Transport()
                val book = com.sunpride.field.census.CustomerDrafts().save(com.sunpride.field.census.CustomerCapture.Draft(
                    com.sunpride.field.census.CustomerCapture.Form(), null, null))
                val saved = com.sunpride.field.census.CustomerDraftSharing.changes(identity, null, book.json(), 1000).single()
                store.enqueue(saved, 1000)
                val reports = mutableListOf<Int>()
                val http = okhttp3.OkHttpClient.Builder().addInterceptor(com.sunpride.field.telemetry.ApiCallInterceptor(
                    { _, _, status, _, _ -> reports += status })).build()
                val conflict = """{"version":2,"serverTime":123,"error":{"code":"rebootstrap_required","action":"rebootstrap","retryable":false}}"""
                server.enqueue(MockResponse().setResponseCode(409).setBody(conflict))
                var first = true
                transport.handler = { path, body ->
                    if (first) {
                        first = false
                        http.newCall(okhttp3.Request.Builder().url(server.url(V2Wire.PULL))
                            .post(body.toString().toRequestBody()).build()).execute().use { it.code to it.body!!.string() }
                    } else if (path.endsWith("push")) 200 to pushResult(body.getJSONArray("operations"))
                    else if (outcome == "followup_failed") 503 to ""
                    else 200 to pull("after-refresh")
                }
                var downloads = 0
                val session = FieldSyncSession(identity.account, identity.deviceId, { store }, {
                    downloads++
                    assertTrue(store.held)
                    assertEquals(saved, runBlocking { store.history() }.single().first)
                    if (outcome == "offline") throw BootstrapFailure(BootstrapFailure.Kind.OFFLINE)
                    if (outcome != "held" && outcome != "changed_scope") runBlocking { store.swap("g", "fresh", 999, 999, true) }
                    if (outcome == "changed_scope") "new-scope" else identity.fingerprint
                }, SignedVisitGateway(transport, Signer(), identity.deviceId, { 0L }))
                val failure = runCatching { session.sync(identity) }.exceptionOrNull()
                assertEquals(1, downloads)
                assertEquals(saved, store.history().single().first) // same immutable id and bytes throughout
                assertEquals(listOfNotNull(if (outcome == "completed") null else 409), reports)
                when (outcome) {
                    "completed" -> {
                        assertNull(failure); assertFalse(store.held); assertEquals("synced", store.health)
                        assertEquals("after-refresh", store.cursor()); assertEquals("done", store.history().single().second.state)
                        assertEquals(saved.requestId, store.acks.keys.single())
                    }
                    "offline", "followup_failed" -> assertTrue(failure is BootstrapFailure)
                    else -> { assertNull(failure); assertTrue(store.held); assertEquals("pending", store.history().single().second.state) }
                }
            }
        }
    }

    /** SP-0309: a second refresh can follow a successful upload; only the full recovered sync is success.
     * Runs the session, signed gateway, bootstrap decoder and HTTP reporting with fixture network/store boundaries. */
    @Test fun secondRefreshAfterSendCompletesWithoutResendingAcknowledgedWork() = runBlocking {
        MockWebServer().use { server ->
            server.start()
            val store = Store(); val transport = Transport()
            val book = com.sunpride.field.census.CustomerDrafts().save(com.sunpride.field.census.CustomerCapture.Draft(
                com.sunpride.field.census.CustomerCapture.Form(), null, null))
            val saved = com.sunpride.field.census.CustomerDraftSharing.changes(identity, null, book.json(), 1000).single()
            store.enqueue(saved, 1000)
            val reports = mutableListOf<Int>()
            val http = okhttp3.OkHttpClient.Builder().addInterceptor(com.sunpride.field.telemetry.ApiCallInterceptor(
                { _, _, status, _, _ -> reports += status })).build()
            repeat(2) { server.enqueue(MockResponse().setResponseCode(409).setBody(
                """{"version":2,"serverTime":123,"error":{"code":"rebootstrap_required","action":"rebootstrap","retryable":false}}""")) }
            var pulls = 0
            transport.handler = { path, body ->
                if (path.endsWith("push")) 200 to pushResult(body.getJSONArray("operations"))
                else if (++pulls <= 2) http.newCall(okhttp3.Request.Builder().url(server.url(V2Wire.PULL))
                    .post(body.toString().toRequestBody()).build()).execute().use { it.code to it.body!!.string() }
                else 200 to pull("after-second-refresh")
            }
            var downloads = 0
            val bootstrapTransport = object : BootstrapTransport {
                override fun token(refresh: Boolean) = "test-only"
                override fun challenge(deviceId: String) = UUID.randomUUID().toString() to 1790380860000L
                override fun post(body: ByteArray, headers: Map<String, String>, bearer: String): Pair<Int, String> {
                    val response = JSONObject(fixture("bootstrap-response.json"))
                        .put("page", 1).put("nextPageCursor", JSONObject.NULL).put("syncCursor", "fresh-$downloads")
                    response.getJSONObject("scope").put("fingerprint", identity.fingerprint)
                    return 200 to response.toString()
                }
            }
            val result = FieldSyncSession(identity.account, identity.deviceId, { store }, {
                downloads++
                assertTrue(store.held)
                BootstrapClient(bootstrapTransport, Signer(), identity.deviceId, { store }, { 0L })
                    .fetch(subject = identity.account).fingerprint
            }, SignedVisitGateway(transport, Signer(), identity.deviceId, { 0L })).sync(identity)
            assertEquals(identity, result)
            assertEquals(2, downloads)
            assertEquals(3, pulls)
            assertEquals(1, transport.sent.count { it.first.endsWith("push") })
            assertEquals(saved, store.history().single().first)
            assertEquals("done", store.history().single().second.state)
            assertEquals(saved.requestId, store.acks.keys.single())
            assertFalse(store.held)
            assertEquals("synced", store.health)
            assertEquals("after-second-refresh", store.cursor())
            assertEquals(1, store.successes)
            assertTrue("a fully recovered refresh is not a refused save", reports.isEmpty())
        }
    }

    @Test fun refreshDuringSendRetriesTheSameImmutableRequest() = runBlocking {
        val store = Store(); val transport = Transport()
        val book = com.sunpride.field.census.CustomerDrafts().save(com.sunpride.field.census.CustomerCapture.Draft(
            com.sunpride.field.census.CustomerCapture.Form(), null, null))
        val saved = com.sunpride.field.census.CustomerDraftSharing.changes(identity, null, book.json(), 1000).single()
        store.enqueue(saved, 1000)
        var pulls = 0; var pushes = 0; var downloads = 0
        transport.handler = { path, body ->
            if (path.endsWith("pull")) {
                if (++pulls == 1) 409 to fixture("error-rebootstrap-required.json") else 200 to pull("done")
            } else if (++pushes == 1) 409 to fixture("error-rebootstrap-required.json")
            else 200 to pushResult(body.getJSONArray("operations"))
        }
        engine(store, transport) {
            downloads++; store.swap("g", "fresh-$downloads", 999, 999, true)
        }.sync()
        assertEquals(2, downloads)
        val requests = transport.sent.filter { it.first.endsWith("push") }
        assertEquals(2, requests.size)
        assertArrayEquals(requests[0].second, requests[1].second)
        assertEquals(saved, store.history().single().first)
        assertEquals("done", store.history().single().second.state)
        assertEquals(saved.requestId, store.acks.keys.single())
        assertFalse(store.held)
        assertEquals(1, store.successes)
    }

    @Test fun repeatedRefreshIsBoundedAndKeepsWorkHeldUntilLaterVerifiedRecovery() = runBlocking {
        for (duringBootstrap in listOf(false, true)) {
            val store = Store(); val transport = Transport()
            val book = com.sunpride.field.census.CustomerDrafts().save(com.sunpride.field.census.CustomerCapture.Draft(
                com.sunpride.field.census.CustomerCapture.Form(), null, null))
            val saved = com.sunpride.field.census.CustomerDraftSharing.changes(identity, null, book.json(), 1000).single()
            store.enqueue(saved, 1000)
            var downloads = 0
            transport.handler = { path, body ->
                if (path.endsWith("push")) 200 to pushResult(body.getJSONArray("operations"))
                else 409 to fixture("error-rebootstrap-required.json")
            }
            val failure = runCatching { engine(store, transport) {
                downloads++
                if (duringBootstrap) throw BootstrapFailure(BootstrapFailure.Kind.RESTART)
                store.swap("g", "fresh-$downloads", 999, 999, true)
            }.sync() }.exceptionOrNull()
            assertEquals(BootstrapFailure.Kind.RESTART, (failure as BootstrapFailure).kind)
            assertEquals(2, downloads)
            assertTrue(store.held)
            assertNull(store.cursor())
            assertEquals(0, store.successes)
            assertEquals(saved, store.history().single().first)
            assertTrue(store.history().single().second.state in setOf("pending", "done"))
            transport.handler = { path, body ->
                if (path.endsWith("push")) 200 to pushResult(body.getJSONArray("operations")) else 200 to pull("recovered")
            }
            FieldSyncSession(identity.account, identity.deviceId, { store }, {
                runBlocking { store.swap("g", "verified", 999, 999, true) }; identity.fingerprint
            }, SignedVisitGateway(transport, Signer(), identity.deviceId, { 0L })).sync(identity)
            assertEquals(saved, store.history().single().first)
            assertEquals("done", store.history().single().second.state)
            assertEquals(saved.requestId, store.acks.keys.single())
            assertEquals(1, transport.sent.count { it.first.endsWith("push") })
            assertEquals(1, store.successes)
        }
    }

    @Test fun secondRefreshScopeChangeOrCancellationNeverSendsHeldWork() = runBlocking {
        for (cancelled in listOf(false, true)) {
            val store = Store(); val transport = Transport()
            val book = com.sunpride.field.census.CustomerDrafts().save(com.sunpride.field.census.CustomerCapture.Draft(
                com.sunpride.field.census.CustomerCapture.Form(), null, null))
            val saved = com.sunpride.field.census.CustomerDraftSharing.changes(identity, null, book.json(), 1000).single()
            store.enqueue(saved, 1000)
            transport.handler = { _, _ -> 409 to fixture("error-rebootstrap-required.json") }
            var downloads = 0
            val changed = identity.copy(fingerprint = "changed-scope")
            val cancellation = kotlinx.coroutines.CancellationException("fixture cancellation")
            val result = runCatching { FieldSyncSession(identity.account, identity.deviceId, { store }, {
                downloads++
                assertTrue(store.held)
                if (downloads == 1) {
                    runBlocking { store.swap("g", "fresh", 999, 999, true) }
                    identity.fingerprint
                } else {
                    if (cancelled) throw cancellation
                    changed.fingerprint // Only a different partition was verified; the old one stays held.
                }
            }, SignedVisitGateway(transport, Signer(), identity.deviceId, { 0L })).sync(identity) }
            if (cancelled) {
                assertTrue(result.exceptionOrNull() is kotlinx.coroutines.CancellationException)
                assertEquals(cancellation.message, result.exceptionOrNull()?.message)
            } else assertEquals(changed, result.getOrThrow())
            assertEquals(2, downloads)
            assertTrue(store.held)
            assertNull(store.cursor())
            assertEquals(0, store.successes)
            assertEquals(saved, store.history().single().first)
            assertEquals("pending", store.history().single().second.state)
            assertTrue(store.acks.isEmpty())
            assertEquals(1, transport.sent.count { it.first.endsWith("push") })
            // Cancellation must not leave the shared single-flight mutex locked.
            assertTrue(engine(store, transport).sync())
            assertEquals(2, transport.sent.size)
        }
    }

    @Test fun terminalFailureDuringRefreshStillHoldsOrPurgesThePartition() = runBlocking {
        for ((reason, kind) in listOf("device_revoked" to BootstrapFailure.Kind.REMOVED,
            "unauthorized" to BootstrapFailure.Kind.UNAUTHORIZED, "version_unsupported" to BootstrapFailure.Kind.UPDATE_REQUIRED)) {
            val store = Store(); val transport = Transport(); val saved = enqueue(store, "visit.checkIn")
            store.outlets = listOf(SnapshotItem("outlet-1", "{}"))
            var pulls = 0
            transport.handler = { _, _ ->
                if (++pulls == 1) 409 to fixture("error-rebootstrap-required.json")
                else (if (kind == BootstrapFailure.Kind.UNAUTHORIZED) 401 else 403) to
                    JSONObject().put("version", 2).put("serverTime", 123)
                        .put("error", JSONObject().put("code", reason).put("retryable", false)).toString()
            }
            val failure = runCatching { engine(store, transport) {
                store.swap("g", "fresh", 999, 999, true)
            }.sync() }.exceptionOrNull()
            assertEquals(kind, (failure as BootstrapFailure).kind)
            assertTrue(store.held)
            assertNull(store.cursor())
            assertEquals(kind == BootstrapFailure.Kind.REMOVED, store.purged)
            assertEquals(saved, store.history().single().first)
            assertEquals(0, store.successes)
        }
    }

    /** SP-0322: the pre-sync download can exhaust its refresh budget too. It must not leave
     * an older cursor/lease reusable while the delayed worker waits, including with no saved rows. */
    @Test fun initialRefreshExhaustionHoldsTheOldCursorUntilVerifiedRetry() = runBlocking {
        for (queued in listOf(false, true)) {
            val store = Store(); val transport = Transport()
            val book = com.sunpride.field.census.CustomerDrafts().save(com.sunpride.field.census.CustomerCapture.Draft(
                com.sunpride.field.census.CustomerCapture.Form(), null, null))
            val saved = com.sunpride.field.census.CustomerDraftSharing.changes(identity, null, book.json(), 1000).single()
            if (queued) store.enqueue(saved, 1000)
            store.workforceCurrent = false
            val failure = runCatching { FieldSyncSession(identity.account, identity.deviceId, { store }, {
                throw BootstrapFailure(BootstrapFailure.Kind.RESTART)
            }, SignedVisitGateway(transport, Signer(), identity.deviceId, { 0L })).sync(identity) }.exceptionOrNull()
            assertTrue(SyncRefresh.pending(failure as Exception))
            assertTrue(store.held)
            assertNull(store.cursor())
            assertFalse(store.isLeaseValid(1))
            assertEquals(0, store.successes)
            assertTrue(transport.sent.isEmpty())
            assertTrue(SyncRefresh.shouldRun(com.sunpride.field.ui.syncstatus.SyncStatus(health = store.health)))
            transport.handler = { path, body ->
                if (path.endsWith("push")) 200 to pushResult(body.getJSONArray("operations")) else 200 to pull("recovered")
            }
            FieldSyncSession(identity.account, identity.deviceId, { store }, {
                runBlocking { store.swap("g", "verified", 999, 999, true) }
                store.workforceCurrent = true; identity.fingerprint
            }, SignedVisitGateway(transport, Signer(), identity.deviceId, { 0L })).sync(identity)
            assertFalse(store.held)
            assertEquals(1, store.successes)
            if (queued) {
                assertEquals(saved, store.history().single().first)
                assertEquals("done", store.history().single().second.state)
                assertEquals(saved.requestId, store.acks.keys.single())
            }
        }
    }

    /** SP-0390: failed downloads still have work to do even with no upload rows. */
    @Test fun lostPullReplyRemainsPendingThenCompletesWithoutAnotherSave() = runBlocking {
        val store = Store(); val transport = Transport()
        val waits = mutableListOf<SyncRetry.Waiting>()
        val session = FieldSyncSession(identity.account, identity.deviceId, { store }, { error("unnecessary download") },
            SignedVisitGateway(transport, Signer(), identity.deviceId, { 0L }), onWaiting = { waits += it })
        transport.handler = { _, _ -> throw BootstrapFailure(BootstrapFailure.Kind.OFFLINE) }
        session.sync(identity)
        assertEquals(listOf(SyncRetry.Waiting.SIGNAL), waits)
        assertEquals("retry_pending", store.health)
        assertEquals(0, store.successes)
        assertEquals("old", store.cursor())
        assertTrue(com.sunpride.field.sync.work.SyncWork.shouldRun(com.sunpride.field.ui.syncstatus.SyncStatus(health = store.health)))
        waits.clear()
        transport.handler = { path, _ -> assertTrue(path.endsWith("pull")); 200 to pull("recovered") }
        session.sync(identity)
        assertTrue(waits.isEmpty())
        assertEquals("synced", store.health)
        assertEquals("recovered", store.cursor())
        assertEquals(1, store.successes)
        assertTrue(store.rows.isEmpty())
    }

    @Test fun lostUploadReplyRetriesTheExactSaveAndDoesNotDuplicateAcceptedWork() = runBlocking {
        val store = Store(); val transport = Transport(); val saved = enqueue(store, "visit.checkIn")
        val waits = mutableListOf<SyncRetry.Waiting>()
        val applied = mutableSetOf<String>(); var dropReply = true
        transport.handler = { path, body ->
            if (path.endsWith("pull")) 200 to pull() else {
                val ops = body.getJSONArray("operations")
                applied += ops.getJSONObject(0).getString("clientRequestId")
                if (dropReply) { dropReply = false; throw BootstrapFailure(BootstrapFailure.Kind.OFFLINE) }
                200 to pushResult(ops)
            }
        }
        val session = FieldSyncSession(identity.account, identity.deviceId, { store }, { error("unnecessary download") },
            SignedVisitGateway(transport, Signer(), identity.deviceId, { 0L }), onWaiting = { waits += it })
        session.sync(identity)
        assertEquals(listOf(SyncRetry.Waiting.SIGNAL), waits)
        assertNull(store.ack(saved.requestId))
        assertEquals("pending", store.history().single().second.state)
        assertEquals(saved, store.history().single().first)
        waits.clear()
        session.sync(identity)
        assertTrue(waits.isEmpty())
        val pushes = transport.sent.filter { it.first.endsWith("push") }
        assertEquals(2, pushes.size)
        assertArrayEquals(pushes[0].second, pushes[1].second)
        assertEquals(setOf(saved.requestId), applied)
        assertEquals("done", store.history().single().second.state)
        assertEquals(saved, store.history().single().first)
        assertEquals("synced", store.health)
    }

    @Test fun anOverlappingSendIsPendingNotAnotherFailedAttempt() = runBlocking {
        val store = Store(); val transport = Transport()
        val entered = java.util.concurrent.CountDownLatch(1)
        val release = java.util.concurrent.CountDownLatch(1)
        transport.handler = { _, _ ->
            entered.countDown()
            check(release.await(5, java.util.concurrent.TimeUnit.SECONDS))
            200 to pull()
        }
        val first = async(kotlinx.coroutines.Dispatchers.Default) { engine(store, transport).sync() }
        try {
            assertTrue(entered.await(5, java.util.concurrent.TimeUnit.SECONDS))
            val waits = mutableListOf<SyncRetry.Waiting>()
            FieldSyncSession(identity.account, identity.deviceId, { store }, { error("unnecessary download") },
                SignedVisitGateway(transport, Signer(), identity.deviceId, { 0L }), onWaiting = { waits += it }).sync(identity)
            assertEquals(listOf(SyncRetry.Waiting.IN_PROGRESS), waits)
        } finally { release.countDown() }
        assertTrue(first.await())
        assertEquals("synced", store.health)
    }

    @Test fun unknownPullConflictDoesNotEnterTheQuietRefreshPath() = runBlocking {
        val store = Store(); val transport = Transport()
        var downloads = 0
        val waits = mutableListOf<SyncRetry.Waiting>()
        transport.handler = { _, _ -> 409 to """{"version":2,"serverTime":123,"error":{"code":"future_conflict","retryable":false}}""" }
        FieldSyncSession(identity.account, identity.deviceId, { store }, { downloads++; identity.fingerprint },
            SignedVisitGateway(transport, Signer(), identity.deviceId, { 0L }), onWaiting = { waits += it }).sync(identity)
        assertTrue(waits.isEmpty())
        assertEquals(0, downloads)
        assertEquals("retry_pending", store.health)
        assertEquals(0, store.successes)
    }

    @Test fun expiredWorkforceDownloadAlsoSendsInTheSameAttempt() = runBlocking {
        val store = Store(); val transport = Transport(); enqueue(store, "visit.checkIn")
        store.workforceCurrent = false
        var downloads = 0
        transport.handler = { path, body -> if (path.endsWith("push")) 200 to pushResult(body.getJSONArray("operations")) else 200 to pull() }
        FieldSyncSession(identity.account, identity.deviceId, { store }, {
            downloads++; store.workforceCurrent = true; identity.fingerprint
        }, SignedVisitGateway(transport, Signer(), identity.deviceId, { 0L })).sync(identity)
        assertEquals(1, downloads)
        assertEquals("done", store.history().single().second.state)
    }

    @Test fun reusableDownloadDoesNotDownloadAgainAndStillSends() = runBlocking {
        val store = Store(); val transport = Transport(); enqueue(store, "visit.checkIn")
        transport.handler = { path, body -> if (path.endsWith("push")) 200 to pushResult(body.getJSONArray("operations")) else 200 to pull() }
        FieldSyncSession(identity.account, identity.deviceId, { store }, { error("unnecessary download") },
            SignedVisitGateway(transport, Signer(), identity.deviceId, { 0L })).sync(identity)
        assertEquals("done", store.history().single().second.state)
    }

    @Test fun failedFreshDownloadKeepsEverySavedByteAndMakesNoSend() = runBlocking {
        val store = Store(); val transport = Transport(); val saved = enqueue(store, "visit.checkIn")
        store.holdForReview()
        val failure = BootstrapFailure(BootstrapFailure.Kind.OFFLINE)
        try {
            FieldSyncSession(identity.account, identity.deviceId, { store }, { throw failure },
                SignedVisitGateway(transport, Signer(), identity.deviceId, { 0L })).sync(identity)
            fail("download must fail")
        } catch (e: BootstrapFailure) { assertSame(failure, e) }
        assertTrue(store.held)
        assertEquals("pending", store.history().single().second.state)
        assertEquals(saved, store.history().single().first)
        assertTrue(transport.sent.isEmpty())
    }

    @Test fun changedScopeSendsOnlyItsOwnWorkAndNeverAdoptsEarlierWork() = runBlocking {
        val old = Store(); val next = Store(); val transport = Transport()
        val saved = enqueue(old, "visit.checkIn"); old.holdForReview()
        val changed = identity.copy(fingerprint = "new-scope")
        transport.handler = { path, _ ->
            assertTrue("earlier work must never be pushed", path.endsWith("pull"))
            200 to pull()
        }
        val result = FieldSyncSession(identity.account, identity.deviceId,
            { if (it == identity) old else { assertEquals(changed, it); next } }, { changed.fingerprint },
            SignedVisitGateway(transport, Signer(), identity.deviceId, { 0L })).sync(identity)
        assertEquals(changed, result)
        assertTrue(old.held)
        assertEquals(saved, old.history().single().first)
        assertEquals("pending", old.history().single().second.state)
        assertTrue(old.acks.isEmpty())
    }

    @Test fun alreadyQueuedWorkPushesAfterDayCloseThenRenewsAccessWithoutDropping() = runBlocking {
        val store = Store(); val transport = Transport(); val queued = enqueue(store, "visit.checkIn")
        store.expired = true
        var bootstraps = 0
        transport.handler = { path, body -> if (path.endsWith("push")) 200 to pushResult(body.getJSONArray("operations")) else 200 to pull() }
        engine(store, transport) {
            assertEquals("done", store.history().single().second.state) // Delivery precedes access renewal.
            bootstraps++; store.expired = false; store.swap("g", "fresh", 999, 999, true)
        }.sync()
        assertEquals(1, bootstraps)
        assertEquals("done", store.history().single().second.state)
        assertEquals(queued.serializedOperation, store.history().single().first.serializedOperation)
        assertEquals(1, transport.sent.count { it.first.endsWith("push") })
    }
    @Test fun offlineEnqueueReplaySameKeyAndExactBytesAfterUncertainAcceptance() = runBlocking {
        val store = Store(); val t = Transport(); val check = enqueue(store, "visit.checkIn")
        var attempts = 0
        t.handler = { path, body -> if (path.endsWith("pull")) 200 to pull() else {
            attempts++; if (attempts == 1) 503 to "" else 200 to pushResult(body.getJSONArray("operations"))
        } }
        val sync = engine(store, t)
        sync.sync(); assertEquals("pending", store.rows.single().second.state)
        sync.sync(); assertEquals("done", store.rows.single().second.state)
        val pushed = t.sent.filter { it.first.endsWith("push") }
        assertArrayEquals(pushed[0].second, pushed[1].second)
        assertEquals(check.requestId, JSONObject(String(pushed[1].second)).getJSONArray("operations").getJSONObject(0).getString("clientRequestId"))
        assertEquals(t.sent.size, t.nonce)
    }
    @Test fun dependencyReceivesServerVisitIdAndRejectionFreezesDependents() = runBlocking {
        val store = Store(); val t = Transport(); val check = enqueue(store, "visit.checkIn")
        enqueue(store, "visit.activity", check.clientVisitId, check.requestId, check.requestId)
        enqueue(store, "visit.checkOut", check.clientVisitId, check.requestId, store.rows.last().first.requestId)
        t.handler = { path, body -> if (path.endsWith("pull")) 200 to pull() else
            200 to pushResult(body.getJSONArray("operations")) }
        engine(store, t).sync()
        assertTrue(store.rows.all { it.second.state == "done" })
        val pushed = t.sent.filter { it.first.endsWith("push") }
        assertEquals(3, pushed.size)
        val dependent = JSONObject(String(pushed[1].second)).getJSONArray("operations").getJSONObject(0)
        assertEquals("server-visit", dependent.getJSONObject("payload").getString("visitId"))
        assertEquals(check.requestId, dependent.getJSONArray("dependsOn").getString(0))
        val store2 = Store(); val t2 = Transport(); val first = enqueue(store2, "visit.checkIn")
        enqueue(store2, "visit.activity", first.clientVisitId, first.requestId, first.requestId)
        t2.handler = { path, body -> if (path.endsWith("pull")) 200 to pull() else
            200 to pushResult(body.getJSONArray("operations"), "rejected", "invalid_plan") }
        engine(store2, t2).sync()
        assertEquals(listOf("invalid_plan", "dependency_missing"), store2.rows.map { it.second.rejectionCode })
        assertEquals(1, t2.sent.count { it.first.endsWith("push") })
    }
    /** SP-0189: `kept: true` = the office has a copy. The row ends `office`: never waiting, never listed, and its
     * dependents are still stopped exactly as for any refused Start. Without `kept` (older server) it stays `review`. */
    @Test fun keptRefusalEndsOfficeAndStillStopsDependents() = runBlocking {
        for (kept in listOf(true, false)) {
            val store = Store(); val t = Transport(); val first = enqueue(store, "visit.checkIn")
            enqueue(store, "visit.activity", first.clientVisitId, first.requestId, first.requestId)
            t.handler = { path, body -> if (path.endsWith("pull")) 200 to pull() else
                200 to JSONObject(pushResult(body.getJSONArray("operations"), "rejected", "invalid_request")).also { r ->
                    if (kept) r.getJSONArray("results").getJSONObject(0).put("kept", true) }.toString() }
            engine(store, t).sync()
            assertEquals(listOf(if (kept) "office" else "review", "review"), store.rows.map { it.second.state })
            assertEquals(listOf("invalid_request", "dependency_missing"), store.rows.map { it.second.rejectionCode })
            assertEquals(first.requestId, store.rows.first().first.requestId)
            assertEquals(1, t.sent.count { it.first.endsWith("push") })
            val status = com.sunpride.field.ui.syncstatus.SyncStatus.fromRoom(
                com.sunpride.field.storage.PartitionRow(identity.account, identity.deviceId, identity.fingerprint, lastSuccessfulSync = 1),
                store.rows.map { it.second })
            assertEquals("All sent", status.label(2))
        }
    }
    @Test fun fieldDayReasonIsMoreSpecificThanFrozenCode() = runBlocking {
        for (reason in listOf("call_open", "mcp_order", "wrong_date")) {
            val store = Store(); val t = Transport(); enqueue(store, "visit.checkIn")
            t.handler = { path, body -> if (path.endsWith("pull")) 200 to pull() else
                200 to JSONObject(pushResult(body.getJSONArray("operations"), "rejected", "invalid_request")).also { r ->
                    r.getJSONArray("results").getJSONObject(0).put("reason", reason) }.toString() }
            engine(store, t).sync()
            assertEquals(reason, store.rows.single().second.rejectionCode)
        }
        // An unknown reason falls back to the frozen v1 code.
        val store = Store(); val t = Transport(); enqueue(store, "visit.checkIn")
        t.handler = { path, body -> if (path.endsWith("pull")) 200 to pull() else
            200 to JSONObject(pushResult(body.getJSONArray("operations"), "rejected", "invalid_request")).also { r ->
                r.getJSONArray("results").getJSONObject(0).put("reason", "future_rule") }.toString() }
        engine(store, t).sync()
        assertEquals("invalid_request", store.rows.single().second.rejectionCode)
    }
    @Test fun unknownConflictUnsupportedNeverAccepted() = runBlocking {
        for ((status, code) in listOf("conflict" to "conflict", "rejected" to "unsupported_operation", "future" to "future")) {
            val store = Store(); val t = Transport(); enqueue(store, "visit.checkIn")
            t.handler = { path, body -> if (path.endsWith("pull")) 200 to pull() else
                200 to pushResult(body.getJSONArray("operations"), status, code) }
            engine(store, t).sync()
            assertEquals("review", store.rows.single().second.state)
            assertTrue(store.acks.isEmpty())
        }
    }
    @Test fun filteredEmptyPageAdvancesCursorAndTombstonePersists() = runBlocking {
        val store = Store(); val t = Transport()
        val tombstone = JSONArray().put(JSONObject().put("seq", 2).put("entity", "visit").put("id", "server-visit")
            .put("revision", 2).put("op", "tombstone"))
        t.replies.addAll(listOf(200 to pull("mid", true), 200 to pull("final", false, tombstone),
            200 to pull("end")))
        engine(store, t).sync()
        assertEquals("end", store.token)
        assertEquals("mid", JSONObject(String(t.sent[1].second)).getString("cursor"))
        assertTrue(store.delta("visit", "server-visit")!!.tombstone)
    }
    @Test fun rebootstrapPreservesPendingAndRevocationHolds() = runBlocking {
        val store = Store(); val t = Transport(); enqueue(store, "visit.checkIn")
        val day = java.time.LocalDate.now(java.time.ZoneId.of("Asia/Manila")).toString()
        // Factory dates are derived from deviceTime now; this recovery case is today's work.
        val row = store.rows.single()
        store.rows[0] = row.first.copy(serializedOperation = JSONObject(row.first.serializedOperation).apply {
            getJSONObject("payload").put("deviceTime", System.currentTimeMillis()).put("serviceDate", day)
        }.toString()) to row.second
        store.visits = listOf(SnapshotItem("planned-1", JSONObject().put("outletId", "outlet-1")
            .put("serviceDate", day).toString(), day))
        store.outlets = listOf(SnapshotItem("outlet-1", "{}"))
        t.replies.add(409 to fixture("error-invalid-cursor.json"))
        t.replies.add(200 to pushResult(JSONArray().put(JSONObject(store.rows.single().first.serializedOperation))))
        t.replies.add(200 to pull("after"))
        var bootstraps = 0
        engine(store, t) { bootstraps++; store.swap("g", "fresh", 999, 999, true) }.sync()
        assertEquals(1, bootstraps)
        assertEquals("done", store.rows.single().second.state)
        val other = Store(); val denied = Transport(); enqueue(other, "visit.checkIn")
        denied.replies.add(401 to "")
        denied.replies.add(401 to "")
        engine(other, denied).sync()
        assertTrue(other.held); assertEquals("pending", other.rows.single().second.state)
    }
    /** QSR-010: a confirmed revocation drops the cached plan; an unexplained 401 only holds. */
    @Test fun revokedDevicePurgesCacheButUnauthorizedOnlyHolds() = runBlocking {
        val revoked = Store(); val t = Transport(); enqueue(revoked, "visit.checkIn")
        revoked.outlets = listOf(SnapshotItem("outlet-1", "{}"))
        t.replies.add(403 to fixture("error-device-revoked.json"))
        engine(revoked, t).sync()
        assertTrue(revoked.held); assertTrue(revoked.purged); assertTrue(revoked.outlets.isEmpty())
        assertEquals("pending", revoked.rows.single().second.state) // unsent work kept for review
        val denied = Store(); val d = Transport(); enqueue(denied, "visit.checkIn")
        denied.outlets = listOf(SnapshotItem("outlet-1", "{}"))
        d.replies.add(401 to ""); d.replies.add(401 to "")
        engine(denied, d).sync()
        assertTrue(denied.held); assertFalse(denied.purged); assertEquals(1, denied.outlets.size)
    }
    @Test fun rebootstrapKeepsValidPastDayEvenWhenNewBootstrapOmitsItsPlan() = runBlocking {
        val store = Store(); val transport = Transport()
        val at = java.time.Instant.parse("2026-10-02T02:00:00Z").toEpochMilli()
        val now = java.time.Instant.parse("2026-10-04T02:00:00Z").toEpochMilli()
        val intent = VisitIntentFactory.create(identity, "visit.checkIn", null, null, null,
            "past-plan", "outlet-1", emptyList(), null, null, null, null, null, at)
        store.enqueue(intent, at)
        store.outlets = listOf(SnapshotItem("outlet-1", "{}"))
        transport.replies.add(409 to fixture("error-invalid-cursor.json"))
        transport.replies.add(200 to pushResult(JSONArray().put(JSONObject(intent.serializedOperation))))
        transport.replies.add(200 to pull("after"))
        VisitSync(SignedVisitGateway(transport, Signer(), identity.deviceId, { 0L }), store, identity,
            bootstrap = { store.swap("g", "fresh", 999, 999, true) }, now = { now }, pause = {}, jitter = { 0 }).sync()
        assertEquals("done", store.history().single().second.state)
        assertEquals(intent.serializedOperation, store.history().single().first.serializedOperation)
    }
    @Test fun rebootstrapChangedPlanFreezesLocalWork() = runBlocking {
        val store = Store(); val t = Transport(); val check = enqueue(store, "visit.checkIn")
        enqueue(store, "visit.activity", check.clientVisitId, check.requestId, check.requestId)
        t.replies.add(409 to fixture("error-rebootstrap-required.json"))
        t.replies.add(200 to pull("after"))
        engine(store, t) { store.swap("g", "fresh", 999, 999, true) }.sync()
        assertEquals("review", store.rows.first().second.state)
        assertEquals("review", store.rows.last().second.state)
        assertEquals(0, t.sent.count { it.first.endsWith("push") })
    }
    @Test fun batchCapAndSingleFlight() = runBlocking {
        val store = Store(); val t = Transport()
        repeat(21) { enqueue(store, "visit.checkIn") }
        t.handler = { path, body -> if (path.endsWith("pull")) 200 to pull() else
            200 to pushResult(body.getJSONArray("operations")) }
        val sync = engine(store, t)
        val one = async { sync.sync() }; val two = async { sync.sync() }; one.await(); two.await()
        assertEquals(21, store.rows.count { it.second.state == "done" })
        assertTrue(t.sent.filter { it.first.endsWith("push") }.all {
            JSONObject(String(it.second)).getJSONArray("operations").length() <= 20
        })
    }
    @Test fun overlappingSyncCallsShareOneFlight() = runBlocking {
        val store = Store(); val t = Transport(); val entered = java.util.concurrent.CountDownLatch(1)
        val release = java.util.concurrent.CountDownLatch(1)
        t.handler = { path, _ ->
            if (path.endsWith("pull")) { entered.countDown(); release.await(5, java.util.concurrent.TimeUnit.SECONDS); 200 to pull() }
            else error("no push")
        }
        val sync = engine(store, t)
        val first = async(kotlinx.coroutines.Dispatchers.Default) { sync.sync() }
        assertTrue(entered.await(5, java.util.concurrent.TimeUnit.SECONDS))
        val second = async(kotlinx.coroutines.Dispatchers.Default) { engine(store, t).sync() }
        assertFalse(second.await()) // separate worker-style instance shares the scope's Mutex
        release.countDown(); first.await()
        assertEquals(2, t.sent.size) // initial + final pull, not two entire sync flights
    }
    @Test fun codecFixturesAndMockWebServerBytePreservation() {
        val request = JSONObject(fixture("push-request.json"))
        assertEquals(2, request.getJSONArray("operations").length())
        val fixtureResults = JSONObject(fixture("push-response.json")).getJSONArray("results")
        assertEquals("accepted", VisitCodec.pushResults(fixture("push-response.json"), listOf(
            IntentRow("a","d","s",fixtureResults.getJSONObject(0).getString("clientRequestId"),"v","visit.checkIn","{}",0),
            IntentRow("a","d","s",fixtureResults.getJSONObject(1).getString("clientRequestId"),"v","collection.record","{}",0)
        ))[0].getString("status"))
        assertEquals("opaque-next", VisitCodec.pullPage(fixture("pull-response.json")).cursor)
        MockWebServer().use { server ->
            server.start(); server.enqueue(MockResponse().setBody(fixture("pull-response.json")))
            val bytes = VisitCodec.pull("device-1", "opaque-start")
            val result = okhttp3.OkHttpClient().newCall(okhttp3.Request.Builder().url(server.url("/mobile/v1/pull"))
                .post(bytes.toRequestBody("application/json".toMediaType())).build()).execute().use { it.body!!.string() }
            assertEquals("opaque-next", VisitCodec.pullPage(result).cursor)
            assertArrayEquals(bytes, server.takeRequest().body.readByteArray())
        }
    }
}
