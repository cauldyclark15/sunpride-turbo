package com.sunpride.field.census

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.File

/** SP-0241: the real draft book/holder and enrollment validator; phone storage is substituted with a file. */
class CustomerDraftsTest {
    @Test fun recoveryCannotDuplicateOrOverwriteAnOpenOriginalOrRecoveredDraft() {
        val original = CustomerDrafts().save(partial("Original"))
        val id = original.saved.single().id
        val serverId = java.util.UUID.randomUUID().toString()
        val customer = JSONObject().put("id", serverId).put("updatedAt", 123L).put("customerName", "Recovered Owner")
            .put("registeredName", "Recovered store").put("shipTos", org.json.JSONArray())
            .put("recoveryDraftId", java.util.UUID.randomUUID().toString())
            .put("recoveryOriginalDraftIds", org.json.JSONArray().put(id))
        val openOriginal = original.open(id)
        assertEquals(1, openOriginal.mergeDownloaded(listOf(customer)).saved.size)
        assertEquals("Original", openOriginal.mergeDownloaded(listOf(customer)).active!!.form.registeredName)
        val recovered = CustomerDrafts.parse(CustomerDrafts().mergeDownloaded(listOf(customer)).json())
        val entry = recovered.saved.single()
        assertEquals(serverId, entry.existingCustomerId)
        assertNotEquals(serverId, entry.id)
        val open = recovered.open(entry.id).keep(entry.draft.copy(form = entry.draft.form.copy(street1 = "New local work")))
        customer.put("recoveryDraftId", java.util.UUID.randomUUID().toString())
        val merged = open.mergeDownloaded(listOf(customer))
        assertEquals(1, merged.saved.size)
        assertEquals("New local work", merged.active!!.form.street1)
    }

    @Test fun oldNoLocationSubmissionReturnsToDraftsWithoutErasingNewerOrOpenWork() {
        val draft = partial("Retained customer")
        val payload = JSONObject().put("captureId", java.util.UUID.randomUUID().toString())
        val submitted = CustomerDrafts().queued(payload, draft, true)
        val entry = submitted.awaitingConfirmation.single()
        val state = org.json.JSONArray().put(JSONObject().put("draftId", entry.id).put("revision", entry.revision)
            .put("approvalRequested", false).put("completeness", "draft"))
        val recovered = CustomerDrafts.parse(submitted.json()).reconcile(state)
        assertEquals(draft.form, recovered.saved.single().draft.form)
        assertTrue(recovered.awaitingConfirmation.isEmpty())
        assertEquals(1, recovered.reconcile(state).saved.size)
        val open = recovered.open(entry.id).keep(draft.copy(form = draft.form.copy(street1 = "New work")))
        assertEquals("New work", open.reconcile(state).active!!.form.street1)
    }

    private fun partial(name: String = "Nena Store") = CustomerCapture.Draft(
        CustomerCapture.Form(registeredName = name, mobileNo = "0917", email = "unfinished@",
            sameAsCustomer = false, shipToParty = "Warehouse", customFields = mapOf("cf_sample" to "In progress")), null, null)

    @Test fun queuedDraftKeepsOneEditableIdentityAcrossRevisionsAndFinishesOnlyItsOwnEntry() {
        val d = partial().copy(form = partial().form.copy(firstName = "Ana"))
        val p1 = JSONObject().put("captureId", java.util.UUID.randomUUID().toString())
        val first = CustomerDrafts().queued(p1,d,false)
        val entry = first.saved.single()
        assertEquals(1,entry.revision)
        val reopened = CustomerDrafts.parse(first.json()).open(entry.id)
        val changed = d.copy(form=d.form.copy(street1="Later Street"))
        val p2 = JSONObject().put("captureId", java.util.UUID.randomUUID().toString())
        val second = reopened.queued(p2,changed,false)
        assertEquals(1,second.saved.size); assertEquals(entry.id,second.saved.single().id)
        assertEquals(entry.captureRequestId,second.saved.single().captureRequestId)
        assertEquals(p1.getString("captureId"),p2.getString("previousCustomerRequestId"))
        assertEquals(2,second.saved.single().revision)
        val finalPayload = JSONObject().put("captureId",java.util.UUID.randomUUID().toString())
        val final = second.save(partial("Other")).open(entry.id).queued(finalPayload,changed,true)
        assertEquals(listOf("Other"),final.saved.map { it.name })
        val awaiting=CustomerDrafts.parse(final.json())
        assertEquals(1,awaiting.awaitingConfirmation.size)
        val latest=org.json.JSONArray().put(JSONObject().put("draftId",entry.id).put("revision",3).put("completeness","draft"))
        assertEquals(2,awaiting.reconcile(latest).saved.size)
        assertEquals(2,awaiting.reconcile(latest).reconcile(latest).saved.size)
        latest.getJSONObject(0).put("completeness","complete")
        assertTrue(awaiting.reconcile(latest).awaitingConfirmation.isEmpty())
        val states=org.json.JSONArray().put(JSONObject().put("draftId",entry.id).put("revision",1).put("completeness","complete"))
        assertEquals(1,second.reconcile(states).saved.size) // old response cannot erase a newer offline revision
        states.getJSONObject(0).put("revision",2)
        assertTrue(second.reconcile(states).saved.isEmpty())
        assertEquals(1,second.open(entry.id).reconcile(states).saved.size) // an open edit is never discarded
    }

    @Test fun namedDraftWithBothIdentityFieldsStaysADraftAndCannotBypassSubmissionChecks() {
        val d = partial().copy(form = partial().form.copy(firstName = "Ana", lastName = "Cruz"))
        assertTrue(CustomerCapture.saveMissing(d.form).isEmpty())
        val book = CustomerDrafts.parse(CustomerDrafts().save(d).save(partial("Other")).json())
        assertEquals(2, book.saved.size)
        assertTrue(book.saved.all { it.captureRequestId == null && it.revision == 0 })
        assertTrue(book.awaitingConfirmation.isEmpty())
        val payload = CustomerCapture.payload(java.util.UUID.randomUUID().toString(), d.form, null, 100L, null, null)
            .put("submitForApproval", true).put("allowIncomplete", true)
        assertThrows(IllegalArgumentException::class.java) { CustomerCapture.validate(payload) }
        val submitted = book.open(book.saved.first().id).queued(
            JSONObject().put("captureId",java.util.UUID.randomUUID().toString()), d, true)
        val state = org.json.JSONArray().put(JSONObject().put("draftId",book.saved.first().id)
            .put("revision",1).put("completeness","draft").put("approvalRequested",true))
        assertEquals(listOf("Other"), submitted.reconcile(state).saved.map { it.name })
        assertTrue(submitted.reconcile(state).awaitingConfirmation.isEmpty())
    }

    @Test fun missingAndPartlyTypedFieldsCanBeSavedWithoutSubmission() {
        val d = partial()
        assertTrue(CustomerCapture.missing(d.form, null, null, false, false).isNotEmpty())
        val saved = CustomerDrafts.parse(CustomerDrafts().save(d).json())
        assertNull(saved.active)
        assertNull(saved.activeId)
        assertEquals(d.form, saved.saved.single().draft.form)
        assertEquals("Nena Store", saved.saved.single().name)
        assertNull(saved.saved.single().draft.fix)
        assertNull(saved.saved.single().draft.photo)
        // There is no capture/outbox payload in a draft book.
        val json = JSONObject(saved.json()!!)
        assertFalse(json.has("captureId")); assertFalse(json.has("payload"))
    }

    @Test fun multipleDraftsReopenAndEditsReplaceOnlyTheSelectedDraft() {
        val book = CustomerDrafts().save(partial("One")).save(partial("Two"))
        val reloaded = CustomerDrafts.parse(book.json())
        val id = reloaded.saved.first().id
        val open = reloaded.open(id)
        val edited = open.active!!.copy(form = open.active.form.copy(street1 = "New Street", mobileNo = "09175550101"))
        val saved = CustomerDrafts.parse(open.keep(edited).save(edited).json())
        assertEquals(2, saved.saved.size)
        assertEquals(setOf(id, reloaded.saved.last().id), saved.saved.map { it.id }.toSet())
        assertEquals("New Street", saved.open(id).active!!.form.street1)
        assertEquals(partial("Two").form, saved.saved.single { it.id != id }.draft.form)
    }

    @Test fun separateNamesSurviveSavedDraftReopenAndIndependentEdits() {
        val first = partial("One").copy(form = partial("One").form.copy(
            firstName = "María José", middleName = "Peña", lastName = "O’Neil"))
        val second = partial("Two").copy(form = partial("Two").form.copy(firstName = "Ana", lastName = "Cruz"))
        val saved = CustomerDrafts.parse(CustomerDrafts().save(first).save(second).json())
        val id = saved.saved.first().id
        val open = saved.open(id)
        assertEquals(first.form, open.active!!.form)
        val edited = open.active.copy(form = open.active.form.copy(middleName = "", lastName = "Reyes"))
        val restarted = CustomerDrafts.parse(open.save(edited).json())
        assertEquals(edited.form, restarted.open(id).active!!.form)
        assertEquals(second.form, restarted.saved.single { it.id != id }.draft.form)
        assertEquals("María José Reyes", CustomerCapture.customerName(restarted.open(id).active!!.form))
        val unfinished = edited.copy(form = edited.form.copy(firstName = " \t "))
        val restored = CustomerDrafts.parse(CustomerDrafts().save(unfinished).json()).saved.single().draft
        // Draft serialization trims surrounding whitespace, including a whitespace-only name.
        assertEquals(unfinished.form.copy(firstName = ""), restored.form)
        assertTrue(CustomerCapture.missing(restored.form, null, null, false, false).any { it.key == "firstName" })
    }

    @Test fun appRestartRestoresTheOpenDraftAndAllOfItsEvidence() {
        val d = partial().copy(fix = JSONObject().put("latitude", 10.3).put("longitude", 123.9),
            photo = byteArrayOf(-1, -40, 1, 2, -1, -39))
        val saved = CustomerDrafts().save(d)
        val open = saved.open(saved.saved.single().id)
        val updated = d.copy(form = d.form.copy(contactPerson = "Nena", shipToEmail = "delivery@example.ph",
            details = mapOf("distributorCode" to "Sample", "creditLimit" to "100.25")))
        val holder = CustomerDraftHolder()
        holder.restore(open.keep(updated).json())
        assertTrue(holder.loaded)
        assertEquals(open.activeId, holder.customers.activeId)
        assertEquals(updated.form, holder.draft!!.form)
        assertEquals(updated.fix.toString(), holder.draft!!.fix.toString())
        assertArrayEquals(updated.photo, holder.draft!!.photo)
    }

    @Test fun oldSingleDraftIsPreservedAlongsideNewSavedDrafts() {
        val holder = CustomerDraftHolder()
        holder.restore(CustomerCapture.draftJson(partial()))
        assertEquals(partial().form, holder.draft!!.form)
        assertTrue(holder.customers.saved.isEmpty())
        val next = holder.customers.save(holder.draft!!).save(partial("Second"))
        assertEquals(2, CustomerDrafts.parse(next.json()).saved.size)
    }

    @Test fun discardOrSuccessfulSubmissionClearsOnlyTheOpenDraft() {
        val book = CustomerDrafts().save(partial("One")).save(partial("Two"))
        val holder = CustomerDraftHolder()
        holder.restore(book.open(book.saved.first().id).json())
        holder.clear()
        assertNull(holder.draft)
        assertEquals(listOf("Two"), CustomerDrafts.parse(holder.customers.json()).saved.map { it.name })
    }

    @Test fun aNameAloneAndAnExplicitlySavedEmptyDraftBothSurviveRestart() {
        val onlyName = CustomerCapture.Draft(CustomerCapture.Form(customerName = "Owner"), null, null)
        assertFalse(onlyName.isEmpty())
        assertEquals("Owner", CustomerDrafts.parse(CustomerDrafts().keep(onlyName).json()).active!!.form.customerName)
        val empty = CustomerCapture.Draft(CustomerCapture.Form(), null, null)
        val saved = CustomerDrafts().save(empty)
        assertEquals("Unnamed customer", saved.saved.single().name)
        val reopened = CustomerDrafts.parse(saved.open(saved.saved.single().id).json())
        assertNotNull(reopened.active)
        assertNotNull(reopened.activeId)
    }

    @Test fun openingAnotherDraftCannotReplaceUnfinishedWork() {
        val saved = CustomerDrafts().save(partial())
        val working = saved.keep(partial("Unsaved new customer"))
        assertThrows(IllegalStateException::class.java) { working.open(saved.saved.single().id) }
        assertEquals("Unsaved new customer", working.active!!.form.registeredName)
    }

    @Test fun corruptSavedDataDoesNotMarkTheHolderLoadedOrOverwriteItsContents() {
        val holder = CustomerDraftHolder()
        holder.restore(CustomerDrafts().save(partial()).json())
        val original = holder.customers.json()
        assertThrows(Exception::class.java) { holder.restore("{\"version\":2,\"saved\":[{}]}") }
        assertEquals(original, holder.customers.json())
        val fresh = CustomerDraftHolder()
        assertThrows(Exception::class.java) { fresh.restore("broken") }
        assertFalse(fresh.loaded)
    }

    @Test fun anOlderAutoSaveCannotResurrectAnArchivedOrSubmittedDraft() {
        val holder = CustomerDraftHolder()
        holder.keep(partial())
        val oldJson = holder.customers.json(); val older = holder.ticket()
        val archived = holder.customers.save(holder.draft!!)
        var disk: String? = null
        assertTrue(holder.persist(holder.ticket()) { disk = archived.json() })
        holder.replace(archived)
        assertFalse(holder.persist(older) { disk = oldJson })
        assertNull(CustomerDrafts.parse(disk).active)
        assertEquals(1, CustomerDrafts.parse(disk).saved.size)
    }

    @Test fun signOutRetiresPendingPhoneWrites() {
        val holder = CustomerDraftHolder()
        holder.keep(partial())
        val ticket = holder.ticket(); val session = holder.session
        holder.reset()
        assertTrue(holder.session > session)
        var wrote = false
        assertFalse(holder.persist(ticket) { wrote = true })
        assertFalse(wrote)
        assertTrue(holder.persist(holder.ticket()) { wrote = true })
        assertTrue(wrote)
    }

    @Test fun failedPhoneWriteKeepsTheFormAndCanBeRetried() {
        val holder = CustomerDraftHolder()
        holder.keep(partial())
        val next = holder.customers.save(holder.draft!!)
        val ticket = holder.ticket()
        assertThrows(IllegalStateException::class.java) { holder.persist(ticket) { error("disk unavailable") } }
        assertEquals(partial().form, holder.draft!!.form)
        assertTrue(holder.customers.saved.isEmpty())
        var stored: String? = null
        assertTrue(holder.persist(ticket) { stored = next.json() })
        holder.replace(next)
        assertEquals(1, CustomerDrafts.parse(stored).saved.size)
    }

    @Test fun savedDraftsRoundTripThroughARealFileAndSignOutClearsOnlyMemory() {
        val folder = File(System.getenv("TMPDIR") ?: System.getProperty("java.io.tmpdir"))
        val file = File.createTempFile("sp241-drafts-", ".json", folder)
        try {
            val holder = CustomerDraftHolder()
            val next = holder.customers.save(partial("One")).save(partial("Two"))
            holder.persist(holder.ticket()) { file.writeText(next.json()!!) }
            holder.replace(next); holder.reset()
            assertNull(holder.draft); assertTrue(holder.customers.saved.isEmpty()); assertFalse(holder.loaded)
            val restarted = CustomerDraftHolder()
            restarted.restore(file.readText())
            assertEquals(listOf("One", "Two"), restarted.customers.saved.map { it.name })
        } finally { file.delete() }
    }
}
