package com.sunpride.field.ui.customers

import com.sunpride.field.census.CustomerCapture
import com.sunpride.field.census.CustomerDrafts
import com.sunpride.field.census.LocalCustomers
import com.sunpride.field.storage.*
import com.sunpride.field.support.FakeFieldStore
import kotlinx.coroutines.runBlocking
import com.sunpride.field.ui.mapping.MappingSave
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

/** Cross-issue SP-0300/SP-0301 fixtures, not live-account or physical-device evidence. */
class CustomerLifecycleFoldersTest {
    private val root = "589ddba0-1399-4f25-ac7a-363597427d46"
    private val profile = "b0599748-37c9-4b4f-87f8-ebae2a8c6486"
    private val expected = mapOf("draft" to CustomerFolder.DRAFTS, "prospect" to CustomerFolder.WAITING,
        "active" to CustomerFolder.APPROVED, "inactive" to CustomerFolder.APPROVED,
        "not_approved" to CustomerFolder.NOT_APPROVED)

    @Test fun downloadedLifecycleOverridesMisleadingCodesAndCompletenessForCountsAndLists() {
        val records = CustomerDirectory.build(expected.keys.map { state ->
            SnapshotItem(state, JSONObject().put("name", state).put("customerState", state)
                .put("code", if (state == "active") "PROV-old" else "SMP-001")
                .put("completeness", if (state in setOf("active", "not_approved")) "draft" else "complete").toString())
        }, emptyMap(), emptyList(), null, emptyMap(), emptyList(), emptyList())
        assertEquals(expected.keys, records.map { it.customerState }.toSet())
        val entries = CustomerFolders.build(records, emptyList(), CustomerDrafts())
        assertEquals(5, entries.size)
        expected.forEach { (state, folder) -> assertEquals(folder, entries.single { it.name == state }.folder) }
        assertEquals(listOf(1, 1, 2), CustomerFolder.primary.map { CustomerFolders.list(entries, it).size })
        assertEquals(listOf("not_approved"), CustomerFolders.list(entries, CustomerFolder.NOT_APPROVED).map { it.name })
        assertTrue(CustomerFolders.list(entries, CustomerFolder.APPROVED, "not approved").isEmpty())
    }

    @Test fun refreshedSaveLifecycleOverridesStaleSnapshotAndIncompleteCaptureWithoutDuplication() {
        expected.forEach { (state, folder) ->
            val record = CustomerRecord(LocalCustomers.reference(root), "Sample store", "PROV-old",
                draft = true, serverOutletId = profile, customerState = "draft")
            val save = MappingSave("Sample store", null, true, 100, profileId = profile,
                captureRequestId = root, incomplete = true, customerState = state)
            val entries = CustomerFolders.build(listOf(record), listOf(save), CustomerDrafts())
            assertEquals(state, 1, entries.size)
            assertEquals(state, folder, entries.single().folder)
        }
    }

    @Test fun rejectionCannotBecomePendingDraftOrApprovedFromLegacyDecisionOrDownloadedRecord() {
        val cases = listOf(
            emptyList<CustomerRecord>() to MappingSave("Rejected", null, true, 1, accepted = false, incomplete = true),
            listOf(CustomerRecord(profile, "Rejected", customerState = "not_approved")) to
                MappingSave("Rejected", null, true, 1, profileId = profile),
            listOf(CustomerRecord(profile, "Rejected", customerState = "not_approved")) to
                MappingSave("Rejected", null, true, 1, accepted = true, profileId = profile),
            listOf(CustomerRecord(profile, "Rejected", customerState = "active")) to
                MappingSave("Rejected", null, true, 1, accepted = false, profileId = profile))
        cases.forEach { (records, save) ->
            val entries = CustomerFolders.build(records, listOf(save), CustomerDrafts())
            assertEquals(1, entries.size)
            CustomerFolder.primary.forEach { assertTrue(CustomerFolders.list(entries, it).isEmpty()) }
            assertEquals(CustomerFolder.NOT_APPROVED, entries.single().folder)
        }
    }

    @Test fun recoveredExistingCustomerDraftSuppressesOldCaptureAndReopensWithoutLosingAnotherForm() {
        val form = CustomerCapture.Draft(CustomerCapture.Form(registeredName = "Recovered store"), null, null)
        val book = CustomerDrafts().save(form)
        val recovered = book.saved.single().copy(existingCustomerId = profile)
        val drafts = book.copy(saved = listOf(recovered)).keep(form.copy(form = form.form.copy(registeredName = "Still typing")))
        val entries = CustomerFolders.build(listOf(CustomerRecord(profile, "Old store", customerState = "draft")),
            listOf(MappingSave("Old store", null, true, 1, profileId = profile, captureRequestId = root, customerState = "draft")), drafts)
        assertEquals(2, entries.size)
        assertTrue(entries.all { it.folder == CustomerFolder.DRAFTS })
        val reopened = CustomerDrafts.parse(drafts.select(recovered.id).json())
        assertEquals(profile, reopened.saved.single { it.id == recovered.id }.existingCustomerId)
        assertEquals("Recovered store", reopened.active!!.form.registeredName)
        assertEquals(setOf("Recovered Store", "Still Typing"), reopened.saved.map { it.name }.toSet())
    }

    @Test fun canonicalLifecycleSurvivesLocalIdentityOverlayWithoutNeedingADecisionFetch(): Unit = runBlocking {
        val scope = StoreScope("sample-account", "sample-phone", "sample-scope")
        val cache = FakeFieldStore(scope)
        val payload = JSONObject().put("name", "Sample store").put("captureId", root).put("draftIncomplete", false)
            .put("customer", JSONObject().put("customerName", "Sample owner"))
        val intent = IntentRow(scope.account, scope.deviceId, scope.fingerprint, root, root, com.sunpride.field.census.CensusRules.KIND,
            JSONObject().put("payload", payload).toString(), 123L)
        val store = object : FieldStore by cache {
            override suspend fun history() = listOf(intent to OutboxRow(scope.account, scope.deviceId, scope.fingerprint, root, 123L, "done"))
            override suspend fun ack(requestId: String) = AckRow(scope.account, scope.deviceId, scope.fingerprint, root, profile, "[]", 123L)
        }
        expected.forEach { (state, folder) ->
            val canonical = SnapshotItem(profile, JSONObject().put("name", "Sample store").put("code", "SMP-001")
                .put("customerState", state).toString())
            val snapshots = LocalCustomers.outlets(store, listOf(canonical))
            assertEquals(1, snapshots.size)
            assertEquals(LocalCustomers.reference(root), snapshots.single().id)
            val records = CustomerDirectory.build(snapshots, emptyMap(), emptyList(), null, emptyMap(), emptyList(), emptyList())
            assertEquals(state, records.single().customerState)
            assertEquals(folder, CustomerFolders.build(records, emptyList(), CustomerDrafts()).single().folder)
        }
    }

    @Test fun legacySnapshotFallbackMatchesRecordConstructionAndNeverApprovesALocalCapture() {
        val records = listOf(
            CustomerRecord("office-draft", "Office draft", draft = true),
            CustomerRecord("provisional", "Provisional", outletCode = "PROV-01"),
            CustomerRecord(LocalCustomers.reference(root), "Local capture"),
            CustomerRecord("approved", "Approved"))
        val snapshots = records.map { record -> SnapshotItem(record.outletId, JSONObject()
            .put("name", record.name).put("code", record.outletCode)
            .put("completeness", if (record.draft) "draft" else "complete").toString()) }
        val downloaded = CustomerDirectory.build(snapshots, emptyMap(), emptyList(), null, emptyMap(), emptyList(), emptyList())
        assertEquals(listOf("draft", "prospect", "prospect", "active"), downloaded.map { it.customerState })
        assertEquals(records.map { it.customerState }, downloaded.map { it.customerState })
        assertEquals(listOf("Approved"), CustomerDirectory.approved(downloaded).map { it.name })
        val entries = CustomerFolders.build(downloaded, emptyList(), CustomerDrafts())
        assertEquals(listOf(2, 1, 1), CustomerFolder.primary.map { CustomerFolders.list(entries, it).size })
    }

    @Test fun unknownFutureLifecycleIsNotIncludedInAnyStatusCount() {
        val records = listOf(CustomerRecord("unknown", "Future customer", customerState = "future_state"))
        val saves = listOf(MappingSave("Future save", null, true, 1, customerState = "future_state"))
        assertTrue(CustomerFolders.build(records, saves, CustomerDrafts()).isEmpty())
        assertTrue(CustomerDirectory.approved(records).isEmpty())
    }

    @Test fun profileLabelsDistinguishRejectionFromInactiveAndPendingEvenOnLegacyResponses() {
        assertEquals("Not Approved", SubmittedCustomerEdits.stateLabel(JSONObject()
            .put("status", "inactive").put("enrolmentStatus", "rejected")))
        expected.keys.forEach { state ->
            val c = JSONObject().put("customerState", state).put("status", if (state == "inactive") "inactive" else "active")
            assertEquals(state == "prospect", SubmittedCustomerEdits.waiting(c))
            assertEquals(when (state) {
                "not_approved" -> "Not Approved"
                "draft" -> "Draft"
                "prospect" -> "Waiting for approval"
                "inactive" -> "Inactive"
                else -> "Active"
            }, SubmittedCustomerEdits.stateLabel(c))
        }
    }
}
