package com.sunpride.field.ui

import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.File

class FieldFormDraftsTest {
    @Test fun refreshHoldDoesNotDiscardUnfinishedFieldsOrAuthorizeATransaction() = runBlocking {
        val scope = com.sunpride.field.storage.StoreScope("sample-account", "sample-device", "sample-scope")
        val store = com.sunpride.field.support.FakeFieldStore(scope)
        val snapshot = com.sunpride.field.storage.ScopedSnapshot("{}", null, emptyList(), emptyList(), emptyList(), emptyList())
        store.swap(store.stage(snapshot), "verified-cursor", Long.MAX_VALUE, Long.MAX_VALUE)
        store.holdForReview() // the actual sync recovery holds before downloading; signal may disappear here
        val value = JSONObject().put("amount", "12.").put("note", "unfinished sample")
        FieldFormDrafts.save(store, "remittance", value.toString(), 1000)
        assertEquals(value.toString(), store.localCache(FieldFormDrafts.ENTITY, "remittance")!!.json)
        assertTrue(store.isHeld())
        assertFalse(store.isLeaseValid(1001))
        assertNull(store.cursor())
        assertTrue(store.pending().isEmpty())
        assertTrue(store.history().isEmpty())
        Unit
    }

    @Test fun unfinishedFormsRoundTripThroughDiskWithoutPostingAnyDomainOperation() = runBlocking {
        val folder=File(System.getenv("TMPDIR") ?: System.getProperty("java.io.tmpdir"))
        for (kind in listOf("visit","order","activity","photo","remittance","customer-edit","collector")) {
            val file=File.createTempFile("sp241-$kind-",".json",folder)
            try {
                file.delete()
                val state=FormDraftState({if(file.exists())file.readText() else null},{if(it==null)file.delete() else file.writeText(it)})
                state.load { fail("A new form has no saved answer") }
                val incomplete=JSONObject().put("amount","12.").put("person","").put("choice","")
                    .put("photo",JSONObject.NULL).put("unknownOption","Typed place")
                state.save(incomplete)
                assertTrue(state.message!!.startsWith("Draft saved"))
                var restored:JSONObject?=null
                val reopened=FormDraftState({file.readText()},{if(it==null)file.delete() else file.writeText(it)})
                reopened.load { restored=it }
                val fields=incomplete.keys().asSequence().toList()
                assertEquals(fields.toSet(),restored!!.keys().asSequence().toSet())
                fields.forEach { assertEquals(incomplete.opt(it),restored!!.opt(it)) }
                reopened.clear();assertFalse(file.exists())
            } finally { file.delete() }
        }
        Unit
    }
    @Test fun failedWritesRetainThePreviousDraftAndDoNotClaimSuccess() = runBlocking {
        var disk:String?=null;var failWrite=false
        val state=FormDraftState({disk},{if(failWrite)error("storage unavailable") else disk=it})
        state.load {}
        state.save(JSONObject().put("text","first"));val before=disk
        failWrite=true
        state.save(JSONObject().put("text","second"))
        assertEquals(before,disk);assertTrue(state.message!!.startsWith("Draft not saved"))
        failWrite=false;state.save(JSONObject().put("text","second"))
        assertEquals("second",JSONObject(disk!!).getString("text"))
        Unit
    }
    @Test fun snapshotFailureDoesNotEscapeTheSaveButtonOrOverwriteAnEarlierDraft() = runBlocking {
        var disk: String? = "{\"note\":\"previous sample\"}"
        val previous = disk
        val state = FormDraftState({ disk }, { disk = it })
        state.load {}
        state.save { throw java.io.IOException("Sample photo is temporarily unreadable") }
        assertEquals(previous, disk)
        assertFalse(state.busy)
        assertTrue(state.message!!.startsWith("Draft not saved"))
        state.save { JSONObject().put("note", "retry sample") }
        assertEquals("retry sample", JSONObject(disk!!).getString("note"))
        Unit
    }

    @Test fun snapshotCancellationStillCancelsWithoutClaimingASave() = runBlocking {
        var writes = 0
        val state = FormDraftState({ null }, { writes++ })
        state.load {}
        assertThrows(kotlinx.coroutines.CancellationException::class.java) { runBlocking {
            state.save { throw kotlinx.coroutines.CancellationException("Sample screen closed") }
        } }
        assertFalse(state.busy)
        assertNull(state.message)
        assertEquals(0, writes)
        Unit
    }

    @Test fun unreadableOrCorruptStorageCannotBeOverwrittenAsAnEmptyForm() = runBlocking {
        var writes=0
        val state=FormDraftState({"broken"},{writes++})
        state.load {};assertFalse(state.loaded)
        state.save(JSONObject());assertEquals(0,writes)
        assertThrows(IllegalArgumentException::class.java) { FieldFormDrafts.encode(JSONObject().put("photo","x".repeat(FieldFormDrafts.MAX_BYTES+1))) }
        Unit
    }
}
