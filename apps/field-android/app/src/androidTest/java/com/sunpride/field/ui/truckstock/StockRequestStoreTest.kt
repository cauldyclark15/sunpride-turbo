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

    @Test fun stockRequestUsesItsOwnPermissionAfterVisitDayCloseAndSurvivesReopen() = runBlocking {
        ready()
        assertFalse(store().isLeaseValid(at))
        val row=request()
        store().enqueueDomain(row,at,at+60_000) { true }
        db.close();db=EncryptedFieldDatabase.open(context)
        assertEquals(row.serializedOperation,store().history().single().first.serializedOperation)
        assertEquals("pending",store().pending().single().second.state)
        // Neither an ordinary count nor a request lacking its independent grant gets an exemption.
        assertThrows(IllegalStateException::class.java) { runBlocking {
            store().enqueueDomain(request("truckweek.capture"),at) { true }
        } }
        assertThrows(IllegalStateException::class.java) { runBlocking {
            store().enqueueDomain(request(),at) { true }
        } }
        assertFalse(store().isLeaseValid(at))
        assertEquals(1,store().history().size)
        Unit
    }

    @Test fun expiredHeldUnverifiedAndOtherFormPermissionsCannotRecord() = runBlocking {
        assertThrows(IllegalStateException::class.java) { runBlocking {
            store().enqueueDomain(request(),at,at+60_000) { true }
        } }
        ready()
        assertThrows(IllegalStateException::class.java) { runBlocking {
            store().enqueueDomain(request(),at,at) { true }
        } }
        assertThrows(IllegalArgumentException::class.java) { runBlocking {
            store().enqueueDomain(request("truckweek.check"),at,at+60_000) { true }
        } }
        store().holdForReview()
        assertThrows(IllegalStateException::class.java) { runBlocking {
            store().enqueueDomain(request(),at,at+60_000) { true }
        } }
        assertTrue(store().history().isEmpty())
        Unit
    }

    @Test fun authorityRetirementRollsBackIntentAndOutboxTogether() = runBlocking {
        ready()
        var checks=0
        assertThrows(IllegalStateException::class.java) { runBlocking {
            store().enqueueDomain(request(),at,at+60_000) { ++checks==1 }
        } }
        assertTrue(store().history().isEmpty())
        assertTrue(store().pending().isEmpty())
        Unit
    }
}
