package com.sunpride.field.ui.truckstock

import androidx.test.platform.app.InstrumentationRegistry
import com.sunpride.field.storage.EncryptedFieldDatabase
import com.sunpride.field.storage.RoomFieldStore
import com.sunpride.field.storage.ScopedSnapshot
import com.sunpride.field.storage.StoreDatabase
import com.sunpride.field.storage.StoreScope
import com.sunpride.field.sync.DomainOutbox
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import java.util.UUID

/** Real encrypted Room boundary; invented partition and quantities, no network. */
class StockRequestStoreTest {
    private val context get() = InstrumentationRegistry.getInstrumentation().targetContext
    private lateinit var db: StoreDatabase
    private val partition = StoreScope("sample-stock-${UUID.randomUUID()}","sample-device","sample-scope")
    private val at = System.currentTimeMillis()
    private fun store() = RoomFieldStore(db,partition)
    private fun request(kind: String = StockRequests.OP) = DomainOutbox.intent(partition,kind,
        JSONObject().put("requestId",UUID.randomUUID().toString()),at=at)
    private suspend fun ready() {
        val target=store()
        target.swap(target.stage(ScopedSnapshot("{\"id\":\"sample-employee\"}",null,
            emptyList(),emptyList(),emptyList(),emptyList())),"sample-cursor",at-1,at+60_000)
    }
    @Before fun open() { db=EncryptedFieldDatabase.open(context) }
    @After fun close() { db.close() }

    @Test fun stockRequestHasNoOfflineTimeLimitAndSurvivesReopen() = runBlocking {
        ready()
        assertFalse(store().isLeaseValid(at))
        val row=request()
        // Long past both the visit lease and downloaded cache, with no replacement grant.
        val yearsLater=java.time.Instant.parse("2099-01-01T00:00:00Z").toEpochMilli()
        store().enqueueDomain(row,yearsLater) { true }
        db.close();db=EncryptedFieldDatabase.open(context)
        assertEquals(row.serializedOperation,store().history().single().first.serializedOperation)
        assertEquals("pending",store().pending().single().second.state)
        // Ordinary counts still use their existing recording checks, not the request exemption.
        assertThrows(IllegalStateException::class.java) { runBlocking {
            store().enqueueDomain(request("truckweek.capture"),yearsLater) { true }
        } }
        assertThrows(IllegalStateException::class.java) { runBlocking {
            store().enqueueDomain(request("truckweek.check"),yearsLater) { true }
        } }
        assertFalse(store().isLeaseValid(at))
        assertEquals(1,store().history().size)
        Unit
    }

    @Test fun heldUnverifiedAndWrongPartitionsCannotRecord() = runBlocking {
        assertThrows(IllegalStateException::class.java) { runBlocking {
            store().enqueueDomain(request(),at) { true }
        } }
        ready()
        assertThrows(IllegalArgumentException::class.java) { runBlocking {
            store().enqueueDomain(request().copy(scope="other-scope"),at) { true }
        } }
        store().holdForReview()
        assertThrows(IllegalStateException::class.java) { runBlocking {
            store().enqueueDomain(request(),at) { true }
        } }
        assertTrue(store().history().isEmpty())
        Unit
    }

    @Test fun authorityRetirementRollsBackIntentAndOutboxTogether() = runBlocking {
        ready()
        var checks=0
        assertThrows(IllegalStateException::class.java) { runBlocking {
            store().enqueueDomain(request(),at) { ++checks==1 }
        } }
        assertTrue(store().history().isEmpty())
        assertTrue(store().pending().isEmpty())
        Unit
    }
}
