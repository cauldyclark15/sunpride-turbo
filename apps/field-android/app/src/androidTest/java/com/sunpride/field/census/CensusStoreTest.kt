package com.sunpride.field.census

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.sunpride.field.storage.*
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.util.Base64
import java.util.UUID

/** F-011 real SQLCipher Room proof, without impersonating GPS or camera acceptance. */
@RunWith(AndroidJUnit4::class)
class CensusStoreTest {
    private val context get() = InstrumentationRegistry.getInstrumentation().targetContext
    private lateinit var db: StoreDatabase
    private val scope = StoreScope("census-${UUID.randomUUID()}", "census-device", "census-scope")
    private fun store() = RoomFieldStore(db, scope)
    @Before fun open() { db = EncryptedFieldDatabase.open(context) }
    @After fun close() { db.close() }
    private fun payload() = JSONObject().put("captureId", UUID.randomUUID().toString()).put("batchId", UUID.randomUUID().toString())
        .put("channelId", UUID.randomUUID().toString()).put("subchannelId", UUID.randomUUID().toString())
        .put("name", "F-011 encrypted census marker").put("address", "Sample address")
        .put("ownerName", "Sample owner").put("ownerPhone", "09171234567").put("estimatedClass", "D").put("deviceTime", 1000L)
        .put("location", JSONObject().put("latitude", 10.32).put("longitude", 123.9).put("accuracyMeters", 12)
            .put("fixTime", 1000L).put("provider", "gps").put("mockSignal", false))
        .put("photoJpegBase64", Base64.getEncoder().encodeToString(byteArrayOf(0xff.toByte(), 0xd8.toByte(), 0xff.toByte(), 0xd9.toByte())))
    @Test fun f011OfflineCaptureSurvivesReopenAndHeldScopeWithoutLosingPhotoBytes() = runBlocking {
        val store = store()
        val snapshot = ScopedSnapshot("{}", null, emptyList(), emptyList(), emptyList(), emptyList())
        store.swap(store.stage(snapshot), "census-cursor", Long.MAX_VALUE, Long.MAX_VALUE)
        assertNotNull(store.censusCacheGrant(scope,1000))
        assertNull(store.censusCacheGrant(scope.copy(fingerprint="another-scope"),1000))
        val intent = CensusRules.intent(scope, payload(), 1000)
        store.enqueue(intent, 1000)
        db.close(); db = EncryptedFieldDatabase.open(context)
        assertEquals(intent.serializedOperation, store().pending().single().first.serializedOperation)
        store().purgeCacheForReview()
        // The shared v2 engine holds the partition, not each retained outbox row.
        assertTrue(store().isHeld()); assertFalse(store().isLeaseValid(1001))
        assertNull(store().censusCacheGrant(scope,1001))
        assertThrows(IllegalStateException::class.java) { runBlocking {
            store().enqueue(CensusRules.intent(scope,payload(),1001),1001)
        } }
        assertEquals(intent.serializedOperation, store().history().single().first.serializedOperation)
        assertEquals("pending", store().history().single().second.state)
        val disk = context.getDatabasePath(PassphraseVault.DB_NAME).readBytes().toString(Charsets.ISO_8859_1)
        assertFalse(disk.contains("F-011 encrypted census marker"))
        Unit
    }
    @Test fun customerDraftBookSurvivesEncryptedReopenAndBootstrapAndIsPartitioned() = runBlocking {
        val target = store()
        val snapshot = ScopedSnapshot("{}", null, emptyList(), emptyList(), emptyList(), emptyList())
        target.swap(target.stage(snapshot), "draft-cursor", Long.MAX_VALUE, Long.MAX_VALUE)
        val draft = CustomerCapture.Draft(CustomerCapture.Form(customerName = "SP244 private draft marker"), null, null)
        val book = CustomerDrafts().save(draft).save(draft.copy(form = CustomerCapture.Form()))
        target.putLocalCache("local.customerdraft", "draft", book.json()!!, 1001, "draft")
        assertTrue(target.pending().isEmpty()) // not a submitted customer
        db.close(); db = EncryptedFieldDatabase.open(context)
        val reopened = store()
        reopened.swap(reopened.stage(snapshot), "new-cursor", Long.MAX_VALUE, Long.MAX_VALUE)
        assertEquals(2, CustomerDrafts.parse(reopened.localCache("local.customerdraft", "draft")!!.json).saved.size)
        assertNull(RoomFieldStore(db, scope.copy(account = "other")).localCache("local.customerdraft", "draft"))
        assertNull(RoomFieldStore(db, scope.copy(fingerprint = "other")).localCache("local.customerdraft", "draft"))
        val disk = context.getDatabasePath(PassphraseVault.DB_NAME).readBytes().toString(Charsets.ISO_8859_1)
        assertFalse(disk.contains("SP244 private draft marker"))
        Unit
    }

    @Test fun finalSaveAndDraftRemovalCommitOrRollBackTogether() = runBlocking {
        val target = store()
        val snapshot = ScopedSnapshot("{}", null, emptyList(), emptyList(), emptyList(), emptyList())
        target.swap(target.stage(snapshot), "draft-cursor", Long.MAX_VALUE, Long.MAX_VALUE)
        val draft = CustomerCapture.Draft(CustomerCapture.Form(), null, null)
        val book = CustomerDrafts().save(draft).save(draft)
        val original = book.json()!!
        target.putLocalCache("local.customerdraft", "draft", original, 1001, "draft")
        val intent = CensusRules.intent(scope, payload(), 1002)
        // Simulate failure updating the draft record AFTER enqueue: the intent/outbox must roll back too.
        assertThrows(org.json.JSONException::class.java) { runBlocking { target.enqueueCustomerCapture(intent, "", 1002) } }
        assertTrue(target.pending().isEmpty())
        assertNull(target.localCache(StoreLocationTag.ENTITY, "session"))
        assertEquals(original, target.localCache("local.customerdraft", "draft")!!.json)
        val remaining = book.open(book.saved.first().id).clear().json()
        val reports = target.enqueueCustomerCapture(intent, remaining, 1003)
        assertEquals("started", reports.single().status)
        db.close(); db = EncryptedFieldDatabase.open(context)
        assertEquals(intent.serializedOperation, store().pending().single { it.first.kind == CensusRules.KIND }.first.serializedOperation)
        val session = JSONObject(store().localCache(StoreLocationTag.ENTITY, "session")!!.json!!)
        assertEquals(JSONObject(intent.serializedOperation).getJSONObject("payload").getString("captureId"), session.getString("captureId"))
        assertTrue(StoreLocationTag.active(session, 1004))
        assertTrue(store().pending().any { it.first.kind == CustomerDraftSharing.KIND })
        assertEquals(listOf(book.saved.last().id), CustomerDrafts.parse(store().localCache("local.customerdraft", "draft")!!.json).saved.map { it.id })
        Unit
    }

    @Test fun savingAnotherCustomerSettlesThePriorAttemptAndRollbackPublishesNothing() = runBlocking {
        val target = store()
        val snapshot = ScopedSnapshot("{}", null, emptyList(), emptyList(), emptyList(), emptyList())
        target.swap(target.stage(snapshot), "location-cursor", Long.MAX_VALUE, Long.MAX_VALUE)
        val first = target.retailTransaction { StoreLocationAttempts.begin(target, "first-capture", null, null, 1000) }
        val before = target.localCache(StoreLocationTag.ENTITY, "session")!!.json
        val capture = CensusRules.intent(scope, CustomerCapture.payload(UUID.randomUUID().toString(),
            CustomerCapture.Form(registeredName = "Sample store", firstName = "Sample", lastName = "Owner"), null, 1001, null, null), 1001)
        assertThrows(org.json.JSONException::class.java) { runBlocking {
            target.enqueueCustomerCapture(capture, "", 1001)
        } }
        assertEquals(before, target.localCache(StoreLocationTag.ENTITY, "session")!!.json)
        assertTrue(target.history().isEmpty())
        val reports = target.enqueueCustomerCapture(capture, null, 1001)
        assertEquals(listOf("failed", "started"), reports.map { it.status })
        assertEquals(first.ref, reports.first().ref)
        assertEquals("replaced", reports.first().errorCode)
        assertNotEquals(first.ref, reports.last().ref)
        assertEquals(capture.serializedOperation, target.pending().single { it.first.kind == CensusRules.KIND }.first.serializedOperation)
        db.close(); db = EncryptedFieldDatabase.open(context)
        val reopened = store()
        val expired = reopened.retailTransaction {
            StoreLocationAttempts.advance(reopened, scope, null, 1001 + StoreLocationTag.WINDOW)
        }
        assertEquals("failed", expired.reports.single().status)
        assertEquals("no_fix", expired.reports.single().errorCode)
        assertEquals(reports.last().ref, expired.reports.single().ref)
        assertFalse(expired.active)
        assertTrue(reopened.retailTransaction {
            StoreLocationAttempts.advance(reopened, scope, null, 1002 + StoreLocationTag.WINDOW)
        }.reports.isEmpty())
        Unit
    }

    @Test fun pausedGpsSurvivesEncryptedReopenAndRetriesSameCustomerWithoutChangingQueuedBytes() = runBlocking {
        val target = store()
        target.swap(target.stage(ScopedSnapshot("{}", null, emptyList(), emptyList(), emptyList(), emptyList())),
            "paused-cursor", Long.MAX_VALUE, Long.MAX_VALUE)
        val capture = CensusRules.intent(scope, CustomerCapture.payload(UUID.randomUUID().toString(),
            CustomerCapture.Form(registeredName = "SP0407 sample store", firstName = "Sample", lastName = "Owner"), null, 1000, null, null), 1000)
        val first = target.enqueueCustomerCapture(capture, null, 1000).last().ref
        val before = target.history()
        val paused = target.retailTransaction { StoreLocationAttempts.pause(target, 1001, StoreLocationStart.START_BLOCKED, first) }
        assertEquals("start_blocked", paused.reports.single().errorCode)
        db.close(); db = EncryptedFieldDatabase.open(context)
        val reopened = store()
        val session = JSONObject(reopened.localCache(StoreLocationTag.ENTITY, "session")!!.json!!)
        assertEquals(StoreLocationTag.Status.START_BLOCKED, StoreLocationTag.status(session, capture.requestId, null, 1002))
        assertFalse(reopened.retailTransaction { StoreLocationAttempts.advance(reopened, scope, null, 1002) }.active)
        assertEquals(before, reopened.history())
        val retry = reopened.retailTransaction { StoreLocationAttempts.begin(reopened, capture.requestId, null, null, 1003) }
        assertTrue(retry.active); assertEquals(first, retry.ref); assertTrue(retry.reports.isEmpty())
        assertEquals(1000L, JSONObject(reopened.localCache(StoreLocationTag.ENTITY, "session")!!.json!!).getLong("startedAt"))
        val fix = payload().getJSONObject("location").put("fixTime", 1004)
        val kept = reopened.retailTransaction { StoreLocationAttempts.advance(reopened, scope, fix, 1004, first) }
        assertTrue(kept.queued); assertEquals("completed", kept.reports.single().status)
        assertEquals(capture.serializedOperation, reopened.intent(capture.requestId)!!.serializedOperation)
        val tag = reopened.history().single { it.first.kind == StoreLocationTag.KIND }.first
        assertEquals(capture.requestId, JSONObject(tag.serializedOperation).getJSONArray("dependsOn").getString(0))
        assertFalse(reopened.retailTransaction { StoreLocationAttempts.advance(reopened, scope, fix, 1005, first) }.queued)
        Unit
    }

    @Test fun draftsShareDurablyWithoutALeaseAndAuthorizationFailureRollsBackBothCopies() = runBlocking {
        val target = store()
        val snapshot = ScopedSnapshot("{}", null, emptyList(), emptyList(), emptyList(), emptyList())
        target.swap(target.stage(snapshot), "draft-cursor", 1, 1)
        val book = CustomerDrafts().save(CustomerCapture.Draft(CustomerCapture.Form(), null, null))
        target.saveCustomerDraftBook(book.json(), 1000)
        assertFalse(target.isLeaseValid(1000))
        val original = target.pending().single().first.serializedOperation
        assertEquals(CustomerDraftSharing.KIND, target.pending().single().first.kind)
        db.close(); db = EncryptedFieldDatabase.open(context)
        assertEquals(original, store().pending().single().first.serializedOperation)
        val next = book.save(CustomerCapture.Draft(CustomerCapture.Form(email = "unfinished@"), null, null)).json()
        var checks = 0
        assertThrows(IllegalStateException::class.java) { runBlocking {
            store().saveCustomerDraftBook(next, 900) { ++checks == 1 }
        } }
        assertEquals(book.json(), store().localCache("local.customerdraft", "draft")!!.json)
        assertEquals(1, store().pending().size)
        store().saveCustomerDraftBook(next, 900)
        assertEquals(2, store().pending().size)
        assertTrue(store().pending().last().first.createdAt > store().pending().first().first.createdAt)
        Unit
    }

    @Test fun automaticCheckpointDuringRefreshHoldSurvivesEncryptedReopenWithoutSendingOrReleasing() = runBlocking {
        val target = store()
        val snapshot = ScopedSnapshot("{}", null, emptyList(), emptyList(), emptyList(), emptyList())
        target.swap(target.stage(snapshot), "checkpoint-cursor", Long.MAX_VALUE, Long.MAX_VALUE)
        val earlier = CustomerDrafts().save(CustomerCapture.Draft(CustomerCapture.Form(registeredName = "Earlier sample"), null, null))
        target.saveCustomerDraftBook(earlier.json(), 1000)
        val originalOutbox = target.history()
        target.holdForReview()
        val photo = byteArrayOf(1, 2, 3)
        val latest = earlier.keep(CustomerCapture.Draft(CustomerCapture.Form(registeredName = "SP241 held sample", email = "unfinished@"), null, photo))
        target.saveCustomerDraftBook(latest.json(), 1001, retainWhileHeld = true)
        com.sunpride.field.ui.FieldFormDrafts.save(target, "remittance", "{\"amount\":\"12.\"}", 1002)
        db.close(); db = EncryptedFieldDatabase.open(context)
        val reopened = store()
        val retained = CustomerDrafts.parse(reopened.localCache("local.customerdraft", "draft")!!.json)
        assertEquals(latest.active!!.form, retained.active!!.form)
        assertArrayEquals(photo, retained.active!!.photo)
        assertEquals(earlier.saved, retained.saved)
        assertEquals("{\"amount\":\"12.\"}", reopened.localCache("local.formdraft", "remittance")!!.json)
        assertEquals(originalOutbox, reopened.history())
        assertTrue(reopened.isHeld()); assertFalse(reopened.isLeaseValid(1003)); assertNull(reopened.cursor())
        assertThrows(IllegalStateException::class.java) { runBlocking { reopened.saveCustomerDraftBook(earlier.json(), 1003) } }
        var checks = 0
        assertThrows(IllegalStateException::class.java) { runBlocking {
            reopened.saveCustomerDraftBook(earlier.json(), 1004, retainWhileHeld = true) { ++checks < 3 }
        } }
        assertEquals(latest.json(), reopened.localCache("local.customerdraft", "draft")!!.json)
        assertNull(RoomFieldStore(db, scope.copy(account = "another-sample")).localCache("local.customerdraft", "draft"))
        reopened.swap(reopened.stage(snapshot), "renewed-cursor", Long.MAX_VALUE, Long.MAX_VALUE, releaseHeld = true)
        assertEquals(latest.json(), reopened.localCache("local.customerdraft", "draft")!!.json)
        assertEquals(originalOutbox, reopened.history())
        assertFalse(context.getDatabasePath(PassphraseVault.DB_NAME).readBytes().toString(Charsets.ISO_8859_1).contains("SP241 held sample"))
        Unit
    }

    @Test fun refreshHoldKeepsPartialTypingAndLocalDraftWithoutGrantingRecordingAccess() = runBlocking {
        val target = store()
        val snapshot = ScopedSnapshot("{}", null, emptyList(), emptyList(), emptyList(), emptyList())
        target.swap(target.stage(snapshot), "before-refresh", Long.MAX_VALUE, Long.MAX_VALUE)
        target.holdForReview()
        val typed = CustomerCapture.Draft(CustomerCapture.Form(registeredName = "SP0350 retained store",
            firstName = "Ana", email = "unfinished@", details = mapOf("salesOfficeCode" to "123"),
            customFields = mapOf("answer" to "unfinished")), null, byteArrayOf(1, 2, 3))
        val active = CustomerDrafts(active = typed)
        target.saveCustomerDraftBook(active.json(), 1000, retainWhileHeld = true)
        assertTrue(target.isHeld()); assertNull(target.cursor()); assertFalse(target.isLeaseValid(1000))
        assertTrue(target.pending().isEmpty()) // automatic typing is local only
        db.close(); db = EncryptedFieldDatabase.open(context)
        val restored = CustomerDrafts.parse(store().localCache("local.customerdraft", "draft")!!.json).active!!
        assertEquals(typed.form, restored.form); assertArrayEquals(typed.photo, restored.photo)
        val saved = active.save(typed)
        store().saveCustomerDraftBook(saved.json(), 1001, retainWhileHeld = true)
        assertTrue(store().isHeld()); assertNull(store().cursor())
        assertTrue(store().pending().isEmpty()) // held retention never queues sharing
        assertThrows(IllegalStateException::class.java) { runBlocking {
            store().enqueue(CensusRules.intent(scope, payload(), 1002), 1002)
        } }
        assertNull(RoomFieldStore(db, scope.copy(account = "someone-else")).localCache("local.customerdraft", "draft"))
        val updated = saved.keep(typed.copy(form = typed.form.copy(firstName = "Changed")))
        assertThrows(IllegalStateException::class.java) { runBlocking {
            store().saveCustomerDraftBook(updated.json(), 1003, retainWhileHeld = true) { false }
        } }
        assertEquals(saved.json(), store().localCache("local.customerdraft", "draft")!!.json)
        Unit
    }

    @Test fun f011CaptureAndOutboxRollbackTogetherAtTheExistingStoreTransactionBoundary() = runBlocking {
        val store = store()
        val snapshot = ScopedSnapshot("{}", null, emptyList(), emptyList(), emptyList(), emptyList())
        store.swap(store.stage(snapshot), "census-cursor", Long.MAX_VALUE, Long.MAX_VALUE)
        assertNotNull(store.censusCacheGrant(scope,1000))
        assertNull(store.censusCacheGrant(scope.copy(fingerprint="another-scope"),1000))
        val intent = CensusRules.intent(scope, payload(), 1000)
        assertThrows(IllegalStateException::class.java) { runBlocking { store.enqueueWithCheckpoint(intent, 1000) { error("Injected failure") } } }
        assertTrue(store.pending().isEmpty()); assertNull(store.intent(intent.requestId))
        Unit
    }
}
