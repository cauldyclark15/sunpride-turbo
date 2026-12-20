package com.sunpride.field.sell.sync

import com.sunpride.field.sell.data.SyncStatus
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SyncHealthTest {
    private fun op(id: String, kind: String, status: String, at: Long, payload: String = "{}") =
        OutboxFacts(id, kind, status, at, """{"kind":"$kind","clientRequestId":"$id","payload":$payload}""", if (status == "rejected") "invalid_request" else null)

    @Test fun officeStateComesFromTheOutboxStatusOnly() {
        assertEquals(OfficeState.PHONE_ONLY, SyncHealth.office("parked", false))
        assertEquals(OfficeState.PHONE_ONLY, SyncHealth.office("parked", true))
        assertEquals(OfficeState.WAITING, SyncHealth.office("pending", false))
        assertEquals(OfficeState.SENDING, SyncHealth.office("sending", false))
        assertEquals(OfficeState.PAUSED, SyncHealth.office("pending", true))
        assertEquals(OfficeState.PAUSED, SyncHealth.office("sending", true))
        assertEquals(OfficeState.RECEIVED, SyncHealth.office("done", true))
        assertEquals(OfficeState.WITH_OFFICE, SyncHealth.office("rejected", false))
        assertEquals(OfficeState.WITH_OFFICE, SyncHealth.office("conflict", false))
    }

    @Test fun officeDeliveryIsTheFinalState() {
        listOf("sale.record", "sale.void", "return.record", "cash.reconcile", "load.confirm", "truck.damage").forEach {
            assertEquals(OfficeState.RECEIVED, SyncHealth.items(listOf(op("x", it, "done", 1)),false).single().office)
        }
        assertTrue(SyncItem::class.java.declaredFields.none { it.name.contains("sap",ignoreCase=true) })
    }

    @Test fun itemsAreNewestFirstWithReferencesAndBounded() {
        val rows = listOf(
            op("a", "load.confirm", "done", 1),
            op("b", "trip.start", "done", 2),
            op("c", "sale.record", "parked", 3, """{"receiptNumber":"TRIP-1-0001"}"""),
            op("d", "return.record", "parked", 3, """{"returnNumber":"TRIP-1-0002"}"""),
            op("e", "truck.damage", "rejected", 4),
        )
        val items = SyncHealth.items(rows, held = false)
        assertEquals(listOf("e", "c", "d", "b", "a"), items.map { it.clientRequestId })
        assertEquals("TRIP-1-0001", items[1].reference)
        assertEquals("TRIP-1-0002", items[2].reference)
        assertEquals("Customer return", items[2].title)
        assertEquals(OfficeState.WITH_OFFICE, items[0].office)
        assertEquals(OfficeState.RECEIVED, items[3].office)
        assertEquals(2, SyncHealth.items(rows, false, limit = 2).size)
        // A malformed operation never breaks the screen; it just has no reference.
        assertEquals(null, SyncHealth.items(listOf(OutboxFacts("x", "sale.record", "parked", 1, "not json")), false).single().reference)
    }

    @Test fun pausedWorkCountsAsWaitingToSend() {
        val s = SyncStatus(held = 2, received = 1)
        assertEquals(2, SyncHealth.onPhoneOnly(s))
        assertEquals("Waiting to send (2)", SyncHealth.line(s))
        assertFalse(SyncHealth.footer(SyncStatus(), "Not yet").contains("saved on this phone"))
    }

    @Test fun refusedWorkNeverSaysAllSent() {
        assertEquals("Check work (1)",SyncHealth.line(SyncStatus(review=1,received=2)))
        assertEquals("Check work",SyncHealth.office("rejected",false).label)
    }

    @Test fun healthCodesBecomePlainWordsAndUnknownCodesAreNotEchoed() {
        assertEquals("Update the app to send your work", SyncHealth.healthLabel("update_required"))
        assertEquals(null, SyncHealth.healthLabel("weird_server_text"))
    }
}
