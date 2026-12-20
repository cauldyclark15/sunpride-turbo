package com.sunpride.field.census

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.util.UUID

class SalesOfficeSelectionTest {
    private fun row(list: String, code: String, name: String, org: String = "") =
        CustomerMaster.RefRow(list, org, "", "", code, name)
    private val rows = listOf(
        row("sales_organization", "1000", "Sample SFI"), row("sales_organization", "2000", "Sample ARI"),
        row("sales_office", "001", "Sample Cebu", "1000"), row("sales_office", "002", "Sample Sto. Niño", "1000"),
        row("sales_office", "130", "Sample ARI Cebu", "2000"),
    )
    private val setup = CustomerCapture.Setup("1000", emptyList(), CustomerMaster.ReferenceIndex(rows))

    @Test fun choicesAndSearchStayUnderTheSelectedKnownSalesOrganization() {
        val form = CustomerCapture.start(setup)
        val state = SalesOfficeSelection.state(setup, form)
        assertEquals(listOf("001", "002"), state.options.map { it.code })
        assertEquals("001", SalesOfficeSelection.search(state.options, "cebu").single().code)
        assertEquals("001", SalesOfficeSelection.search(state.options, "001").single().code)
        assertEquals("002", SalesOfficeSelection.search(state.options, "NINO sample").single().code)
        assertTrue(SalesOfficeSelection.search(state.options, "130").isEmpty())
        assertEquals(listOf("130"), SalesOfficeSelection.state(setup, form.withSalesOrg("2000")).options.map { it.code })
        for (org in listOf("", "NOT AN ORG")) {
            val unchosen = SalesOfficeSelection.state(setup, form.withSalesOrg(org))
            assertTrue(unchosen.options.isEmpty())
            assertTrue(unchosen.guidance.startsWith("Choose Sales Organization"))
        }
    }

    @Test fun blankAndSingleChoiceNeverGuessAnOfficeOrRelaxCompleteness() {
        val form = CustomerCapture.start(setup).withSalesOrg("2000")
        val state = SalesOfficeSelection.state(setup, form)
        assertEquals(1, state.options.size)
        assertNull(state.selected)
        assertEquals("", form.detail("salesOfficeCode"))
        assertTrue(state.guidance.contains("Tap a sales office"))
        assertFalse(CustomerCapture.missing(form, setup, null, false, false).any { it.key == "salesOfficeCode" })
        assertFalse(CustomerCapture.requiredForCompletion("salesOfficeCode", setup, form))
    }

    @Test fun missingListsAndUnknownSavedAnswersOfferDraftRecoveryWithoutReplacingTheAnswer() {
        val form = CustomerCapture.start(setup).copy(registeredName = "Sample Store", firstName = "Ana")
            .withDetail("salesOfficeCode", "An older typed office")
        val missingLists = setup.copy(index = CustomerMaster.ReferenceIndex(rows.filter { it.list != "sales_office" }))
        val missing = SalesOfficeSelection.state(missingLists, form)
        assertTrue(missing.options.isEmpty())
        assertTrue(missing.guidance.contains("reopen Add customer"))
        assertTrue(missing.guidance.contains("List missing"))
        assertTrue(SalesOfficeSelection.state(null, form).options.isEmpty())
        val unknown = SalesOfficeSelection.state(setup, form)
        assertNull(unknown.selected)
        assertTrue(unknown.guidance.contains("Office changed"))
        assertTrue(CustomerCapture.saveMissing(form).isEmpty())
        assertTrue(CustomerCapture.saveErrors(form, missingLists, null).isEmpty())
        val reopened = CustomerCapture.parseDraft(CustomerCapture.draftJson(CustomerCapture.Draft(form, null, null)))!!.form
        assertEquals(form.detail("salesOfficeCode"), reopened.detail("salesOfficeCode"))
        assertTrue(CustomerCapture.draftErrors(reopened, setup, null, null, null).any { it.field == "salesOfficeCode" })
        CensusRules.validate(CustomerCapture.payload(UUID.randomUUID().toString(), reopened, null, 5000L, null, null)
            .put("allowIncomplete", true))
    }

    @Test fun chosenLeadingZeroCodesAndExplicitDraftClearingSurviveReopenAndSerialization() {
        val form = CustomerCapture.start(setup).withDetail("salesOfficeCode", "001")
        assertEquals("Sample Cebu (001)", SalesOfficeSelection.state(setup, form).selected?.label)
        val reopened = CustomerCapture.parseDraft(CustomerCapture.draftJson(CustomerCapture.Draft(form, null, null)))!!.form
        assertEquals("001", reopened.detail("salesOfficeCode"))
        val customer = JSONObject(CustomerCapture.customer(reopened, null).toString())
        assertEquals("001", customer.getString("salesOfficeCode"))
        val cleared = reopened.withDetail("salesOfficeCode", "")
        val restored = CustomerCapture.parseDraft(CustomerCapture.draftJson(CustomerCapture.Draft(cleared, null, null)))!!.form
        assertNull(SalesOfficeSelection.state(setup, restored).selected)
        assertFalse(CustomerCapture.missing(restored, setup, null, false, false).any { it.key == "salesOfficeCode" })
        val changed = reopened.withSalesOrg("2000")
        assertEquals("", changed.detail("salesOfficeCode"))
        assertTrue(SalesOfficeSelection.state(setup, changed).guidance.contains("Tap a sales office"))
        assertNull(SalesOfficeSelection.state(setup, changed.withDetail("salesOfficeCode", "001")).selected)
    }
}
