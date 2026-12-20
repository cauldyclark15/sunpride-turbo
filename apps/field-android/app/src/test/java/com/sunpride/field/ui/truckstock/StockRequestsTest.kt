package com.sunpride.field.ui.truckstock

import com.sunpride.field.storage.StoreScope
import com.sunpride.field.sync.DomainOutbox
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class StockRequestsTest {
    @Test fun twoSectionsShareOneImmutableOutboxAndPermitPulloutOnly() {
        val p = StockRequests.payload("request",2,"2026-12-14","truck",mapOf("p" to "10"),true,mapOf("p" to "3")," SAMPLE remaining stock ")
        val row = DomainOutbox.intent(StoreScope("a","d","s"),StockRequests.OP,p,"request",at=1)
        val wire = JSONObject(row.serializedOperation).getJSONObject("payload")
        assertEquals(10,wire.getJSONArray("lines").getJSONObject(0).getInt("requestedBase"))
        assertEquals(3,wire.getJSONArray("pullout").getJSONObject(0).getInt("quantityBase"))
        assertEquals("SAMPLE remaining stock",wire.getString("notes"))
        val only = StockRequests.payload("r",0,"2026-12-14","truck",emptyMap(),true,mapOf("p" to "2"))
        assertEquals(0,only.getJSONArray("lines").length())
        for (q in listOf("-1","1.5","100000001","abc")) assertTrue(runCatching { StockRequests.payload("r",0,"2026-12-14","truck",mapOf("p" to "10"),true,mapOf("p" to q)) }.isFailure)
    }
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
    @Test fun newRequestUsesCurrentWeekEvenWhenItsDownloadedListsAreOld() {
        for(day in listOf("2026-12-21","2026-12-23","2026-12-27"))
            assertEquals("2026-12-21",StockRequests.weekStart(java.time.LocalDate.parse(day)))
        assertEquals("2098-12-29",StockRequests.weekStart(java.time.LocalDate.parse("2099-01-01")))
    }
    @Test fun notificationAndBadgeKeysChangeOncePerDecision() {
        val approved=JSONObject().put("id","r").put("revision",4).put("status","approved")
        val rejected=JSONObject().put("id","r").put("revision",2).put("status","rejected")
        assertEquals("r:4",StockRequests.decisionKey(approved));assertEquals(1,StockRequests.unread(listOf(approved),setOf("r:2")))
        assertEquals(0,StockRequests.unread(listOf(approved),setOf("r:4")))
        assertEquals("r:2",StockRequests.decisionKey(rejected))
        assertNull(StockRequests.decisionKey(JSONObject().put("status","submitted")))
    }
    @Test fun concurrentScreenBadgeAndSyncProjectionReadsDoNotRetireEachOther() {
        val pool=java.util.concurrent.Executors.newFixedThreadPool(2)
        val entered=java.util.concurrent.CountDownLatch(1)
        val release=java.util.concurrent.CountDownLatch(1)
        val secondEntered=java.util.concurrent.CountDownLatch(1)
        val grants=java.util.concurrent.ConcurrentHashMap<String,String>()
        fun grant()=com.sunpride.field.auth.ProjectionGrant("sample", "forms:truckweek", grants::get,
            {key,value->grants[key]=value;true}).also{it.begin(StockRequests.CACHE_KEY)}
        val packet=StockRequests.withProjection{checkNotNull(grant().wrap("sample stock request"))}
        try {
            val first=pool.submit<String> { StockRequests.withProjection {
                val ticket=grant()
                entered.countDown()
                check(release.await(5,java.util.concurrent.TimeUnit.SECONDS))
                checkNotNull(ticket.read(packet))
            } }
            assertTrue(entered.await(5,java.util.concurrent.TimeUnit.SECONDS))
            val second=pool.submit<String> { StockRequests.withProjection {
                val ticket=grant();secondEntered.countDown();checkNotNull(ticket.read(packet))
            } }
            assertFalse(secondEntered.await(100,java.util.concurrent.TimeUnit.MILLISECONDS))
            release.countDown()
            assertEquals("sample stock request",first.get(5,java.util.concurrent.TimeUnit.SECONDS))
            assertEquals("sample stock request",second.get(5,java.util.concurrent.TimeUnit.SECONDS))
        } finally { release.countDown();pool.shutdownNow() }
    }
    @Test fun quantitiesRejectNegativeFractionalAndEmptyRequests() {
        for(q in listOf("-1","1.5","100000001",""))assertTrue(runCatching { StockRequests.payload("r",0,"2026-12-14","truck",mapOf("p" to q),true) }.isFailure)
    }
}
