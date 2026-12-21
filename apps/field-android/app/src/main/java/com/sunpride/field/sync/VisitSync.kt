package com.sunpride.field.sync

import com.sunpride.field.AppEnvironment
import com.sunpride.field.auth.AuthClient
import com.sunpride.field.auth.ServerFunctions
import com.sunpride.field.auth.ServerDeviceApi
import com.sunpride.field.auth.JSON_MEDIA
import com.sunpride.field.auth.defaultHttpClient
import com.sunpride.field.device.DeviceSigner
import com.sunpride.field.device.RequestSigner
import com.sunpride.field.storage.DeltaRow
import com.sunpride.field.storage.FieldStore
import com.sunpride.field.storage.IntentRow
import com.sunpride.field.storage.StoreScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import kotlin.math.min
import kotlin.random.Random

interface VisitTransport {
    fun prepare(path: String, body: ByteArray): WireRequest = WireRequest(path, body)
    fun challenge(deviceId: String): Pair<String, Long>
    fun token(refresh: Boolean): String
    fun post(path: String, bytes: ByteArray, headers: Map<String, String>, bearer: String): Pair<Int, String>
}

class LiveVisitTransport(environment: AppEnvironment, private val auth: AuthClient,
    private val functions: ServerFunctions, private val http: OkHttpClient = defaultHttpClient()) : VisitTransport {
    override fun prepare(path: String, body: ByteArray) = V2Wire.visit(path, body, functions.api.syncMe())
    private val devices = ServerDeviceApi(functions)
    private val site = environment.apiOrigin.trimEnd('/')
    override fun challenge(deviceId: String) = syncBoundary { devices.challenge(deviceId) }
    override fun token(refresh: Boolean) = syncBoundary { auth.accessToken(forceRefresh = refresh) }
    override fun post(path: String, bytes: ByteArray, headers: Map<String, String>, bearer: String): Pair<Int, String> {
        val request = Request.Builder().url(site + path).header("Authorization", "Bearer $bearer").apply {
            headers.forEach { (key, value) -> header(key, value) }
        }.post(bytes.toRequestBody(JSON_MEDIA)).build()
        return try { http.newCall(request).execute().use { it.code to it.body?.string().orEmpty() } }
        catch (_: IOException) { throw BootstrapFailure(BootstrapFailure.Kind.OFFLINE) }
    }
}

/** Only a transport-owned 401 gets one new access token, nonce and signature; uncertain outcomes retain original bytes. */
class SignedVisitGateway(private val transport: VisitTransport, private val signer: DeviceSigner,
    private val deviceId: String, private val monotonic: () -> Long = { System.nanoTime() / 1_000_000 }) {
    fun post(path: String, bytes: ByteArray): Pair<Int, String> {
        val wire = transport.prepare(path, bytes)
        for (attempt in 0..1) {
            val bearer = transport.token(attempt != 0)
            val start = monotonic()
            val (nonce, expiry) = transport.challenge(deviceId)
            val stamp = expiry - 60_000 + (monotonic() - start)
            val headers = RequestSigner.headers(signer, deviceId, wire.path, wire.bytes, nonce, stamp)
            val result = transport.post(wire.path, wire.bytes, headers, bearer)
            if (result.first != 401) return result.first to if (result.first in 200..299) wire.decode(result.second) else result.second
        }
        return 401 to ""
    }
}

object VisitCodec {
    fun push(deviceId: String, operations: List<String>): ByteArray {
        require(operations.size in 1..20)
        val a = JSONArray(); operations.forEach { a.put(JSONObject(it)) }
        return JSONObject().put("type", "push.request").put("contractVersion", 1)
            .put("deviceId", deviceId).put("operations", a).toString().toByteArray(Charsets.UTF_8)
    }
    fun pull(deviceId: String, cursor: String): ByteArray = JSONObject().put("type", "pull.request")
        .put("contractVersion", 1).put("deviceId", deviceId).put("cursor", cursor)
        .put("limit", 50).toString().toByteArray(Charsets.UTF_8)
    val reasons = setOf("call_open", "mcp_order", "wrong_date")
    fun pushResults(text: String, sent: List<IntentRow>): List<JSONObject> {
        val o = JSONObject(text)
        check(o.getString("type") == "push.response" && o.getInt("contractVersion") == 1 && o.has("serverTime"))
        val a = o.getJSONArray("results")
        check(a.length() == sent.size)
        return sent.indices.map { i -> a.getJSONObject(i).also {
            check(it.getString("clientRequestId") == sent[i].requestId && it.getString("kind") == sent[i].kind)
        } }
    }
    data class Page(val changes: List<JSONObject>, val cursor: String, val more: Boolean)
    fun pullPage(text: String): Page {
        val o = JSONObject(text)
        check(o.getString("type") == "pull.response" && o.getInt("contractVersion") == 1 && o.has("serverTime"))
        val cursor = o.getString("nextCursor"); check(cursor.isNotBlank())
        val a = o.getJSONArray("changes")
        return Page((0 until a.length()).map { a.getJSONObject(it) }, cursor, o.getBoolean("hasMore"))
    }
    fun error(text: String): String? = runCatching { BootstrapCodec.error(text).code }.getOrNull()
}

/** Foreground single-flight for one authenticated partition. Never holds a mutex across UI state writes. */
class VisitSync(private val gateway: SignedVisitGateway, private val store: FieldStore,
    private val scope: StoreScope, private val bootstrap: suspend () -> Unit,
    private val now: () -> Long = System::currentTimeMillis,
    private val pause: suspend (Long) -> Unit = { kotlinx.coroutines.delay(it) },
    private val jitter: () -> Long = { Random.nextLong(250) }) {
    companion object {
        private const val MAX_REFRESH_ATTEMPTS = 2
        private val flights = java.util.concurrent.ConcurrentHashMap<StoreScope, Mutex>()
        private val attempts = java.util.concurrent.ConcurrentHashMap<StoreScope, java.util.concurrent.atomic.AtomicInteger>()
    }
    /** Per-attempt cause only; never persist or display a transport message. */
    internal var lastFailure: Exception? = null
        private set
    private val flight = flights.computeIfAbsent(scope) { Mutex() }
    private val retry = attempts.computeIfAbsent(scope) { java.util.concurrent.atomic.AtomicInteger() }
    suspend fun sync(): Boolean = withContext(Dispatchers.IO) {
        if (!flight.tryLock()) return@withContext false
        lastFailure = null
        try {
            store.resetSending() // Recover an interrupted send; replay retains the immutable request ID.
            if (store.syncHealth() == "held_for_review") return@withContext true
            try {
                pull()
                // The day-close limits new offline work, not delivery of already-durable intents.
                // Late work is accepted and held for supervisor review by the server.
                push()
                pull()
                if (!store.isLeaseValid(now())) {
                    // Renew next day's offline authority only after attempting delivery. Expiry
                    // must not strand late intents, nor leave new work blocked forever.
                    store.holdForReview()
                    bootstrap()
                    if (store.syncHealth() == "held_for_review") return@withContext true
                    freezeInvalidAfterBootstrap()
                    push()
                }
                retry.set(0)
                store.markSyncSuccess(now())
                lastFailure = null
            } catch (e: BootstrapFailure) {
                lastFailure = e
                when (e.kind) {
                    // A confirmed removal also drops the cached plan/prices (QSR-010); an unexplained
                    // 401 or an update gate only holds, so a recoverable state keeps offline reads.
                    BootstrapFailure.Kind.REMOVED -> store.purgeCacheForReview()
                    BootstrapFailure.Kind.UNAUTHORIZED,
                    BootstrapFailure.Kind.UPDATE_REQUIRED -> store.holdForReview()
                    BootstrapFailure.Kind.RESTART -> recoverRestart()
                    else -> backoff()
                }
            } catch (e: kotlinx.coroutines.CancellationException) { throw e }
            catch (e: Exception) { lastFailure = e; backoff() }
            true
        } finally {
            kotlinx.coroutines.withContext(kotlinx.coroutines.NonCancellable) { store.resetSending() }
            flight.unlock()
        }
    }
    /** SP-0309: the refresh itself or the pull after sending can need another verified download.
     * Bound retries, keep acknowledged work done, and never certify an unresolved/changed partition. */
    private suspend fun recoverRestart() {
        repeat(MAX_REFRESH_ATTEMPTS) { attempt ->
            store.holdForReview()
            // A push may have requested the refresh while its rows were marked sending.
            store.resetSending()
            try {
                // Bootstrap's verified same-partition swap alone releases this hold.
                bootstrap()
                if (store.syncHealth() == "held_for_review") return
                freezeInvalidAfterBootstrap()
                push()
                pull()
                retry.set(0)
                store.markSyncSuccess(now())
                lastFailure = null
                return
            } catch (e: BootstrapFailure) {
                lastFailure = e
                when (e.kind) {
                    BootstrapFailure.Kind.RESTART -> {
                        store.holdForReview()
                        if (attempt == MAX_REFRESH_ATTEMPTS - 1) throw e
                    }
                    BootstrapFailure.Kind.REMOVED -> { store.purgeCacheForReview(); throw e }
                    BootstrapFailure.Kind.UNAUTHORIZED,
                    BootstrapFailure.Kind.UPDATE_REQUIRED -> { store.holdForReview(); throw e }
                    else -> { backoff(); throw e }
                }
            } catch (e: kotlinx.coroutines.CancellationException) { throw e }
            catch (e: Exception) { backoff(); throw e }
        }
    }
    private suspend fun freezeInvalidAfterBootstrap() {
        val today = java.time.Instant.ofEpochMilli(now()).atZone(java.time.ZoneId.of("Asia/Manila")).toLocalDate()
        val outlets = store.outlets().map { it.id }.toSet()
        for ((intent, _) in store.pending()) {
            if (intent.kind != "visit.checkIn") continue
            val payload = JSONObject(intent.serializedOperation).getJSONObject("payload")
            val plan = payload.optString("plannedVisitId").takeIf { it.isNotBlank() && it != "null" }
            val day = payload.optString("serviceDate")
            val deviceDay = java.time.Instant.ofEpochMilli(payload.getLong("deviceTime"))
                .atZone(java.time.ZoneId.of("Asia/Manila")).toLocalDate()
            val age = java.time.temporal.ChronoUnit.DAYS.between(deviceDay, today)
            val planned = store.todaysVisits(day).associateBy { it.id }
            val valid = day == deviceDay.toString() && age in 0..7 && payload.optString("outletId") in outlets &&
                // A new day bootstrap may omit yesterday's plan. Keep late work for server validation.
                (plan == null || (deviceDay < today && planned[plan] == null) || planned[plan]?.let {
                    val row = JSONObject(it.json)
                    row.optString("outletId") == payload.optString("outletId") && row.optString("serviceDate") == day
                } == true)
            if (!valid) store.recordRejection(intent.requestId, "rebootstrap_visit_changed")
        }
    }
    private suspend fun backoff() {
        val step = retry.updateAndGet { min(it + 1, 6) }
        // A held partition (e.g. lease renewal that lost the network mid-bootstrap) stays held: only a
        // verified bootstrap releases it, and Room forbids overwriting the hold with retry_pending.
        if (store.syncHealth() != "held_for_review") store.setSyncHealth("retry_pending")
        pause(min(30_000L, 500L shl step) + jitter())
    }
    private fun failure(code: Int, body: String): BootstrapFailure {
        val reason = VisitCodec.error(body)
        return BootstrapFailure(when {
            code == 401 -> BootstrapFailure.Kind.UNAUTHORIZED
            SyncRefresh.requested(code, reason) -> BootstrapFailure.Kind.RESTART
            reason in setOf("device_revoked", "device_suspended", "scope_withdrawn") -> BootstrapFailure.Kind.REMOVED
            reason == "version_unsupported" -> BootstrapFailure.Kind.UPDATE_REQUIRED
            else -> BootstrapFailure.Kind.RETRYABLE
        })
    }
    private suspend fun pull() {
        val seen = mutableSetOf<String>()
        repeat(100) {
            val cursor = store.cursor() ?: return
            check(seen.add(cursor))
            val (code, text) = gateway.post("/mobile/v1/pull", VisitCodec.pull(scope.deviceId, cursor))
            if (code !in 200..299) throw failure(code, text)
            val page = VisitCodec.pullPage(text)
            val changes = page.changes.map { c ->
                val entity = c.getString("entity"); val op = c.getString("op")
                check(entity in setOf("visit", "activity", "product", "inventory") && op in setOf("upsert", "tombstone"))
                check(entity !in setOf("product", "inventory") || op == "upsert")
                val value = if (op == "upsert") c.getJSONObject("value").toString() else null
                DeltaRow(scope.account, scope.deviceId, scope.fingerprint, entity, c.getString("id"),
                    c.getLong("revision"), value, op == "tombstone")
            }
            // Including an empty filtered page: cursor + changes must commit together.
            store.applyDelta(changes, page.cursor)
            if (!page.more) return
        }
        throw BootstrapFailure(BootstrapFailure.Kind.RESTART)
    }
    private suspend fun push() {
        while (true) {
            // F-209/F-222: skip forms waiting for media without starving a later ready call.
            val pending = store.pending().filterNot{DomainOutbox.isDomain(it.first.kind)}
            if (pending.isEmpty()) return
            val ready = mutableListOf<IntentRow>(); val wire = mutableListOf<String>()
            var wireBytes = 2048 // reserve the envelope and v2 adapter overhead
            for ((intent, _) in pending) {
                if (com.sunpride.field.storage.ConfiguredFieldCalls.waitingForEvidence(store,intent)) {
                    if (ready.isEmpty()) return else break // keep original bytes queued until the required photo is attached
                }
                val media = com.sunpride.field.storage.RetailCaptureQueue.materialize(intent, store.visitPhotos(intent.clientVisitId))
                    ?: continue
                val op = com.sunpride.field.census.LocalCustomers.materialize(store, media) ?: continue
                if (intent.kind == com.sunpride.field.census.CensusRules.KIND) {
                    val deps = op.optJSONArray("dependsOn") ?: JSONArray()
                    if ((0 until deps.length()).any { store.ack(deps.getString(it)) == null }) {
                        if ((0 until deps.length()).any { id -> store.history().any { it.first.requestId == deps.getString(id) &&
                            com.sunpride.field.storage.OutboxState.refused(it.second.state) } })
                            store.recordRejection(intent.requestId,"dependency_missing")
                        continue
                    }
                }
                if (com.sunpride.field.storage.WorkforceForms.isForm(intent.kind)) {
                    val deps=op.getJSONArray("dependsOn")
                    var waiting=false
                    for(i in 0 until deps.length()) if(store.ack(deps.getString(i))==null) {
                        val parent=store.history().find { it.first.requestId==deps.getString(i) }
                        if(parent==null||com.sunpride.field.storage.OutboxState.refused(parent.second.state))store.recordRejection(intent.requestId,"dependency_missing")
                        waiting=true
                    }
                    if(waiting)continue
                    if(intent.kind!="workforce.clockOut") {
                        val photo=store.visitPhotos(intent.clientVisitId).singleOrNull { it.photoType in com.sunpride.field.storage.WorkforceForms.PHOTO_TYPES }
                        if(photo==null||photo.state=="review") { store.recordRejection(intent.requestId,"photo_needs_review");continue }
                        if(photo.state!="uploaded"||photo.evidenceId==null)continue
                        // Persisted blob ID + immutable local template produce the same semantic operation on every retry.
                        op.getJSONObject("payload").getJSONObject("photo").put("blobId",photo.evidenceId)
                    }
                } else if (intent.kind == com.sunpride.field.census.StoreLocationTag.KIND) {
                    val capture = op.getJSONObject("payload").optString("captureId")
                    if (capture.isNotBlank() && store.ack(capture) == null) {
                        val parent = store.history().find { it.first.requestId == capture }
                        if (parent == null || com.sunpride.field.storage.OutboxState.refused(parent.second.state)) store.recordRejection(intent.requestId, "dependency_missing")
                        continue
                    }
                } else if (intent.kind != "visit.checkIn" && intent.kind != com.sunpride.field.census.CensusRules.KIND && intent.kind != com.sunpride.field.census.CustomerDraftSharing.KIND && intent.kind != com.sunpride.field.storage.MockAttempts.KIND) {
                    val deps = op.getJSONArray("dependsOn")
                    val dependency = deps.getString(0)
                    val ack = store.ack(dependency)
                    val checkInId = op.getJSONObject("payload").getString("visitId").removePrefix("@checkin:")
                    val visitAck = store.ack(checkInId)
                    if (ack == null || visitAck == null) {
                        val dep = store.history().find { it.first.requestId == dependency }
                        if (com.sunpride.field.storage.OutboxState.refused(dep?.second?.state) || dep == null)
                            store.recordRejection(intent.requestId, "dependency_missing")
                        if (ready.isNotEmpty()) break
                        continue
                    }
                    // Local immutable template uses a check-in request reference, NOT a fabricated server ID.
                    // The server visit ID is inserted only into the outgoing operation after its ack is durable.
                    if (op.getJSONObject("payload").getString("visitId").startsWith("@checkin:"))
                        op.getJSONObject("payload").put("visitId", visitAck.entityId)
                }
                val serialized = op.toString()
                val nextBytes = serialized.toByteArray(Charsets.UTF_8).size + 512
                // SP-0229: extra enrollment photos must not turn a group of valid saves into a 413 retry loop.
                if (wire.isNotEmpty() && wireBytes + nextBytes > 850 * 1024) break
                require(nextBytes <= 850 * 1024) { "This saved form is too large to send. Contact the office; the saved copy is kept." }
                wireBytes += nextBytes
                ready.add(intent); wire.add(serialized)
                if(ready.size==20)break
            }
            if (ready.isEmpty()) return
            store.markSending(ready.map { it.requestId })
            val (code, text) = gateway.post("/mobile/v1/push", VisitCodec.push(scope.deviceId, wire))
            if (code !in 200..299) throw failure(code, text)
            val results = VisitCodec.pushResults(text, ready)
            for ((index, result) in results.withIndex()) {
                val requestId = ready[index].requestId
                when (responseStatus(result.getString("status")).raw) {
                    "accepted" -> {
                        val ack = result.getJSONObject("ack")
                        val events = ack.getJSONArray("eventIds")
                        store.recordAck(requestId, ack.getString("entityId"), events.toString(), ack.getLong("serverTime"))
                    }
                    // Additive v1 `reason` (call_open, mcp_order, wrong_date) is more specific than `code`.
                    // SP-0189: `kept: true` = the server kept a copy for the office; the phone lets go of it.
                    else -> store.recordRejection(requestId,
                        result.optString("reason").takeIf { it in VisitCodec.reasons }
                            ?: result.optString("code").takeIf { it.isNotBlank() } ?: "unknown_status",
                        kept = result.optBoolean("kept"))
                }
            }
        }
    }
}
