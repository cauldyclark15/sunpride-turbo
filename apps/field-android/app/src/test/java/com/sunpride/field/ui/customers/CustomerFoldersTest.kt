package com.sunpride.field.ui.customers

import com.sunpride.field.census.CustomerCapture
import com.sunpride.field.census.CustomerDrafts
import com.sunpride.field.census.LocalCustomers
import com.sunpride.field.ui.FieldNav
import com.sunpride.field.ui.FieldTab
import com.sunpride.field.ui.mapping.MappingSave
import org.junit.Assert.*
import org.junit.Test

/** Small synthetic projection fixtures, not a phone or live-account proof. */
class CustomerFoldersTest {
    private val root = "589ddba0-1399-4f25-ac7a-363597427d46"
    private val profile = "b0599748-37c9-4b4f-87f8-ebae2a8c6486"
    private fun draft(name: String) = CustomerCapture.Draft(CustomerCapture.Form(registeredName = name), null, null)
    private fun save(name: String = "Waiting store", approved: Boolean? = null) =
        MappingSave(name, "Lahug", true, 100, accepted = approved, profileId = profile, captureRequestId = root)

    @Test fun foldersAreExactlyTheThreeRequestedChoicesAndEmptyCountsAreZero() {
        assertEquals(listOf("Waiting for Approval", "Drafts", "Approved"), CustomerFolder.primary.map { it.label })
        val entries = CustomerFolders.build(emptyList(), emptyList(), CustomerDrafts())
        CustomerFolder.entries.forEach { assertEquals(0, CustomerFolders.list(entries, it).size) }
    }

    @Test fun mixedCustomersAreExclusiveAndFolderCountsMatchUnfilteredLists() {
        val book = CustomerDrafts().save(draft("Draft store"))
        val entries = CustomerFolders.build(listOf(CustomerRecord("approved", "Approved store", "SMP-001")), listOf(save()), book)
        assertEquals(3, entries.size)
        assertEquals(listOf("Waiting store"), CustomerFolders.list(entries, CustomerFolder.WAITING).map { it.name })
        assertEquals(listOf("Draft Store"), CustomerFolders.list(entries, CustomerFolder.DRAFTS).map { it.name })
        assertEquals(listOf("Approved store"), CustomerFolders.list(entries, CustomerFolder.APPROVED).map { it.name })
        assertEquals(3, entries.map { it.key }.distinct().size)
    }

    @Test fun approvalMovesTheSameCustomerAndNeverLosesItBeforeCanonicalDownload() {
        val pending = CustomerFolders.build(emptyList(), listOf(save()), CustomerDrafts())
        val approved = CustomerFolders.build(emptyList(), listOf(save(approved = true)), CustomerDrafts())
        assertEquals(1, CustomerFolders.list(pending, CustomerFolder.WAITING).size)
        assertTrue(CustomerFolders.list(approved, CustomerFolder.WAITING).isEmpty())
        assertEquals("Waiting store", CustomerFolders.list(approved, CustomerFolder.APPROVED).single().name)
    }

    @Test fun revisionsAndDownloadedAliasesCountOneCustomerNotEverySave() {
        val record = CustomerRecord(LocalCustomers.reference(root), "Latest store", serverOutletId = profile)
        val entries = CustomerFolders.build(listOf(record), listOf(save().copy(incomplete = true, revision = 1),
            save("Latest store", true).copy(revision = 2)), CustomerDrafts())
        assertEquals(1, entries.size)
        assertEquals(CustomerFolder.APPROVED, entries.single().folder)
        assertEquals(record, entries.single().record)
    }

    @Test fun editableDraftWinsOverOldCaptureAndDownloadedAliasWithoutDoubleCounting() {
        val book = CustomerDrafts().save(draft("Draft store"))
        val id = book.saved.single().id
        val linked = book.copy(saved = listOf(book.saved.single().copy(captureRequestId = root)))
        val entries = CustomerFolders.build(listOf(CustomerRecord(LocalCustomers.reference(root), "Old store", draft = true)),
            listOf(save().copy(incomplete = true, draftId = id)), linked)
        assertEquals(1, entries.size)
        assertEquals(CustomerFolder.DRAFTS, entries.single().folder)
        assertEquals(id, entries.single().draft!!.id)
    }

    @Test fun activeFormIsCountedOnceAndOpeningAnotherDraftRetainsBothFormsAfterSerialization() {
        val book = CustomerDrafts().save(draft("Saved store")).keep(draft("Still typing"))
        assertEquals(2, CustomerFolders.list(CustomerFolders.build(emptyList(), emptyList(), book), CustomerFolder.DRAFTS).size)
        val selected = CustomerDrafts.parse(book.select(book.saved.single().id).json())
        assertEquals("Saved store", selected.active!!.form.registeredName)
        assertEquals(setOf("Saved Store", "Still Typing"), selected.saved.map { it.name }.toSet())
        assertEquals(2, CustomerFolders.build(emptyList(), emptyList(), selected).size)
        assertEquals(selected, selected.select(selected.activeId!!))
    }

    @Test fun incompleteProvisionalUnsentRejectedAndUnknownLocalRecordsNeverBecomeApproved() {
        val entries = CustomerFolders.build(listOf(CustomerRecord("draft", "Office draft", draft = true),
            CustomerRecord("provisional", "Provisional store", "PROV-01"),
            CustomerRecord(LocalCustomers.reference(root), "Unknown local store")),
            listOf(MappingSave("Unsent", null, false, 1), MappingSave("Refused", null, true, 2, accepted = false),
                MappingSave("Incomplete", null, true, 3, incomplete = true)), CustomerDrafts())
        assertEquals(2, CustomerFolders.list(entries, CustomerFolder.DRAFTS).size)
        assertEquals(3, CustomerFolders.list(entries, CustomerFolder.WAITING).size)
        assertEquals(listOf("Refused"), CustomerFolders.list(entries, CustomerFolder.NOT_APPROVED).map { it.name })
        assertTrue(CustomerFolders.list(entries, CustomerFolder.APPROVED).isEmpty())
    }

    @Test fun searchStaysWithinTheSelectedFolderAndDoesNotChangeItsTotal() {
        val entries = CustomerFolders.build(listOf(CustomerRecord("approved", "Peña Approved", "SMP-001", address = "Lahug")),
            listOf(save("Peña Waiting")), CustomerDrafts().save(draft("Peña Draft")))
        assertEquals("Peña Approved", CustomerFolders.list(entries, CustomerFolder.APPROVED, "pena lahug").single().name)
        assertTrue(CustomerFolders.list(entries, CustomerFolder.DRAFTS, "approved").isEmpty())
        assertEquals(1, CustomerFolders.list(entries, CustomerFolder.DRAFTS).size)
        assertEquals(FieldTab.STORES, FieldNav.tabOf("customer-list"))
    }
}
