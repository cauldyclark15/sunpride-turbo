package com.sunpride.field.ui.truckstock

import com.sunpride.field.storage.StoreScope
import com.sunpride.field.sync.DomainOutbox
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class StockRequestsTest {
    @Test fun offlineRequestUsesExistingDomainOutboxWithStableDocumentAndQuantities() {
        val p=StockRequests.payload("request",0,"2026-12-14","truck",mapOf("p" to "12"),true)
        val row=DomainOutbox.intent(StoreScope("account","device","scope"),StockRequests.OP,p,"request",at=1000)
        val saved=JSONObject(row.serializedOperation)
        assertEquals(StockRequests.OP,row.kind);assertEquals("request",row.clientVisitId)
        assertEquals(12,saved.getJSONObject("payload").getJSONArray("lines").getJSONObject(0).getInt("requestedBase"))
        assertFalse(saved.toString().contains("planId"));assertTrue(DomainOutbox.isDomain(StockRequests.OP))
    }
    @Test fun rejectedRequestCanBeRevisedAndSubmittedWithExpectedRevision() {
        assertTrue("rejected" in StockRequests.editable);assertFalse("approved" in StockRequests.editable)
        val p=StockRequests.payload("request",2,"2026-12-14","truck",mapOf("p" to "10"),true)
        assertEquals(2,p.getInt("expectedRevision"));assertTrue(p.getBoolean("submit"))
    }
    @Test fun notificationAndBadgeKeysChangeOncePerDecision() {
        val approved=JSONObject().put("id","r").put("revision",4).put("status","approved")
        val rejected=JSONObject().put("id","r").put("revision",2).put("status","rejected")
        assertEquals("r:4",StockRequests.decisionKey(approved));assertEquals(1,StockRequests.unread(listOf(approved),setOf("r:2")))
        assertEquals(0,StockRequests.unread(listOf(approved),setOf("r:4")))
        assertEquals("r:2",StockRequests.decisionKey(rejected))
        assertNull(StockRequests.decisionKey(JSONObject().put("status","submitted")))
    }
    @Test fun quantitiesRejectNegativeFractionalAndEmptyRequests() {
        for(q in listOf("-1","1.5","100000001",""))assertTrue(runCatching { StockRequests.payload("r",0,"2026-12-14","truck",mapOf("p" to q),true) }.isFailure)
    }
}
