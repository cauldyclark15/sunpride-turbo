package com.sunpride.field.ui.mapping

import com.sunpride.field.census.CensusRules
import com.sunpride.field.storage.AckRow
import com.sunpride.field.storage.FieldStore
import com.sunpride.field.storage.IntentRow
import com.sunpride.field.storage.OutboxRow
import com.sunpride.field.storage.StoreScope
import com.sunpride.field.support.FakeFieldStore
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

/** Real mapping projection and cache code; transport/history are small, synthetic fixtures, not a phone proof. */
class MappingSavesTest {
    private val identity = StoreScope("sample-account", "sample-phone", "sample-scope")
    private val capture = "589ddba0-1399-4f25-ac7a-363597427d46"
    private val profile = "b0599748-37c9-4b4f-87f8-ebae2a8c6486"
    private val cache = FakeFieldStore(identity)
    private var rows = listOf(row(capture, "Sample approved store", "done"))
    private val store = object : FieldStore by cache {
        override suspend fun history() = rows
        override suspend fun ack(requestId: String) = if (requestId == capture)
            AckRow(identity.account, identity.deviceId, identity.fingerprint, requestId, profile, "[]", 123L) else null
    }

    private fun row(id: String, name: String, state: String, change: Boolean = false): Pair<IntentRow, OutboxRow> {
        val payload = JSONObject().put("captureId", id).put("name", name)
            .put("customer", JSONObject().put("registeredName", name).put("customerName", "Sample owner"))
        if (change) payload.put("targetOutletId", profile).put("kind", "change")
        return IntentRow(identity.account, identity.deviceId, identity.fingerprint, id, id, CensusRules.KIND,
            JSONObject().put("payload", payload).toString(), 123L) to
            OutboxRow(identity.account, identity.deviceId, identity.fingerprint, id, 123L, state)
    }

    private fun decisions(vararg values: Pair<String, String>) = JSONObject().put("items", JSONArray())
        .put("customers", JSONArray().apply { values.forEach { (id, decision) ->
            put(JSONObject().put("captureId", id).put("decision", decision).put("code", "SAMPLE-001"))
        } })

    private suspend fun load(fetch: () -> JSONObject) = MappingSaves.load(store, { true }, fetch)

    @Test fun approvedCustomerLeavesWaitingWithoutOpeningSavedCustomersOrEditStore(): Unit = runBlocking {
        var requests = 0
        val saves = load { requests++; decisions(capture to "accepted") }
        assertEquals(1, requests)
        assertTrue(MappingHome.waiting(saves, "").isEmpty())
        assertEquals(1, saves.size) // History and Home totals are retained, not deleted to hide the symptom.
        assertEquals("Sample approved store", saves.single().name)
        assertEquals("Sample owner", saves.single().owner)
        assertEquals(profile, saves.single().profileId)
        assertEquals(MappingHome.Counts(1, 1), MappingHome.counts(saves, 123L))
        assertTrue(saves.single().sent)
    }

    @Test fun nextRefreshReplacesStalePendingResultAndOfflineReopenKeepsApproval(): Unit = runBlocking {
        assertEquals(1, MappingHome.waiting(load { decisions() }, "").size)
        assertTrue(MappingHome.waiting(load { decisions(capture to "accepted") }, "").isEmpty())
        val offline = load { throw java.io.IOException("Synthetic no connection") }
        assertTrue(MappingHome.waiting(offline, "").isEmpty())
        assertEquals(true, offline.single().accepted)
        assertEquals(1, (store.history()).size)
    }

    @Test fun pendingUnsentAndRejectedCustomersRemainAndStoreEditsAreNotNewCustomers(): Unit = runBlocking {
        rows = rows + row("pending", "Pending store", "done") + row("unsent", "Unsent store", "pending") +
            row("rejected", "Rejected store", "done") + row("edit", "Store edit", "done", change = true)
        val saves = load { decisions(capture to "accepted", "rejected" to "rejected") }
        assertEquals(4, saves.size)
        val waiting = MappingHome.waiting(saves, "")
        assertEquals(setOf("Pending store", "Unsent store"), waiting.map { it.name }.toSet())
        assertEquals(listOf("Rejected store"), MappingHome.notApproved(saves, "").map { it.name })
        assertEquals("Waiting for approval", MappingHome.waitingLabel(waiting.single { it.name == "Pending store" }))
        assertEquals("Waiting to send", MappingHome.waitingLabel(waiting.single { it.name == "Unsent store" }))
        assertEquals("Not approved", MappingHome.waitingLabel(MappingHome.notApproved(saves, "").single()))
    }

    @Test fun missingLocationStateStaysOutOfProspectsAcrossOfflineReopen(): Unit = runBlocking {
        val states = decisions().put("customerStates", JSONArray().put(JSONObject().put("captureId", capture).put("customerState", "draft")))
        val saves = load { states }
        assertTrue(MappingHome.waiting(saves, "").isEmpty())
        assertEquals("draft", saves.single().customerState)
        val offline = load { throw java.io.IOException("Synthetic no connection") }
        assertTrue(MappingHome.waiting(offline, "").isEmpty())
        assertEquals("draft", offline.single().customerState)
        assertEquals(1, store.history().size)

    }

    @Test fun noConnectionBeforeDecisionDoesNotInventAnApproval(): Unit = runBlocking {
        val saves = load { throw java.io.IOException("Synthetic no connection") }
        assertEquals(1, MappingHome.waiting(saves, "").size)
        assertNull(saves.single().accepted)
    }

    @Test fun unsentOnlyAndEmptyHistoryNeedNoNetwork(): Unit = runBlocking {
        rows = listOf(row("unsent", "Unsent store", "pending"))
        assertEquals(1, load { error("Must not fetch before submission") }.size)
        rows = emptyList()
        assertTrue(load { error("Must not fetch an empty history") }.isEmpty())
    }

    @Test fun customerFoldersKeepCaptureIdentityAndUseOnlyMatchingCompletionRevisions(): Unit = runBlocking {
        val (intent, outbox) = row("revision-2", "Revised store", "done")
        val operation = JSONObject(intent.serializedOperation)
        operation.getJSONObject("payload").put("customerCaptureRequestId", capture).put("customerDraftId", "draft-1")
            .put("draftRevision", 2).put("draftIncomplete", true)
        rows = listOf(intent.copy(serializedOperation = operation.toString()) to outbox)
        suspend fun state(revision: Int) = cache.putLocalCache("local.customerdraft", "states", JSONArray().put(
            JSONObject().put("draftId", "draft-1").put("revision", revision).put("approvalRequested", true)
                .put("completeness", "complete")).toString(), 123L, "states")
        state(1)
        assertTrue(load { decisions() }.single().incomplete)
        state(2)
        val waiting = load { decisions() }.single()
        assertFalse(waiting.incomplete)
        assertEquals(capture, waiting.captureRequestId)
        assertEquals(profile, waiting.profileId) // Resolve the root acknowledgement, not the later revision UUID.
        assertEquals(2, waiting.revision)
        val approved = load { decisions(capture to "accepted") }.single()
        assertEquals(true, approved.accepted)
        assertEquals(approved, load { throw java.io.IOException("Synthetic no connection") }.single())
    }

    @Test fun lifecycleUsesRootCaptureIdentityAndRetainsRefusalAcrossOfflineReopen(): Unit = runBlocking {
        val (intent, outbox) = row("revision-2", "Revised store", "done")
        val operation = JSONObject(intent.serializedOperation)
        operation.getJSONObject("payload").put("customerCaptureRequestId", capture).put("draftIncomplete", true)
        rows = listOf(intent.copy(serializedOperation = operation.toString()) to outbox)
        fun response(state: String) = decisions().put("customerStates", JSONArray().put(
            JSONObject().put("captureId", capture).put("customerState", state)))
        val rejected = load { response("not_approved") }
        assertEquals("not_approved", rejected.single().customerState)
        assertEquals(profile, rejected.single().profileId)
        assertTrue(MappingHome.waiting(rejected, "").isEmpty())
        assertEquals(rejected, MappingHome.notApproved(rejected, ""))
        assertEquals(rejected, load { throw java.io.IOException("Synthetic no connection") })
        val draft = load { response("draft") }
        assertTrue(MappingHome.waiting(draft, "").isEmpty())
        val pending = load { response("prospect") }
        assertEquals(pending, MappingHome.waiting(pending, "")) // Lifecycle beats old incomplete capture flags.
        val approved = load { response("active") }
        assertTrue(MappingHome.waiting(approved, "").isEmpty())
        assertTrue(MappingHome.notApproved(approved, "").isEmpty())
        assertEquals("active", approved.single().customerState)
    }

    @Test fun endedSessionCannotWriteDecisionsOrReturnOldSaves(): Unit = runBlocking {
        var current = true
        try {
            MappingSaves.load(store, { current }) { current = false; decisions(capture to "accepted") }
            fail("Ended request must not succeed")
        } catch (_: IllegalStateException) { }
        assertNull(store.localCache("local.storechanges", "decisions"))
    }

    @Test fun cancellationIsNotTreatedAsAnOfflineCacheRead(): Unit = runBlocking {
        load { decisions(capture to "accepted") }
        try {
            load { throw CancellationException("Synthetic cancellation") }
            fail("Cancellation must propagate")
        } catch (_: CancellationException) { }
        assertEquals(true, CensusRules.customerDecisions(JSONObject(store.localCache("local.storechanges", "decisions")!!.json!!))[capture]?.accepted)
    }
}
