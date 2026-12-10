package com.sunpride.field.census

import com.sunpride.field.storage.StoreScope
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.File
import java.util.UUID

/** SP-0313: fixture-based JVM proof, not a live enrollment or phone test. */
class PricingProcedureChoicesTest {
    private val setup by lazy {
        var dir: File? = File(System.getProperty("user.dir")).absoluteFile
        while (dir != null) {
            val fixture = File(dir, "packages/customer-master/fixtures/android-parity.json")
            if (fixture.isFile) return@lazy CustomerCapture.setup(JSONObject().put("customerMaster", JSONObject()
                .put("salesOrgCode", "1000").put("lists", JSONObject(fixture.readText()).getJSONArray("lists"))))!!
            dir = dir.parentFile
        }
        error("Customer master fixture not found")
    }
    private val choices by lazy { PricingProcedureChoices(CustomerCapture.refOptions(setup.options("pricing_procedure"))) }
    private fun complete(code: String) = CustomerCapture.start(setup).copy(
        registeredName = "Sample Store", firstName = "Sample", lastName = "Person", mobileNo = "09175550101",
        regionCode = "0700000000", provinceCode = "0702200000", municipalityCode = "0730600000", barangayCode = "0730600003",
        street1 = "Sample Street", postalCode = "6000", distributionChannelCode = "41", customerGroup1Code = "RSF",
        customerGroup2Code = "RSS", customerGroupCode = "74", typeOfBusiness = "Sole Proprietor", contactPerson = "Sample Person",
        details = mapOf("taxClassificationCode" to "1", "salesOfficeCode" to "100", "paymentTermsCode" to "0003",
            "pricingProcedureCode" to code, "deliveringPlantCode" to "1000"))
    private val fix = JSONObject().put("latitude", 10.3312).put("longitude", 123.9056).put("accuracyMeters", 8.0)
        .put("fixTime", 5000L).put("provider", "gps").put("mockSignal", false)

    @Test fun officialDescriptionsAndCodesRequireAnExplicitSelection() {
        assertEquals(listOf("Standard Exclusive Tax (1)", "Standard Inclusive Tax (2)"), choices.options.map { it.label })
        for (unselected in listOf("", " \t ", "unknown", "Standard Inclusive Tax", "Standard Inclusive Tax (2)"))
            assertNull(unselected, choices.selected(unselected))
        assertNull(PricingProcedureChoices(choices.options.take(1)).selected(""))
        assertNull(PricingProcedureChoices(emptyList()).selected("2"))
        assertEquals("1", choices.selected("1")!!.code)
        assertEquals("2", choices.selected("2")!!.code)
        // Codes are strings, not numbers; a future list must not lose leading zeroes.
        val sample = PricingProcedureChoices(listOf(CustomerCapture.Option("02", "Sample procedure (02)")))
        assertEquals("02", sample.selected("02")!!.code)
        assertNull(sample.selected("2"))
    }

    @Test fun eitherChosenProcedureSurvivesDraftReopenValidationAndImmutableOutbox() {
        for (option in choices.options) {
            val selected = choices.selected(option.code)!!.code
            // Same immediate form update as the option row, with no staged confirmation state.
            val form = complete("").withDetail("pricingProcedureCode", selected)
            val book = CustomerDrafts().save(CustomerCapture.Draft(form, fix, null))
            val restored = CustomerDrafts.parse(book.json()).open(book.saved.single().id).active!!
            assertEquals(selected, restored.form.detail("pricingProcedureCode"))
            assertTrue(CustomerCapture.missing(restored.form, setup, null, true, false).isEmpty())
            assertTrue(CustomerCapture.draftErrors(restored.form, setup, null, 10.3312, 123.9056).isEmpty())
            val payload = CustomerCapture.payload(UUID.randomUUID().toString(), restored.form, null, 5000L, restored.fix, null)
                .put("submitForApproval", true)
            val intent = CensusRules.intent(StoreScope("sample-account", "sample-device", "sample-scope"), payload, 5000L)
            val queued = JSONObject(intent.serializedOperation).getJSONObject("payload")
            CensusRules.validate(queued)
            assertEquals(selected, queued.getJSONObject("customer").get("pricingProcedureCode"))
            assertEquals("0003", queued.getJSONObject("customer").get("paymentTermsCode"))
        }
    }

    @Test fun changingTheProcedureUpdatesTheExistingDraftWithoutLosingOtherDetails() {
        val original = complete("1").withDetail("creditLimit", "1234.50")
        val saved = CustomerDrafts().save(CustomerCapture.Draft(original, fix, null))
        val opened = CustomerDrafts.parse(saved.json()).open(saved.saved.single().id)
        val changed = opened.active!!.form.withDetail("pricingProcedureCode", choices.selected("2")!!.code)
        assertEquals("1234.50", changed.detail("creditLimit"))
        assertEquals(original.details - "pricingProcedureCode", changed.details - "pricingProcedureCode")
        val updated = opened.save(opened.active!!.copy(form = changed))
        assertEquals(saved.saved.single().id, updated.saved.single().id)
        val restored = CustomerDrafts.parse(updated.json()).open(updated.saved.single().id).active!!
        assertEquals("2", restored.form.detail("pricingProcedureCode"))
        assertTrue(CustomerCapture.missing(restored.form, setup, null, true, false).isEmpty())
        assertTrue(CustomerCapture.draftErrors(restored.form, setup, null, 10.3312, 123.9056).isEmpty())
        val payload = CustomerCapture.payload(UUID.randomUUID().toString(), restored.form, null, 5000L, restored.fix, null)
        val intent = CensusRules.intent(StoreScope("a", "d", "s"), payload, 5000L)
        assertEquals("2", JSONObject(intent.serializedOperation).getJSONObject("payload").getJSONObject("customer").get("pricingProcedureCode"))
    }

    @Test fun savedSelectionSurvivesAbsentListsAndUnrelatedParentEdits() {
        val selected = complete("2")
        val restored = CustomerCapture.parseDraft(CustomerCapture.draftJson(CustomerCapture.Draft(selected, fix, null)))!!
        assertNull(PricingProcedureChoices(emptyList()).selected(restored.form.detail("pricingProcedureCode")))
        assertEquals("2", restored.form.detail("pricingProcedureCode"))
        assertEquals("2", choices.selected(restored.form.detail("pricingProcedureCode"))!!.code)
        val edited = restored.form.withSalesOrg("2000").withChannel("50").withGroup1("other")
        assertEquals("2", edited.detail("pricingProcedureCode"))
        assertEquals("2", CustomerCapture.parseDraft(CustomerCapture.draftJson(restored.copy(form = edited)))!!.form.detail("pricingProcedureCode"))
        assertTrue(choices.guidance("2").startsWith("Selected: Standard Inclusive Tax (2)."))
    }

    @Test fun blankOrUnavailableProcedureKeepsDraftsWithoutWeakeningSubmission() {
        for (code in listOf("", " \t ", "older-value")) {
            val form = complete(code)
            val book = CustomerDrafts().save(CustomerCapture.Draft(form, null, null))
            val restored = CustomerDrafts.parse(book.json()).open(book.saved.single().id).active!!.form
            assertEquals(code, restored.detail("pricingProcedureCode"))
            assertNull(choices.selected(restored.detail("pricingProcedureCode")))
            if (code.isBlank()) {
                assertTrue(CustomerCapture.missing(restored, setup, null, false, false).any { it.key == "pricingProcedureCode" })
                val payload = CustomerCapture.payload(UUID.randomUUID().toString(), restored, null, 5000L, null, null)
                assertThrows(IllegalArgumentException::class.java) { CensusRules.intent(StoreScope("a", "d", "s"), payload, 5000L) }
            } else assertTrue(CustomerCapture.draftErrors(restored, setup, null, null, null)
                .any { it.field == "pricingProcedureCode" && it.code == "invalid_option" })
        }
        assertTrue(choices.guidance("").contains("Save as draft"))
        assertTrue(choices.guidance("older-value").contains("not in the current list"))
        assertTrue(PricingProcedureChoices(emptyList()).guidance("").contains("reopen Add customer"))
    }
}
