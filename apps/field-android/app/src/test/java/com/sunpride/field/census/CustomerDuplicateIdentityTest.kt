package com.sunpride.field.census

import com.sunpride.field.ui.customers.CustomerRecord
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.util.UUID

/** Synthetic identities through the real saved-draft and duplicate-check paths; no device or live service. */
class CustomerDuplicateIdentityTest {
    private fun id() = UUID.randomUUID().toString()
    private val root = id()
    private val outlet = id()
    private val other = id()
    private val draft = CustomerCapture.Draft(CustomerCapture.Form(registeredName = "Precheck Sari Store",
        mobileNo = "09171234567"), null, null)
    private val own = CustomerRecord(LocalCustomers.reference(root), "Precheck Sari Store", serverOutletId = outlet)
    private val neighbour = CustomerRecord(other, own.name)

    private fun reopened(): CustomerDrafts {
        val first = CustomerDrafts().queued(JSONObject().put("captureId", root), draft, false)
        val again = CustomerDrafts.parse(first.json()).open(first.saved.single().id)
        val second = again.queued(JSONObject().put("captureId", id()), draft, false)
        return CustomerDrafts.parse(second.json()).open(first.saved.single().id)
    }

    @Test fun reopenedDraftExcludesOriginalCaptureLocalAliasAndCanonicalCustomerButNotTheSameNamedNeighbour() {
        val book = reopened()
        val identity = CustomerDuplicateIdentity.forDraft(book.saved.single(), listOf(own, neighbour))
        assertEquals(root, identity.captureId)
        assertTrue(identity.matches(root))
        assertTrue(identity.matches(own.outletId))
        assertTrue(identity.matches(outlet))
        assertFalse(identity.matches(other))
        val query = DuplicateRules.Store("", own.name, "09171234567")
        val local = DuplicateRules.find(query, listOf(own, neighbour).filterNot { identity.matches(it.outletId) }
            .map { DuplicateRules.Store(it.outletId, it.name) })
        assertEquals(listOf(other), local.map { it.id })
        assertEquals(listOf("name"), local.single().reasons)
    }

    @Test fun downloadedDraftUsesItsExistingCustomerNotItsNewDraftOrCaptureId() {
        val entry = CustomerDrafts.Entry(id(), draft, existingCustomerId = outlet, expectedUpdatedAt = 123L)
        val identity = CustomerDuplicateIdentity.forDraft(entry, listOf(own, neighbour))
        assertNull(identity.captureId)
        assertTrue(identity.matches(outlet))
        assertTrue(identity.matches(own.outletId))
        assertFalse(identity.matches(other))
    }

    @Test fun unsentAndNewDraftsDoNotHideOtherCustomersSharingTheirNameOrPhone() {
        val fresh = CustomerDrafts().save(draft).saved.single()
        for (entry in listOf(null, fresh)) {
            val identity = CustomerDuplicateIdentity.forDraft(entry, listOf(own, neighbour))
            assertNull(identity.captureId)
            assertTrue(identity.outletIds.isEmpty())
            assertFalse(identity.matches(own.outletId))
            assertFalse(identity.matches(other))
        }
    }

    @Test fun backgroundSyncAcknowledgementExcludesSelfEvenBeforeTheScreenSnapshotRefreshes() {
        val book = reopened()
        val identity = CustomerDuplicateIdentity.forDraft(book.saved.single(), emptyList())
        val requested = mutableListOf<String>()
        var body: JSONObject? = null
        var includeNeighbour = false
        val places = CensusPlaces({ error("No address lookup") }, { path, sent ->
            assertEquals("/api/v1/masters/census/duplicate-check", path)
            body = sent
            JSONObject().put("candidates", org.json.JSONArray().apply {
                for (candidate in listOf(root, outlet) + if (includeNeighbour) listOf(other) else emptyList()) {
                    put(JSONObject().put("kind", if (candidate == root) "capture" else "outlet")
                        .put("id", candidate).put("name", own.name).put("address", "Same address")
                        .put("reasons", org.json.JSONArray().put("phone").put("name")).put("score", 120))
                }
            })
        }, { captureId -> requested += captureId; outlet })
        assertTrue((places.duplicateCheck(own.name, "09171234567", 10.3, 123.9, null, identity)
            as CensusPlaces.Result.Ok).value.isEmpty())
        assertEquals(root, body!!.getString("excludeCaptureId"))
        includeNeighbour = true
        val found = (places.duplicateCheck(own.name, "09171234567", 10.3, 123.9, null, identity)
            as CensusPlaces.Result.Ok).value
        assertEquals(listOf(other), found.map { it.id })
        assertEquals(listOf("phone", "name"), found.single().reasons)
        assertEquals(listOf(root, root), requested)
    }
}
