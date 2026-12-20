package com.sunpride.field.census

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

/** SP-0310: select official groups, and recover recognizable typed answers without guessing a parent. */
class CustomerGroupSelectionTest {
    private fun row(list: String, code: String, name: String, channel: String = "", group1: String = "") =
        CustomerMaster.RefRow(list, "1000", channel, group1, code, name)
    private val rows = listOf(
        row("sales_organization", "1000", "SFI"),
        row("distribution_channel", "41", "Route Sales"),
        row("distribution_channel", "30", "General Trade"),
        row("distribution_channel", "50", "Services"),
        row("customer_group_1", "RSF", "RS Frozen", "41"),
        row("customer_group_1", "RSD", "RS Dry", "41"),
        row("customer_group_1", "GTF", "GT Frozen", "30"),
        row("customer_group_2", "RSS", "Sari-Sari Store", "41", "RSF"),
        row("customer_group_2", "RGS", "Grocery Stores", "41", "RSF"),
        row("customer_group_2", "RDS", "Sari-Sari Store", "41", "RSD"),
        row("customer_group_2", "GSS", "Sari-Sari Store", "30", "GTF"),
    )
    private val setup = CustomerCapture.Setup("1000", emptyList(), CustomerMaster.ReferenceIndex(rows))
    private val form = CustomerCapture.Form(registeredName = "Sample Store", firstName = "Sample", lastName = "Owner",
        salesOrgCode = "1000", distributionChannelCode = "41", customerGroup1Code = "RSF", customerGroup2Code = "RSS")

    @Test fun displayedLabelReproducesTheExactMembershipRefusalAndCanBeRecovered() {
        val typed = form.copy(customerGroup2Code = "Sari-Sari Store (RSS)")
        assertTrue(CustomerCapture.draftErrors(typed, setup, null, null, null).any {
            it.field == "customerGroup2Code" && it.code == "invalid_option"
        })
        val fixed = CustomerCapture.resolveAssignment(typed, setup)
        assertTrue(CustomerCapture.draftErrors(fixed, setup, null, null, null).none { it.field == "customerGroup2Code" })
    }

    @Test fun typedCodesNamesAndDisplayedLabelsResolveOnlyWithinTheSelectedChain() {
        for (answer in listOf("RSS", " rss ", "Sari-Sari Store", " sari-sari store (rss) ")) {
            val fixed = CustomerCapture.resolveAssignment(form.copy(customerGroup2Code = answer), setup)
            assertEquals(answer, "RSS", fixed.customerGroup2Code)
            assertTrue(answer, CustomerCapture.draftErrors(fixed, setup, null, null, null).none { it.field == "customerGroup2Code" })
        }
        val fixedParents = CustomerCapture.resolveAssignment(form.copy(salesOrgCode = "SFI (1000)",
            distributionChannelCode = "route sales", customerGroup1Code = "rs frozen (rsf)", customerGroup2Code = "Sari-Sari Store"), setup)
        assertEquals(form, fixedParents)
        val dry = CustomerCapture.resolveAssignment(form.copy(customerGroup1Code = "RSD", customerGroup2Code = "Sari-Sari Store"), setup)
        assertEquals("RDS", dry.customerGroup2Code)
    }

    @Test fun unknownAmbiguousAndWrongParentAnswersStayVisibleForCorrection() {
        val ambiguous = setup.copy(index = CustomerMaster.ReferenceIndex(rows + row("customer_group_2", "RSX", "Sari-Sari Store", "41", "RSF")))
        val cases = listOf(
            form.copy(customerGroup2Code = "Not listed") to setup,
            form.copy(customerGroup2Code = "GSS") to setup,
            form.copy(customerGroup1Code = "", customerGroup2Code = "Sari-Sari Store") to setup,
            form.copy(distributionChannelCode = "", customerGroup2Code = "Sari-Sari Store") to setup,
            form.copy(salesOrgCode = "9999", customerGroup2Code = "Sari-Sari Store") to setup,
            form.copy(customerGroup2Code = "Sari-Sari Store") to ambiguous,
            form.copy(customerGroup2Code = "Wrong description (RSS)") to setup,
        )
        for ((input, lists) in cases) {
            val fixed = CustomerCapture.resolveAssignment(input, lists)
            assertEquals(input, fixed)
            assertTrue(input.toString(), CustomerCapture.draftErrors(fixed, lists, null, null, null).any { it.field == "customerGroup2Code" })
        }
        assertEquals(form, CustomerCapture.resolveAssignment(form, null))
        val noLists = setup.copy(index = CustomerMaster.ReferenceIndex(emptyList()))
        assertEquals(form, CustomerCapture.resolveAssignment(form, noLists))
    }

    @Test fun recognizedDraftAnswerReopensAsAnOfficialCodeAndQueuesThatCode() {
        val typed = form.copy(customerGroup2Code = "Sari-Sari Store (RSS)")
        val reopened = CustomerCapture.parseDraft(CustomerCapture.draftJson(CustomerCapture.Draft(typed, null, null)))!!.form
        assertEquals(typed, reopened) // keeping a draft never changes the person's answer
        val fixed = CustomerCapture.resolveAssignment(reopened, setup)
        val payload = CustomerCapture.payload("00000000-0000-4000-8000-000000000310", fixed, null, 1L, null, null)
            .put("allowIncomplete", true).put("submitForApproval", false)
        CensusRules.validate(payload)
        assertEquals("RSS", JSONObject(payload.toString()).getJSONObject("customer").getString("customerGroup2Code"))
        assertEquals("Sari-Sari Store (RSS)", reopened.customerGroup2Code)
    }

    @Test fun changingParentsClearsOldGroupsAndRequiredRulesStillFollowTheChain() {
        val changed = form.withGroup1("RSD")
        assertEquals("", changed.customerGroup2Code)
        assertFalse(CustomerCapture.missing(changed, setup, null, false, false).any { it.key == "customerGroup2Code" })
        assertFalse(CustomerCapture.missing(form.withChannel("50"), setup, null, false, false).any { it.key == "customerGroup2Code" })
        assertEquals(listOf("RDS"), CustomerCapture.group2s(setup, changed).map { it.code })
        assertTrue(CustomerCapture.group2s(setup, form.copy(customerGroup1Code = "")).isEmpty())
        assertEquals(form, CustomerCapture.resolveAssignment(form.withGroup1("RSF"), setup))
    }

    @Test fun downloadedListsUseTheSameParentScopedChoices() {
        val config = JSONObject().put("customerMaster", JSONObject().put("salesOrgCode", "1000").put("lists", JSONArray(rows.map {
            JSONObject().put("list", it.list).put("salesOrgCode", it.salesOrgCode).put("channelCode", it.channelCode)
                .put("group1Code", it.group1Code).put("code", it.code).put("name", it.name)
        })))
        val downloaded = CustomerCapture.setup(JSONObject(config.toString()))!!
        assertEquals(listOf("RSS", "RGS"), CustomerCapture.group2s(downloaded, form).map { it.code })
        assertEquals("RSS", CustomerCapture.resolveAssignment(form.copy(customerGroup2Code = "rss"), downloaded).customerGroup2Code)
    }
}
