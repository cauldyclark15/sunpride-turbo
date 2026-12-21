package com.sunpride.field.storage

import androidx.room.Room
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.sunpride.field.MainActivity
import kotlinx.coroutines.runBlocking
import net.zetetic.database.sqlcipher.SupportOpenHelperFactory
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.util.UUID

@RunWith(AndroidJUnit4::class)
class EncryptedFieldStoreTest {
    private val context get() = InstrumentationRegistry.getInstrumentation().targetContext
    private lateinit var db: StoreDatabase
    private val scope = StoreScope("issuer|person-${UUID.randomUUID()}", "device-A", "scope-A")
    private fun store(id: StoreScope = scope) = RoomFieldStore(db, id)
    private fun item(text: String = "visit") = SnapshotItem("visit-1", text, "2026-09-26")
    private fun snapshot(text: String = "visit") = ScopedSnapshot("{\"id\":\"employee\"}", null,
        listOf(item(text)), listOf(SnapshotItem("outlet-1", "outlet")), emptyList(), emptyList())
    private fun intent(request: String = UUID.randomUUID().toString()) = IntentRow(scope.account, scope.deviceId,
        scope.fingerprint, request, UUID.randomUUID().toString(), "visit.activity", "{\"kind\":\"visit.activity\"}", 123L)
    private suspend fun ready(store: RoomFieldStore, text: String = "visit") {
        store.swap(store.stage(snapshot(text)), "opaque-cursor", 2000, 2000)
    }

    @Before fun open() { db = EncryptedFieldDatabase.open(context) }
    @After fun close() { db.close() }

    /** SP-0139: app stores share one open connection; closing a store must not close it (no key re-derivation). */
    @Test fun appStoresShareOneOpenConnectionThatStoreCloseLeavesOpen() = runBlocking {
        val shared = EncryptedFieldDatabase.shared(context)
        assertSame("Room must be shared before its first query too", shared, EncryptedFieldDatabase.shared(context))
        val first = EncryptedFieldDatabase.store(context, scope)
        ready(first)
        first.enqueue(intent(), 1000)
        first.close()
        assertTrue(shared.isOpen)
        assertSame(shared, EncryptedFieldDatabase.shared(context))
        val second = EncryptedFieldDatabase.store(context, scope)
        assertEquals(1, second.history().size)
        second.close()
        assertTrue(shared.isOpen)
        // A store over its own connection still closes it, as tests and clean-up rely on.
        val own = EncryptedFieldDatabase.open(context)
        RoomFieldStore(own, scope).apply { history() }.close()
        assertFalse(own.isOpen)
    }

    private fun callSheet(revision: Long = 1) = CallSheet("outlet-1", revision,
        CallSheetHeader("Account", "Address", null, null, null, null, null, null, null, "SRP"),
        listOf(CallSheetProduct("product-1", "SKU", "Product", "PC", null, "₱10")))

    /** AND-016: photo metadata is scoped, durable across reopen, and upload state changes are one-way. */
    @Test fun visitPhotosAreScopedDurableAndUploadAgainstRealRoom() = runBlocking {
        val target = store()
        target.swap(target.stage(snapshot().copy(photoTypes = listOf(PhotoType("shelf_display", "Shelf")))),
            "cursor", Long.MAX_VALUE, Long.MAX_VALUE)
        assertEquals(listOf(PhotoType("shelf_display", "Shelf")), target.photoTypes())
        target.enqueue(com.sunpride.field.ui.diagnosticvisit.VisitIntentFactory.create(scope, "visit.checkIn", null,
            null, null, null, "outlet-1", listOf("sell"), "walk-in", null, null, null, null), System.currentTimeMillis())
        val start = target.history().single().first
        val bytes = byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 5, 0xFF.toByte(), 0xD9.toByte())
        val row = EvidencePhotoRow(scope.account, scope.deviceId, scope.fingerprint, UUID.randomUUID().toString(),
            start.clientVisitId, start.requestId, "outlet-1", "shelf_display", EvidencePhotos.MIME, bytes.size.toLong(),
            EvidencePhotos.sha256Hex(bytes), 10, 20)
        assertThrows(IllegalArgumentException::class.java) { runBlocking {
            target.addPhoto(row.copy(localId = UUID.randomUUID().toString(), photoType = "storefront"), System.currentTimeMillis()) } }
        target.addPhoto(row, System.currentTimeMillis())
        assertTrue(store(scope.copy(fingerprint = "other")).pendingPhotos().isEmpty())
        db.close(); db = EncryptedFieldDatabase.open(context)
        assertEquals(listOf(row), store().pendingPhotos())
        assertEquals(1, store().status().photosWaiting)
        // The uploader waits for the Start ack, then attaches through the API seam.
        val files = object : com.sunpride.field.evidence.PhotoFiles {
            val map = mutableMapOf(row.localId to bytes)
            override fun write(localId: String, bytes: ByteArray) { map[localId] = bytes }
            override fun read(localId: String) = map.getValue(localId)
            override fun delete(localId: String) { map.remove(localId) }
        }
        val api = object : com.sunpride.field.evidence.EvidenceApi {
            override fun uploadUrl(visitId: String) = "https://upload" to "claim"
            override fun upload(url: String, bytes: ByteArray, mime: String) = "storage"
            override fun attach(claim: String, visitId: String, storageId: String, row: EvidencePhotoRow) = "evidence-$visitId"
        }
        assertTrue(com.sunpride.field.evidence.EvidenceUploader(store(), scope, files, api).run().retryLater)
        store().recordAck(start.requestId, "visit-1", "[]", 1)
        assertEquals(1, com.sunpride.field.evidence.EvidenceUploader(store(), scope, files, api).run().uploaded)
        val uploaded = store().visitPhotos(start.clientVisitId).single()
        assertEquals("uploaded", uploaded.state); assertEquals("evidence-visit-1", uploaded.evidenceId)
        assertTrue(files.map.isEmpty())
        assertEquals(0, store().status().photosWaiting)
        // Replayed success must agree; review/attempts never apply to an uploaded photo.
        store().markPhotoUploaded(row.localId, "evidence-visit-1", 2)
        assertThrows(IllegalStateException::class.java) { runBlocking { store().markPhotoUploaded(row.localId, "other", 2) } }
        assertThrows(IllegalStateException::class.java) { runBlocking { store().reviewPhoto(row.localId, "x") } }
        assertThrows(IllegalStateException::class.java) { runBlocking { store().countPhotoAttempt(row.localId) } }
        Unit
    }

    @Test fun callSheetGenerationPromotionIsScopedAtomicAndDurable() = runBlocking {
        val target = store()
        val initial = snapshot().copy(callSheets = listOf(callSheet()))
        target.swap(target.stage(initial), "before", 2000, 2000)
        assertEquals(callSheet(), target.callSheet("outlet-1"))
        assertNull(store(scope.copy(account = "other")).callSheet("outlet-1"))
        assertNull(store(scope.copy(deviceId = "other")).callSheet("outlet-1"))
        assertNull(store(scope.copy(fingerprint = "other")).callSheet("outlet-1"))
        val generation = target.stage(initial.copy(callSheets = listOf(callSheet(2))))
        assertEquals(1L, target.callSheet("outlet-1")!!.revision)
        assertThrows(IllegalStateException::class.java) { runBlocking { target.swap("unstaged", "bad", 2000, 2000) } }
        assertEquals("before", target.cursor()); assertEquals(1L, target.callSheet("outlet-1")!!.revision)
        target.swap(generation, "after", 2000, 2000)
        db.close(); db = EncryptedFieldDatabase.open(context)
        assertEquals(2L, store().callSheet("outlet-1")!!.revision)
        assertEquals("after", store().cursor())
        store().swap(store().stage(initial.copy(callSheets = emptyList())), "old-server", 2000, 2000)
        assertNull(store().callSheet("outlet-1"))
        Unit
    }

    @Test fun customerDirectoryReadsOnlyThePromotedScopedGeneration() = runBlocking {
        val target = store()
        assertNull(target.route()); assertTrue(target.plannedVisits().isEmpty())
        val days = listOf(SnapshotItem("visit-1", "{\"outletId\":\"outlet-1\"}", "2026-09-26"),
            SnapshotItem("visit-2", "{\"outletId\":\"outlet-1\"}", "2026-09-27"))
        val initial = ScopedSnapshot("{\"id\":\"employee\"}", "{\"id\":\"route-1\",\"code\":\"R1\"}", days,
            listOf(SnapshotItem("outlet-1", "outlet")), listOf(SnapshotItem("customer-1", "{\"code\":\"C\"}")),
            listOf(SnapshotItem("task-1", "{\"kind\":\"survey\",\"required\":true}")))
        val generation = target.stage(initial)
        // Staged rows stay invisible until promotion.
        assertTrue(target.plannedVisits().isEmpty()); assertTrue(target.tasks().isEmpty()); assertNull(target.route())
        target.swap(generation, "cursor", 2000, 2000)
        assertEquals(listOf("visit-1", "visit-2"), target.plannedVisits().map { it.id })
        assertEquals(listOf("2026-09-27"), target.todaysVisits("2026-09-27").map { it.serviceDate })
        assertEquals(listOf("task-1"), target.tasks().map { it.id })
        assertEquals("{\"id\":\"route-1\",\"code\":\"R1\"}", target.route())
        for (other in listOf(scope.copy(account = "other"), scope.copy(deviceId = "other"), scope.copy(fingerprint = "other"))) {
            assertTrue(store(other).plannedVisits().isEmpty()); assertTrue(store(other).tasks().isEmpty())
            assertNull(store(other).route())
        }
        Unit
    }

    @Test fun callSheetEnqueueValidatesSetupProductsAndRetainsImmutableTemplate() = runBlocking {
        val factory = com.sunpride.field.ui.diagnosticvisit.VisitIntentFactory
        val payload = com.sunpride.field.ui.diagnosticvisit.CallSheetPayload
        val target = store()
        target.swap(target.stage(snapshot().copy(callSheets = listOf(callSheet()))), "cursor", 2000, 2000)
        val check = factory.create(scope, "visit.checkIn", null, null, null, "planned-1", "outlet-1",
            emptyList(), null, null, null, null, null, at = 100)
        target.enqueue(check, 100)
        val activity = payload.activity(callSheet(), listOf(com.sunpride.field.ui.diagnosticvisit.CallSheetDraftLine("product-1", order = "0")))
        val row = factory.create(scope, "visit.activity", check.clientVisitId, check.requestId, check.requestId,
            null, "outlet-1", emptyList(), null, null, null, null, null, at = 100, callSheet = activity)
        val bad = org.json.JSONObject(row.serializedOperation)
        bad.getJSONObject("payload").getJSONObject("activity").getJSONArray("lines").getJSONObject(0).put("productId", "foreign")
        assertThrows(IllegalArgumentException::class.java) { runBlocking {
            target.enqueue(row.copy(serializedOperation = bad.toString()), 100)
        } }
        assertNull(target.intent(row.requestId)); assertEquals(1, target.history().size)
        target.enqueue(row, 100)
        assertEquals(listOf(100L, 101L), target.history().map { it.first.createdAt })
        target.markSending(listOf(check.requestId)); target.recordAck(check.requestId, "server-visit", "[]", 150)
        assertEquals("done", target.history().first().second.state)
        db.close(); db = EncryptedFieldDatabase.open(context)
        assertEquals(row.serializedOperation, store().intent(row.requestId)!!.serializedOperation)
        assertEquals("server-visit", store().ack(check.requestId)!!.entityId)
        store().swap(store().stage(snapshot()), "no-setup", 2000, 2000)
        assertEquals(row.serializedOperation, store().intent(row.requestId)!!.serializedOperation)
        assertThrows(IllegalStateException::class.java) { runBlocking { store().enqueue(row.copy(requestId = "new"), 100) } }
        assertEquals(2, store().history().size)
        Unit
    }

    @Test fun wrappedKeyPersistsAndCiphertextContainsNoMarkerAndWrongKeyFails() = runBlocking {
        val marker = "KNOWN_PLAINTEXT_MARKER_${UUID.randomUUID()}"
        ready(store(), marker)
        db.close()
        val bytes = context.getDatabasePath(PassphraseVault.DB_NAME).readBytes()
        assertFalse(bytes.toString(Charsets.ISO_8859_1).contains(marker))
        assertFalse(bytes.copyOfRange(0, minOf(bytes.size, 16)).toString(Charsets.US_ASCII).contains("SQLite format"))
        for (suffix in listOf("-wal", "-shm")) {
            val file = context.getDatabasePath(PassphraseVault.DB_NAME + suffix)
            if (file.exists()) assertFalse(file.readBytes().toString(Charsets.ISO_8859_1).contains(marker))
        }
        System.loadLibrary("sqlcipher")
        val wrong = Room.databaseBuilder(context, StoreDatabase::class.java, PassphraseVault.DB_NAME)
            .openHelperFactory(SupportOpenHelperFactory("definitely-the-wrong-passphrase".toByteArray())).build()
        try {
            assertThrows(Exception::class.java) { wrong.openHelper.writableDatabase }
        } finally { wrong.close() }
        db = EncryptedFieldDatabase.open(context)
        assertEquals(marker, store().todaysVisits("2026-09-26").single().json)
    }

    @Test fun sameAccountVerifiedSwapReleasesHeldButOtherAccountCannotSeeIt() = runBlocking {
        ready(store())
        val i = intent()
        store().enqueue(i, 100)
        store().holdForReview()
        assertNull(store().cursor())
        val other = store(scope.copy(account = "issuer|different"))
        assertTrue(other.pending().isEmpty())
        assertTrue(other.todaysVisits("2026-09-26").isEmpty())
        val staged = store().stage(snapshot("new"))
        assertNull(store().cursor())
        store().swap(staged, "fresh-cursor", 3000, 3000, releaseHeld = true)
        assertEquals("fresh-cursor", store().cursor())
        assertEquals(i.requestId, store().pending().single().first.requestId)
        assertTrue(store().isLeaseValid(100))
        assertTrue(other.pending().isEmpty())
    }

    @Test fun rollbackLeavesNeitherIntentNorOutbox() = runBlocking {
        ready(store())
        val intent = intent()
        assertThrows(IllegalStateException::class.java) {
            runBlocking { store().enqueueWithCheckpoint(intent, 100) { error("crash before outbox") } }
        }
        assertNull(db.rows().intent(scope.account, scope.deviceId, scope.fingerprint, intent.requestId))
        assertTrue(store().pending().isEmpty())
    }

    @Test fun swapAndCursorResetPreservePendingAndDurability() = runBlocking {
        ready(store())
        val i = intent()
        store().enqueue(i, 100)
        val generation = store().stage(snapshot("new"))
        assertEquals("visit", store().todaysVisits("2026-09-26").single().json)
        store().swap(generation, "new-cursor", 3000, 3000)
        store().setCursor(null)
        db.close()
        db = EncryptedFieldDatabase.open(context)
        assertEquals("new", store().todaysVisits("2026-09-26").single().json)
        assertNull(store().cursor())
        assertEquals(i.requestId, store().pending().single().first.requestId)
        assertNotNull(db.rows().intent(scope.account, scope.deviceId, scope.fingerprint, i.requestId))
    }

    @Test fun ackMustPrecedeDoneAndRejectionFreezesPayload() = runBlocking {
        ready(store())
        val i = intent()
        store().enqueue(i, 100)
        assertEquals(0, db.rows().markDone(scope.account, scope.deviceId, scope.fingerprint, i.requestId))
        store().recordAck(i.requestId, "server-visit", "[]", 150)
        assertEquals("server-visit", store().ack(i.requestId)?.entityId)
        assertEquals("done", db.rows().outbox(scope.account, scope.deviceId, scope.fingerprint, i.requestId)?.state)
        assertTrue(store().pending().isEmpty())
        val rejected = intent()
        store().enqueue(rejected, 100)
        store().recordRejection(rejected.requestId, "out_of_scope")
        assertEquals("review", db.rows().outbox(scope.account, scope.deviceId, scope.fingerprint, rejected.requestId)?.state)
        assertEquals(rejected.serializedOperation, db.rows().intent(scope.account, scope.deviceId, scope.fingerprint, rejected.requestId)?.serializedOperation)
    }

    @Test fun partitionsDoNotLeakAndLeaseFailsClosedAndHoldPersists() = runBlocking {
        ready(store())
        val i = intent()
        store().enqueue(i, 100)
        for (other in listOf(StoreScope("issuer|person-B", scope.deviceId, scope.fingerprint),
            StoreScope(scope.account, "device-B", scope.fingerprint),
            StoreScope(scope.account, scope.deviceId, "scope-B"))) {
            assertTrue(store(other).todaysVisits("2026-09-26").isEmpty())
            assertTrue(store(other).pending().isEmpty())
            assertFalse(store(other).isLeaseValid(100))
        }
        assertTrue(store().isLeaseValid(1999))
        assertFalse(store().isLeaseValid(2000))
        assertThrows(IllegalStateException::class.java) { runBlocking { store().enqueue(intent(), 2000) } }
        store().holdForReview()
        assertEquals("held_for_review", store().syncHealth())
        assertFalse(store().isLeaseValid(100))
        assertEquals(i.requestId, store().pending().single().first.requestId)
        assertEquals("visit", store().todaysVisits("2026-09-26").single().json)
        db.close()
        db = EncryptedFieldDatabase.open(context)
        assertEquals(i.requestId, store().pending().single().first.requestId)
    }

    @Test fun teamSummaryCacheIsScopedKeepsOnlyTodayAndStopsWhenHeld() = runBlocking {
        val entity = "local.team"
        // Nothing is saved before a bootstrap promotes a generation.
        store().putLocalCache(entity, "2026-09-27|direct", "{\"old\":1}", 10, "2026-09-27|")
        assertNull(store().localCache(entity, "2026-09-27|direct"))
        store().swap(store().stage(ScopedSnapshot("{\"id\":\"employee\",\"role\":\"manager\"}", null,
            emptyList(), emptyList(), emptyList(), emptyList())), "opaque-cursor", 2000, 2000)
        assertEquals("manager", store().employeeRole())
        store().putLocalCache(entity, "2026-09-27|direct", "{\"old\":1}", 10, "2026-09-27|")
        store().putLocalCache(entity, "2026-09-28|direct", "{\"d\":1}", 20, "2026-09-28|")
        store().putLocalCache(entity, "2026-09-28|all", "{\"a\":1}", 30, "2026-09-28|")
        assertNull(store().localCache(entity, "2026-09-27|direct")) // yesterday's copy is dropped
        assertEquals("{\"d\":1}" to 20L, store().localCache(entity, "2026-09-28|direct")!!.let { it.json to it.revision })
        assertEquals("{\"a\":1}", store().localCache(entity, "2026-09-28|all")!!.json)
        // Another account, device or scope never sees it.
        for (other in listOf(StoreScope("issuer|person-B", scope.deviceId, scope.fingerprint),
            StoreScope(scope.account, "device-B", scope.fingerprint), StoreScope(scope.account, scope.deviceId, "scope-B")))
            assertNull(store(other).localCache(entity, "2026-09-28|direct"))
        // Server deltas cannot write the reserved local entity, and the store refuses non-local entities.
        assertThrows(IllegalArgumentException::class.java) { runBlocking { store().localCache("visit", "x") } }
        store().holdForReview()
        store().putLocalCache(entity, "2026-09-28|direct", "{\"d\":2}", 40, "2026-09-28|")
        assertEquals("{\"d\":1}", store().localCache(entity, "2026-09-28|direct")!!.json)
        db.close()
        db = EncryptedFieldDatabase.open(context)
        assertEquals("{\"a\":1}", store().localCache(entity, "2026-09-28|all")!!.json)
    }

    // FLD-121: the collector / joint-call agenda is saved under the entity the backend uses; the server topic
    // itself ("field.collections") is refused by the store, which used to deny the grant on every refresh.
    @Test fun domainFormAgendaCacheUsesALocalEntity() = runBlocking {
        store().swap(store().stage(ScopedSnapshot("{\"id\":\"employee\",\"role\":\"sales\"}", null,
            emptyList(), emptyList(), emptyList(), emptyList())), "opaque-cursor", 2000, 2000)
        assertThrows(IllegalArgumentException::class.java) {
            runBlocking { store().putLocalCache("field.collections", "2026-09-28", "{}", 10, "2026-09-28") } }
        for (topic in listOf("field.collections", "field.jointcall")) {
            val entity = com.sunpride.field.ui.domainFormsCacheEntity(topic)
            store().putLocalCache(entity, "2026-09-28", "{\"stops\":[]}", 10, "2026-09-28")
            assertEquals("{\"stops\":[]}", store().localCache(entity, "2026-09-28")!!.json)
        }
    }

    /** ANA-010: success -> explicit refusal -> offline reopen/relaunch never restores saved suggestions. */
    @Test fun suggestedOrderRefusalDurablyBlocksSavedSuggestionsAcrossRelaunch() = runBlocking {
        val repo = com.sunpride.field.ui.diagnosticvisit.SuggestedOrderRepository
        val day = "2026-09-29"
        val live = org.json.JSONObject().put("version", "v1").put("asOfDate", day)
            .put("outlet", org.json.JSONObject().put("outletId", "outlet-1")).put("coverDays", 8)
            .put("nextVisit", org.json.JSONObject().put("days", 7)).put("leadTimeDays", 1)
            .put("leadTimeProvisional", true).put("lines", org.json.JSONArray().put(org.json.JSONObject()
                .put("productId", "product-1").put("code", "SKU").put("name", "Product").put("unit", "PC")
                .put("status", "suggest").put("suggestedQuantity", 8).put("reasons", org.json.JSONArray())))
            .toString()
        val offline: () -> String = { throw com.sunpride.field.auth.AuthFailure(com.sunpride.field.auth.AuthFailure.Kind.OFFLINE) }
        fun cache() = com.sunpride.field.ui.diagnosticvisit.StoreSuggestedOrderCache(store(), day)
        ready(store())
        repo.forgetSessionDenials()
        assertNotNull(repo.load("outlet-1", day, cache(), 10) { live }.order)
        assertNotNull(repo.load("outlet-1", day, cache(), 11, offline).order)
        val refused = repo.load("outlet-1", day, cache(), 12) {
            throw com.sunpride.field.auth.ServerError("Forbidden") }
        assertNull(refused.order); assertEquals(repo.NOT_ALLOWED, refused.message)
        val row = store().localCache("local.suggestedOrder", repo.key(day, "outlet-1"))!!
        assertTrue(row.tombstone); assertFalse(row.json!!.contains("product-1"))
        assertEquals(repo.NOT_ALLOWED, repo.load("outlet-1", day, cache(), 13, offline).also { assertNull(it.order) }.message)
        db.close(); db = EncryptedFieldDatabase.open(context) // app relaunch
        repo.forgetSessionDenials() // a new process has no in-memory refusal; the phone's marker must hold
        val relaunched = repo.load("outlet-1", day, cache(), 14, offline)
        assertNull(relaunched.order); assertEquals(repo.NOT_ALLOWED, relaunched.message)
        // A fresh live answer clears the marker; a refusal while the partition is held still removes the data.
        assertNotNull(repo.load("outlet-1", day, cache(), 15) { live }.order)
        store().holdForReview()
        repo.load("outlet-1", day, cache(), 16) {
            throw com.sunpride.field.auth.AuthFailure(com.sunpride.field.auth.AuthFailure.Kind.SESSION_EXPIRED) }
        assertNull(store().localCache("local.suggestedOrder", repo.key(day, "outlet-1")))
        db.close(); db = EncryptedFieldDatabase.open(context)
        repo.forgetSessionDenials()
        assertNull(repo.load("outlet-1", day, cache(), 17, offline).order)
    }

    @Test fun signOutHookHoldsEveryPartitionWithoutDeletingUnsentWork() = runBlocking {
        ready(store())
        val i = intent()
        store().enqueue(i, 100)
        db.close()
        EncryptedFieldDatabase.holdExisting(context)
        db = EncryptedFieldDatabase.open(context)
        assertEquals("held_for_review", store().syncHealth())
        assertNull(store().cursor())
        assertEquals(i.requestId, store().pending().single().first.requestId)
        assertThrows(IllegalStateException::class.java) { runBlocking { store().setCursor("new-cursor") } }
        Unit
    }

    /** QSR-010: sign-out/revocation removes cached plan, customers, prices and summaries, never unsent work. */
    @Test fun signOutPurgeDropsServerCacheButKeepsUnsentEvidence() = runBlocking {
        store().swap(store().stage(snapshot().copy(localCustomers = listOf(SnapshotItem("customer-1", "PRIVATE-CUSTOMER")),
            callSheets = listOf(callSheet()))), "opaque-cursor", 2000, 2000)
        store().putLocalCache("local.team", "2026-09-28|direct", "{\"d\":1}", 20, "2026-09-28|")
        val i = intent()
        store().enqueue(i, 100)
        val other = StoreScope("issuer|person-B-${UUID.randomUUID()}", "device-A", "scope-A")
        ready(store(other), "other-visit")
        db.close()
        EncryptedFieldDatabase.purgeExisting(context)
        db = EncryptedFieldDatabase.open(context)
        for (s in listOf(store(), store(other))) {
            assertTrue(s.todaysVisits("2026-09-26").isEmpty())
            assertTrue(s.outlets().isEmpty())
            assertTrue(s.customers().isEmpty())
            assertNull(s.callSheet("outlet-1"))
            assertNull(s.route())
            assertNull(s.employeeRole())
            assertNull(s.cursor())
            assertFalse(s.isLeaseValid(100))
            assertEquals("held_for_review", s.syncHealth())
        }
        assertNull(store().localCache("local.team", "2026-09-28|direct"))
        // The unsent intent survives, held; a verified same-partition bootstrap releases it.
        assertEquals(i.requestId, store().pending().single().first.requestId)
        assertThrows(IllegalStateException::class.java) { runBlocking { store().enqueue(intent(), 100) } }
        store().swap(store().stage(snapshot("fresh")), "fresh-cursor", 3000, 3000, releaseHeld = true)
        assertEquals("fresh", store().todaysVisits("2026-09-26").single().json)
        assertEquals(i.requestId, store().pending().single().first.requestId)
    }

    @Test fun revocationPurgeIsScopedToOnePartition() = runBlocking {
        ready(store())
        val other = StoreScope(scope.account, scope.deviceId, "scope-B")
        ready(store(other), "kept")
        val i = intent()
        store().enqueue(i, 100)
        store().purgeCacheForReview()
        assertTrue(store().todaysVisits("2026-09-26").isEmpty())
        assertEquals("held_for_review", store().syncHealth())
        assertEquals(i.requestId, store().pending().single().first.requestId)
        assertEquals("kept", store(other).todaysVisits("2026-09-26").single().json)
        assertTrue(store(other).isLeaseValid(100))
    }

    @Test fun backupAndDeviceTransferExcludeDatabaseAndWrappedKey() {
        val app = context.applicationInfo
        assertEquals(0, app.flags and android.content.pm.ApplicationInfo.FLAG_ALLOW_BACKUP)
        fun exclusions(resource: Int): Set<Pair<String, String>> {
            val result = mutableSetOf<Pair<String, String>>()
            context.resources.getXml(resource).use { parser ->
                while (parser.eventType != org.xmlpull.v1.XmlPullParser.END_DOCUMENT) {
                    if (parser.eventType == org.xmlpull.v1.XmlPullParser.START_TAG && parser.name == "exclude")
                        result += parser.getAttributeValue(null, "domain") to parser.getAttributeValue(null, "path")
                    parser.next()
                }
            }
            return result
        }
        val required = setOf("database" to ".", "sharedpref" to ".")
        assertTrue(exclusions(com.sunpride.field.R.xml.backup_rules).containsAll(required))
        assertTrue(exclusions(com.sunpride.field.R.xml.data_extraction_rules).containsAll(required))
    }

    @Test fun sameMillisecondOutboxMaintainsEnqueueOrder() = runBlocking {
        ready(store())
        val first = intent().copy(createdAt = 100)
        val second = intent().copy(createdAt = 100)
        store().enqueue(first, 100); store().enqueue(second, 100)
        assertEquals(listOf(first.requestId, second.requestId), store().pending().map { it.first.requestId })
        Unit
    }

    @Test fun deltaCursorAndOutboxSurviveReopenWithoutOverwritingLocalIntent() = runBlocking {
        ready(store())
        val queued = intent()
        store().enqueue(queued, 100)
        store().applyDelta(listOf(DeltaRow(scope.account, scope.deviceId, scope.fingerprint,
            "visit", "server-visit", 1, "{\"state\":\"checked-in\"}", false)), "cursor-two")
        db.close(); db = EncryptedFieldDatabase.open(context)
        assertEquals("cursor-two", store().cursor())
        assertEquals(queued.serializedOperation, store().pending().single().first.serializedOperation)
        assertEquals("checked-in", org.json.JSONObject(store().delta("visit", "server-visit")!!.json!!).getString("state"))
        store().applyDelta(listOf(DeltaRow(scope.account, scope.deviceId, scope.fingerprint,
            "visit", "server-visit", 2, null, true)), "cursor-three")
        assertTrue(store().delta("visit", "server-visit")!!.tombstone)
        assertEquals(queued.requestId, store().pending().single().first.requestId)
        Unit
    }

    @Test fun rejectedDeltaRollsBackCursorAndProjection() = runBlocking {
        ready(store())
        assertThrows(IllegalArgumentException::class.java) { runBlocking {
            store().applyDelta(listOf(DeltaRow("foreign", scope.deviceId, scope.fingerprint,
                "visit", "v", 1, "{}", false)), "bad")
        } }
        assertEquals("opaque-cursor", store().cursor())
        assertNull(store().delta("visit", "v"))
        Unit
    }

    @Test fun ackAndPendingStateSurviveRecreation() = runBlocking {
        ready(store())
        val accepted = intent(); val pending = intent()
        store().enqueue(accepted, 100); store().enqueue(pending, 100)
        store().recordAck(accepted.requestId, "server-visit", "[]", 150)
        db.close(); db = EncryptedFieldDatabase.open(context)
        assertEquals("done", store().history().first { it.first.requestId == accepted.requestId }.second.state)
        assertEquals("server-visit", store().ack(accepted.requestId)?.entityId)
        assertEquals(pending.requestId, store().pending().single().first.requestId)
        Unit
    }

    @Test fun schedulerRunsOnlyAfterCommittedEnqueue() = runBlocking {
        ready(store())
        var scheduled = 0
        var visibleRequest: String? = null
        val i = intent()
        com.sunpride.field.sync.work.QueueScheduler.enqueue(store(), i, 100) {
            scheduled++
            visibleRequest = runBlocking { store().pending().single().first.requestId }
        }
        assertEquals(i.requestId, visibleRequest)
        assertEquals(1, scheduled)
        assertThrows(IllegalStateException::class.java) { runBlocking {
            com.sunpride.field.sync.work.QueueScheduler.enqueue(store(), intent(), 2000) { scheduled++ }
        } }
        assertEquals(1, scheduled)
        Unit
    }

    @Test fun statusSurvivesReopenAndAckBeforeDoneClearsQueue() = runBlocking {
        ready(store())
        val i = intent()
        store().enqueue(i, 100)
        assertEquals("Waiting to send (1)", store().status().label(100))
        store().markSending(listOf(i.requestId))
        assertEquals(1, store().status().sending)
        db.close(); db = EncryptedFieldDatabase.open(context)
        assertEquals(1, store().status().sending)
        store().resetSending()
        store().recordAck(i.requestId, "server-visit", "[]", 150)
        store().markSyncSuccess(150)
        assertEquals("All sent", store().status().label(150))
        assertEquals(150L, store().status().lastSuccess)
        Unit
    }

    @Test fun activityRecreationDoesNotLoseCommittedRows() = runBlocking {
        ready(store())
        val i = intent()
        store().enqueue(i, 100)
        val scenario = androidx.test.core.app.ActivityScenario.launch(MainActivity::class.java)
        try { scenario.recreate() } finally { scenario.close() }
        assertEquals(i.requestId, store().pending().single().first.requestId)
    }

    private suspend fun orderReady(): IntentRow {
        val outlet = org.json.JSONObject().put("id", "outlet-1").put("name", "Outlet").put("routeId", "route-1")
            .put("customerId", "customer-1").put("territoryId", "territory-1").put("territoryCode", "T-1")
        store().swap(store().stage(ScopedSnapshot("{\"id\":\"employee\"}", null, emptyList(),
            listOf(SnapshotItem("outlet-1", outlet.toString())),
            listOf(SnapshotItem("customer-1", "{\"id\":\"customer-1\",\"code\":\"C-1\"}")), emptyList(),
            listOf(callSheet()))), "cursor", 2000, 2000)
        return com.sunpride.field.ui.diagnosticvisit.VisitIntentFactory.create(scope, "visit.checkIn", null, null, null,
            "planned-1", "outlet-1", emptyList(), null, null, null, null, null, at = 100).also { store().enqueue(it, 100) }
    }

    @Test fun orderDraftsPersistEncryptedScopedAndNeverEnterTheOutbox() = runBlocking {
        val check = orderReady()
        val marker = "ORDERMARKER${UUID.randomUUID().toString().take(8)}"
        val draft = com.sunpride.field.ui.saveOrderDraftIn(store(), null, check.clientVisitId, check.requestId,
            listOf("product-1" to 7), 500)
        assertEquals("territory-1", draft.territoryId); assertEquals("C-1", draft.customerCode)
        // Reopen: the draft survives a process restart in SQLCipher, partitioned by subject/device/scope.
        db.close(); db = EncryptedFieldDatabase.open(context)
        assertEquals(listOf(draft), store().orderDrafts())
        assertTrue(store(scope.copy(account = "other")).orderDrafts().isEmpty())
        assertTrue(store(scope.copy(fingerprint = "other")).orderDrafts().isEmpty())
        assertEquals(listOf("visit.checkIn"), store().history().map { it.first.kind })
        // Update in place; a forged association is refused inside the transaction.
        val updated = com.sunpride.field.ui.saveOrderDraftIn(store(), draft.draftId, check.clientVisitId, check.requestId,
            listOf("product-1" to 9), 600)
        assertEquals(listOf(updated), store().orderDrafts())
        assertThrows(IllegalArgumentException::class.java) {
            runBlocking { store().saveOrderDraft(updated.copy(territoryId = marker, updatedAt = 700), 700) }
        }
        assertEquals(listOf(updated), store().orderDrafts())
        db.close()
        val bytes = context.getDatabasePath(PassphraseVault.DB_NAME).readBytes().toString(Charsets.ISO_8859_1)
        assertFalse(bytes.contains("territory-1") && bytes.contains(updated.draftId))
        db = EncryptedFieldDatabase.open(context)
        // After End call the draft is frozen; holdForReview freezes discard too.
        store().enqueue(com.sunpride.field.ui.diagnosticvisit.VisitIntentFactory.create(scope, "visit.checkOut",
            check.clientVisitId, check.requestId, check.requestId, null, "outlet-1", emptyList(), null, null,
            "completed", null, null, at = 200), 200)
        val ended = runCatching { com.sunpride.field.ui.saveOrderDraftIn(store(), draft.draftId, check.clientVisitId,
            check.requestId, listOf("product-1" to 1), 800) }.exceptionOrNull() as com.sunpride.field.orders.OrderDraftFailure
        assertEquals(com.sunpride.field.orders.OrderDraftFailure.Code.CALL_ENDED, ended.code)
        store().holdForReview()
        assertTrue(runCatching { store().discardOrderDraft(draft.draftId) }.isFailure)
        assertEquals(listOf(updated), store().orderDrafts())
    }

    @Test fun leaseExpiryRefusesOrderWorkOnAnAlreadyOpenCallInTheTransaction() = runBlocking {
        val check = orderReady() // lease ends at 2,000; the call opened at 100
        val draft = com.sunpride.field.ui.saveOrderDraftIn(store(), null, check.clientVisitId, check.requestId,
            listOf("product-1" to 3), 1_999)
        for (now in listOf(2_000L, 9_000L)) {
            val failure = runCatching { com.sunpride.field.ui.saveOrderDraftIn(store(), draft.draftId, check.clientVisitId,
                check.requestId, listOf("product-1" to 4), now) }.exceptionOrNull() as com.sunpride.field.orders.OrderDraftFailure
            assertEquals(com.sunpride.field.orders.OrderDraftFailure.Code.OFFLINE_EXPIRED, failure.code)
            assertTrue(runCatching { com.sunpride.field.ui.saveOrderDraftIn(store(), null, check.clientVisitId,
                check.requestId, listOf("product-1" to 1), now) }.isFailure)
        }
        assertEquals(listOf(draft), store().orderDrafts())
    }

    @Test fun discardRemovesOnlyThatDraft() = runBlocking {
        val check = orderReady()
        val one = com.sunpride.field.ui.saveOrderDraftIn(store(), null, check.clientVisitId, check.requestId, listOf("product-1" to 1), 1)
        val two = com.sunpride.field.ui.saveOrderDraftIn(store(), null, check.clientVisitId, check.requestId, listOf("product-1" to 2), 2)
        store().discardOrderDraft(one.draftId)
        assertEquals(listOf(two), store().orderDrafts())
        assertThrows(IllegalStateException::class.java) { runBlocking { store().discardOrderDraft(one.draftId) } }
        Unit
    }

    /** SP-0060: queueing the order and freezing its draft commit together in SQLCipher, or not at all. */
    @Test fun submittedOrderQueuesAtomicallyAndSurvivesReopen() = runBlocking {
        val check = orderReady()
        val draft = com.sunpride.field.ui.saveOrderDraftIn(store(), null, check.clientVisitId, check.requestId,
            listOf("product-1" to 7), 500)
        // A request whose lines differ from the draft rolls back: nothing queued, draft still editable.
        val forged = com.sunpride.field.orders.OrderSubmission.intent(scope,
            draft.copy(lines = listOf(draft.lines.single().copy(quantity = 8))), check.requestId, 600)
        assertTrue(runCatching { store().submitOrderDraft(draft.draftId, forged, 600) }.isFailure)
        assertEquals(listOf("visit.checkIn"), store().history().map { it.first.kind })
        assertNull(store().orderDrafts().single().submittedRequestId)

        val sent = com.sunpride.field.orders.submitOrderDraftIn(store(), scope, draft.draftId, check.requestId, 600)
        db.close(); db = EncryptedFieldDatabase.open(context)
        val stored = store().orderDrafts().single()
        assertEquals(sent, stored)
        val queued = store().pending().last().first
        assertEquals(stored.submittedRequestId, queued.requestId)
        val activity = org.json.JSONObject(queued.serializedOperation).getJSONObject("payload").getJSONObject("activity")
        assertEquals("order_intent", activity.getString("kind")); assertEquals(draft.draftId, activity.getString("clientOrderId"))
        assertEquals(com.sunpride.field.orders.OrderStatus.QUEUED,
            com.sunpride.field.orders.OrderSubmission.status(stored, store().history().map { it.first to it.second.state }))
        // Sent orders never queue twice, change or disappear.
        for (attempt in listOf<suspend () -> Unit>(
            { com.sunpride.field.orders.submitOrderDraftIn(store(), scope, draft.draftId, queued.requestId, 700) },
            { com.sunpride.field.ui.saveOrderDraftIn(store(), draft.draftId, check.clientVisitId, check.requestId, listOf("product-1" to 1), 700) },
            { store().discardOrderDraft(draft.draftId) })) {
            val e = runCatching { attempt() }.exceptionOrNull() as com.sunpride.field.orders.OrderDraftFailure
            assertEquals(com.sunpride.field.orders.OrderDraftFailure.Code.SUBMITTED, e.code)
        }
        assertEquals(2, store().history().size)
        store().recordAck(queued.requestId, "server-activity", "[]", 1)
        assertEquals(com.sunpride.field.orders.OrderStatus.RECEIVED,
            com.sunpride.field.orders.OrderSubmission.status(stored, store().history().map { it.first to it.second.state }))
    }

    /** SP-0060: order B's request under draft A rolls back in SQLCipher; neither draft freezes. */
    @Test fun aDraftIsFrozenOnlyByItsOwnOrderRequest() = runBlocking {
        val check = orderReady()
        val a = com.sunpride.field.ui.saveOrderDraftIn(store(), null, check.clientVisitId, check.requestId,
            listOf("product-1" to 7), 500)
        val b = com.sunpride.field.ui.saveOrderDraftIn(store(), null, check.clientVisitId, check.requestId,
            listOf("product-1" to 2), 510)
        val intentB = com.sunpride.field.orders.OrderSubmission.intent(scope, b, check.requestId, 600)
        assertTrue(runCatching { store().submitOrderDraft(a.draftId, intentB, 600) }.exceptionOrNull()
            is IllegalArgumentException)
        assertEquals(listOf("visit.checkIn"), store().history().map { it.first.kind })
        assertTrue(store().orderDrafts().all { it.submittedRequestId == null })
        store().submitOrderDraft(b.draftId, intentB, 600)
        assertEquals(intentB.requestId, store().orderDrafts().single { it.draftId == b.draftId }.submittedRequestId)
        assertNull(store().orderDrafts().single { it.draftId == a.draftId }.submittedRequestId)
    }
}
