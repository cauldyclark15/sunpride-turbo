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

    @Test fun cachedMappingOpensWithoutCallingTheNetwork(): Unit = runBlocking {
        load { decisions(capture to "accepted") }
        val cached = MappingSaves.load(store, { true })
        assertTrue(cached.single().accepted == true)
        assertEquals(profile, cached.single().profileId)
    }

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

    private fun captured(payload: JSONObject, state: String, at: Long): Pair<IntentRow, OutboxRow> {
        val request = payload.getString("captureId")
        return IntentRow(identity.account, identity.deviceId, identity.fingerprint, request, request, CensusRules.KIND,
            JSONObject().put("payload", payload).toString(), at) to
            OutboxRow(identity.account, identity.deviceId, identity.fingerprint, request, at, state)
    }

    @Test fun savedDraftThenSubmissionCountsOneCustomerWhileWaitingAfterSyncAndAfterOfflineReopen(): Unit = runBlocking {
        val draft = com.sunpride.field.census.CustomerCapture.Draft(
            com.sunpride.field.census.CustomerCapture.Form(registeredName = "Precheck Sari Store"), null, null)
        val first = JSONObject().put("captureId", capture).put("name", "Earlier store name")
        val book = com.sunpride.field.census.CustomerDrafts().queued(first, draft, false)
        rows = listOf(captured(first, "done", 100L))
        assertEquals(MappingHome.Counts(1, 1), MappingHome.counts(load { decisions() }, 1000L))
        val reopened = com.sunpride.field.census.CustomerDrafts.parse(book.json()).open(book.saved.single().id)
        val sent = JSONObject().put("captureId", "revision-2").put("name", "Precheck Sari Store")
        reopened.queued(sent, draft, true)
        rows = rows + captured(sent, "pending", 200L)
        val originalHistory = rows.toList()
        val waiting = load { decisions() }
        assertEquals(1, waiting.size)
        assertEquals("Precheck Sari Store", waiting.single().name)
        assertEquals(capture, waiting.single().captureRequestId)
        assertEquals(2, waiting.single().revision)
        assertFalse(waiting.single().incomplete)
        assertEquals("Waiting to send", MappingHome.stateLabel(waiting.single()))
        assertEquals(MappingHome.Counts(1, 1), MappingHome.counts(waiting, 1000L))
        assertEquals(waiting, MappingHome.recent(waiting))
        assertEquals(waiting, MappingHome.waiting(waiting, ""))
        assertEquals(originalHistory, store.history()) // Projection never removes or rewrites immutable saves.
        rows = rows.map { (intent, outbox) -> intent to outbox.copy(state = "done") }
        val synced = load { decisions(capture to "accepted") }
        assertEquals(1, synced.size)
        assertEquals(profile, synced.single().profileId)
        assertEquals("Sent", MappingHome.stateLabel(synced.single()))
        assertEquals(true, synced.single().accepted)
        assertEquals(MappingHome.Counts(1, 1), MappingHome.counts(synced, 1000L))
        assertEquals(synced, load { throw java.io.IOException("Synthetic no connection") })
        assertEquals(2, store.history().size)
    }

    @Test fun sharedSaveAsDraftIsNotAnAddedCustomerAndSubmittingItAppearsExactlyOnce(): Unit = runBlocking {
        val draft = com.sunpride.field.census.CustomerCapture.Draft(
            com.sunpride.field.census.CustomerCapture.Form(registeredName = "Precheck Sari Store"), null, null)
        val saved = com.sunpride.field.census.CustomerDrafts().save(draft)
        val shared = com.sunpride.field.census.CustomerDraftSharing.changes(identity, null, saved.json(), 100L).single()
        rows = listOf(shared to OutboxRow(identity.account, identity.deviceId, identity.fingerprint, shared.requestId, 100L, "done"))
        assertTrue(load { error("Sharing a draft is not a submitted customer") }.isEmpty())
        val reopened = com.sunpride.field.census.CustomerDrafts.parse(saved.json()).open(saved.saved.single().id)
        val submitted = JSONObject().put("captureId", capture).put("name", "Precheck Sari Store")
        reopened.queued(submitted, draft, true)
        rows = rows + captured(submitted, "pending", 200L)
        assertEquals(MappingHome.Counts(1, 1), MappingHome.counts(load { error("Not sent yet") }, 1000L))
        rows = rows.map { (intent, outbox) -> intent to outbox.copy(state = "done") }
        val sent = load { decisions() }
        assertEquals(1, MappingHome.recent(sent).size)
        assertEquals(1, MappingHome.waiting(sent, "").size)
        assertEquals("Sent", MappingHome.stateLabel(sent.single()))
        assertEquals(MappingHome.Counts(1, 1), MappingHome.counts(sent, 1000L))
    }

    @Test fun latestRevisionWinsEvenWithEqualOrReorderedTimestampsAndSameNamedCustomersStaySeparate(): Unit = runBlocking {
        fun revision(id: String, version: Int, at: Long, state: String = "done") = captured(
            JSONObject().put("captureId", id).put("name", "Same named store")
                .put("customerCaptureRequestId", capture).put("customerDraftId", "draft-1").put("draftRevision", version), state, at)
        rows = listOf(revision("latest", 3, 200L, "pending"), revision("old", 1, 300L), revision("older", 2, 200L),
            row("another-customer", "Same named store", "done"))
        val saves = load { decisions() }
        assertEquals(2, saves.size)
        val current = saves.single { it.captureRequestId == capture }
        assertEquals(3, current.revision)
        assertFalse(current.sent)
        assertEquals(200L, current.savedAt)
        assertEquals(MappingHome.Counts(2, 2), MappingHome.counts(saves, 1000L))
        rows = listOf(revision("earlier-save", 3, 400L), revision("later-save", 3, 401L, "pending"))
        assertFalse(load { decisions() }.single().sent)
        assertEquals(401L, load { decisions() }.single().savedAt)
    }

    @Test fun recentFiveCustomersAreChosenAfterCollapsingAllTheirRevisions(): Unit = runBlocking {
        rows = (1..6).flatMap { customer -> (1..3).map { version -> captured(
            JSONObject().put("captureId", "customer-$customer-v$version").put("name", "Store $customer")
                .put("customerCaptureRequestId", "customer-$customer").put("customerDraftId", "draft-$customer")
                .put("draftRevision", version), "done", customer * 100L + version)
        } }.reversed()
        val saves = load { decisions() }
        assertEquals(MappingHome.Counts(6, 6), MappingHome.counts(saves, 1000L))
        assertEquals(listOf("Store 6", "Store 5", "Store 4", "Store 3", "Store 2"), MappingHome.recent(saves).map { it.name })
        assertTrue(saves.all { it.revision == 3 })
        assertEquals(18, store.history().size)
    }

    @Test fun legacyCaptureWithoutDraftMetadataAndItsNewRevisionStillCountOnce(): Unit = runBlocking {
        val revised = JSONObject().put("captureId", "revision-2").put("name", "Revised legacy store")
            .put("customerCaptureRequestId", capture).put("draftRevision", 1)
        rows = rows + captured(revised, "pending", 200L)
        val saves = load { decisions() }
        assertEquals(1, saves.size)
        assertEquals("Revised legacy store", saves.single().name)
        assertFalse(saves.single().sent)
    }

    @Test fun endedSessionCannotWriteDecisionsOrReturnOldSaves(): Unit = runBlocking {
        var current = true
        try {
            MappingSaves.load(store, { current }) { current = false; decisions(capture to "accepted") }
            fail("Ended request must not succeed")
        } catch (_: CancellationException) { }
        assertNull(store.localCache("local.storechanges", "decisions"))
    }

    @Test fun supersededHistoryReadCancelsBeforeDecisionsWithoutChangingSavedWork(): Unit = runBlocking {
        var current = true
        val original = store.history()
        val superseded = object : FieldStore by store {
            override suspend fun history() = original.also { current = false }
        }
        try {
            MappingSaves.load(superseded, { current }) { error("Retired reads must not fetch") }
            fail("Retired history read must cancel")
        } catch (_: CancellationException) { }
        assertEquals(original, store.history())
        assertNull(store.localCache("local.storechanges", "decisions"))
        assertEquals(1, MappingSaves.load(store, { true }).size)
    }

    @Test fun endedSessionBeforeReadCancelsWithoutFetchingOrReadingHistory(): Unit = runBlocking {
        val unread = object : FieldStore by store {
            override suspend fun history(): List<Pair<IntentRow, OutboxRow>> = error("Retired reads must not open history")
        }
        try {
            MappingSaves.load(unread, { false }) { error("Retired reads must not fetch") }
            fail("Ended session must cancel")
        } catch (_: CancellationException) { }
    }

    @Test fun sessionRetiredDuringCachedDecisionReadCannotReturnOldDecisions(): Unit = runBlocking {
        load { decisions(capture to "accepted") }
        var current = true
        val retired = object : FieldStore by store {
            override suspend fun localCache(entity: String, key: String) = store.localCache(entity, key).also { current = false }
        }
        try {
            MappingSaves.decisions(retired, { current })
            fail("Retired cached read must cancel")
        } catch (_: CancellationException) { }
        assertEquals(true, MappingSaves.load(store, { true }).single().accepted)
    }

    @Test fun sessionRetiredDuringSaveProjectionCannotReturnOldCustomers(): Unit = runBlocking {
        var current = true
        val retired = object : FieldStore by store {
            override suspend fun ack(requestId: String) = store.ack(requestId).also { current = false }
        }
        try {
            MappingSaves.load(retired, { current })
            fail("Retired projection must cancel")
        } catch (_: CancellationException) { }
        assertEquals(1, store.history().size)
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
