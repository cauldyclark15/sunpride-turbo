package com.sunpride.field.census

import com.sunpride.field.telemetry.ErrorReport
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.util.UUID

/** SP-0324: production draft transitions and process steps on the JVM, not a live phone
 * or a measurement of how many of the reported people actually finished their forms. */
class CustomerEnrollmentProgressTest {
    private fun draft(name: String) = CustomerCapture.Draft(CustomerCapture.Form(registeredName = name), null, null)
    private fun payload() = JSONObject().put("captureId", UUID.randomUUID().toString())

    // The review joins starts to terminal steps by process/ref (session only when ref is absent).
    private fun incomplete(events: List<CustomerEnrollmentProgress.Event>): Set<String> {
        val started = events.filter { it.status == "started" }.map { ErrorReport.hash(it.ref) }.toSet()
        val ended = events.filter { it.status in listOf("completed", "failed", "abandoned") }
            .map { ErrorReport.hash(it.ref) }.toSet()
        return started - ended
    }

    @Test fun saveRestartReopenAndSubmitUseTheSameDraftReferenceNotASessionOrCaptureReference() {
        val initial = CustomerDrafts()
        val saved = initial.save(draft("Sample customer"))
        val start = requireNotNull(CustomerEnrollmentProgress.stored(initial, saved))
        val reopened = CustomerDrafts.parse(saved.json()).open(saved.saved.single().id)
        val request = payload()
        val queued = reopened.queued(request, reopened.active!!, true)
        val end = CustomerEnrollmentProgress.queued(request)
        assertEquals("draft_saved", start.step)
        assertEquals("started", start.status)
        assertEquals("submit", end.step)
        assertEquals("completed", end.status)
        assertEquals(start.ref, end.ref)
        assertEquals(queued.awaitingConfirmation.single().id, end.ref)
        assertNotEquals(request.getString("captureId"), end.ref)
        assertTrue(incomplete(listOf(start, end)).isEmpty())
        // Discriminating old behavior: the save had no ref and fell back to the app session.
        val sessionRef = UUID.randomUUID().toString()
        val oldStart = start.copy(ref = sessionRef)
        assertEquals(setOf(ErrorReport.hash(sessionRef)), incomplete(listOf(oldStart, end)))
    }

    @Test fun finishingOneOfTwoDraftsInTheSameSessionCannotFinishTheOther() {
        val initial = CustomerDrafts()
        val one = initial.save(draft("One"))
        val two = one.save(draft("Two"))
        val startOne = requireNotNull(CustomerEnrollmentProgress.stored(initial, one))
        val startTwo = requireNotNull(CustomerEnrollmentProgress.stored(one, two))
        val reopened = CustomerDrafts.parse(two.json()).open(startOne.ref)
        val request = payload()
        val after = reopened.queued(request, reopened.active!!, true)
        val submitted = CustomerEnrollmentProgress.queued(request)
        assertEquals(startOne.ref, submitted.ref)
        assertNotEquals(startOne.ref, startTwo.ref)
        assertEquals(listOf(startTwo.ref), after.saved.map { it.id })
        assertEquals(setOf(ErrorReport.hash(startTwo.ref)), incomplete(listOf(startOne, startTwo, submitted)))
    }

    @Test fun repeatedlySavingAnOpenedDraftDoesNotSwitchToAnotherCustomerOrAnotherCaptureRevision() {
        val initial = CustomerDrafts()
        val first = initial.save(draft("One"))
        val start = requireNotNull(CustomerEnrollmentProgress.stored(initial, first))
        val two = first.save(draft("Two"))
        val open = CustomerDrafts.parse(two.json()).open(start.ref)
        val edited = open.active!!.copy(form = open.active.form.copy(mobileNo = "0917"))
        val resaved = open.save(edited)
        val again = requireNotNull(CustomerEnrollmentProgress.stored(open, resaved))
        assertEquals(start.ref, again.ref)
        assertEquals("started", again.status)
        assertEquals(2, resaved.toCompleteCount)
        assertEquals("0917", CustomerDrafts.parse(resaved.json()).open(start.ref).active!!.form.mobileNo)
        assertEquals(setOf(ErrorReport.hash(start.ref)), incomplete(listOf(start, again)))
    }

    @Test fun explicitDiscardEndsOnlyTheOpenedSavedCustomerAsAbandonedNotCompleted() {
        val initial = CustomerDrafts()
        val one = initial.save(draft("One"))
        val two = one.save(draft("Two"))
        val first = requireNotNull(CustomerEnrollmentProgress.stored(initial, one))
        val second = requireNotNull(CustomerEnrollmentProgress.stored(one, two))
        val reopened = CustomerDrafts.parse(two.json()).open(first.ref)
        val after = reopened.clear()
        val discarded = requireNotNull(CustomerEnrollmentProgress.stored(reopened, after))
        assertEquals("discard", discarded.step)
        assertEquals("abandoned", discarded.status)
        assertEquals(first.ref, discarded.ref)
        assertEquals(setOf(ErrorReport.hash(second.ref)), incomplete(listOf(first, second, discarded)))
        assertEquals(listOf(second.ref), after.saved.map { it.id })
    }

    @Test fun queuedCaptureWithoutLocationStaysIncompleteUntilItsLaterApprovalSubmission() {
        val initial = CustomerDrafts()
        val saved = initial.save(draft("No location yet"))
        val start = requireNotNull(CustomerEnrollmentProgress.stored(initial, saved))
        val open = saved.open(start.ref)
        val partialPayload = payload()
        val partial = open.queued(partialPayload, open.active!!, false)
        val stillDraft = CustomerEnrollmentProgress.queued(partialPayload)
        assertEquals("draft_saved", stillDraft.step)
        assertEquals("started", stillDraft.status)
        assertEquals(start.ref, stillDraft.ref)
        assertEquals(1, partial.toCompleteCount)
        assertTrue(partial.awaitingConfirmation.isEmpty())
        assertEquals(setOf(ErrorReport.hash(start.ref)), incomplete(listOf(start, stillDraft)))
        val reopened = CustomerDrafts.parse(partial.json()).open(start.ref)
        val finalPayload = payload()
        val final = reopened.queued(finalPayload, reopened.active!!, true)
        val submitted = CustomerEnrollmentProgress.queued(finalPayload)
        assertNotEquals(partialPayload.getString("captureId"), finalPayload.getString("captureId"))
        assertEquals(start.ref, submitted.ref)
        assertTrue(incomplete(listOf(start, stillDraft, submitted)).isEmpty())
        assertEquals(0, final.toCompleteCount)
    }

    @Test fun aFailedQueueUsesTheSameReferenceAndDoesNotEraseTheSavedCustomer() {
        val initial = CustomerDrafts()
        val saved = initial.save(draft("Retained"))
        val start = requireNotNull(CustomerEnrollmentProgress.stored(initial, saved))
        val holder = CustomerDraftHolder().apply { restore(saved.open(start.ref).json()) }
        val request = payload()
        val next = holder.customers.queued(request, holder.draft!!, true)
        assertThrows(IllegalStateException::class.java) {
            holder.persist(holder.ticket()) { error("Storage unavailable") }
            holder.replace(next)
        }
        val failed = CustomerEnrollmentProgress.failed(request, "IllegalStateException")
        assertEquals(start.ref, failed.ref)
        assertEquals("failed", failed.status)
        assertEquals("IllegalStateException", failed.errorCode)
        assertTrue(incomplete(listOf(start, failed)).isEmpty())
        assertEquals(1, holder.savedCount)
        assertEquals("Retained", holder.draft!!.form.registeredName)
    }

    @Test fun browsingAnExistingListDoesNotManufactureStartsOrFinishAnySavedDraft() {
        val saved = CustomerDrafts().save(draft("Still waiting"))
        assertNull(CustomerEnrollmentProgress.stored(saved, saved.copy(active = null)))
        val active = CustomerDrafts().keep(draft("Automatically kept"))
        val archived = active.save(active.active!!)
        val start = requireNotNull(CustomerEnrollmentProgress.stored(active, archived))
        assertEquals(archived.saved.single().id, start.ref)
        assertEquals("started", start.status) // browsing away from an unfinished form still records it
        assertNull(CustomerEnrollmentProgress.stored(CustomerDrafts(), CustomerDrafts()))
    }

    @Test fun draftSaveAndDiscardEventsAreRecordedOnlyAfterTheirWriteSucceeds() {
        val holder = CustomerDraftHolder().apply { keep(draft("Not lost")) }
        var disk: String? = null
        val events = mutableListOf<CustomerEnrollmentProgress.Event>()
        fun store(next: CustomerDrafts, fails: Boolean) {
            val event = CustomerEnrollmentProgress.stored(holder.customers, next)
            check(holder.persist(holder.ticket()) {
                check(!fails)
                disk = next.json()
            })
            holder.replace(next)
            event?.let { events += it }
        }
        assertThrows(IllegalStateException::class.java) { store(holder.customers.save(holder.draft!!), true) }
        assertTrue(events.isEmpty())
        assertEquals("Not lost", holder.draft!!.form.registeredName)
        store(holder.customers.save(holder.draft!!), false)
        val id = holder.customers.saved.single().id
        holder.replace(holder.customers.open(id))
        assertThrows(IllegalStateException::class.java) { store(holder.customers.clear(), true) }
        assertEquals(1, events.size)
        assertEquals(1, CustomerDrafts.parse(disk).toCompleteCount)
        store(holder.customers.clear(), false)
        assertEquals(listOf("started", "abandoned"), events.map { it.status })
        assertTrue(incomplete(events).isEmpty())
        assertNull(disk)
    }

    @Test fun processReferencesAreHashedWithoutCustomerDetailsAndUnfinishedDraftsStayVisible() {
        val initial = CustomerDrafts()
        val saved = initial.save(draft("Never send this store name"))
        val start = requireNotNull(CustomerEnrollmentProgress.stored(initial, saved))
        val hash = ErrorReport.hash(start.ref)
        assertTrue(hash.matches(Regex("[0-9a-f]{16}")))
        assertNotEquals(start.ref, hash)
        assertFalse(start.toString().contains("Never send this store name"))
        assertEquals(setOf(hash), incomplete(listOf(start)))
        assertEquals(1, CustomerDrafts.parse(saved.json()).toCompleteCount)
    }
}
