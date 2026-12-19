package com.sunpride.field.census

import org.junit.Assert.*
import org.junit.Test

/** SP-0329: synthetic choice-state checks; not live enrollment or physical-screen evidence. */
class DeliveringPlantChoicesTest {
    private val setup = CustomerCapture.Setup("1000", emptyList(), CustomerMaster.ReferenceIndex(listOf(
        CustomerMaster.RefRow("sales_organization", "", "", "", "1000", "SFI"),
        CustomerMaster.RefRow("sales_organization", "", "", "", "2000", "ARI"),
        CustomerMaster.RefRow("delivering_plant", "1000", "", "", "1000", "Cebu Production"),
        CustomerMaster.RefRow("delivering_plant", "1000", "", "", "1010", "Cebu Dry House"),
        CustomerMaster.RefRow("delivering_plant", "1000", "", "", "0010", "Niño Plant"),
        CustomerMaster.RefRow("delivering_plant", "2000", "", "", "2000", "ARI Plant"),
    )))
    private fun form(value: String = "") = CustomerCapture.start(setup).withDetail("deliveringPlantCode", value)

    @Test fun everyOfficialChoiceIsVisibleBeforeSearchButNoPlantIsGuessed() {
        for (blank in listOf("", " \t ")) {
            val choices = DeliveringPlantChoices(setup, form(blank))
            assertEquals(listOf("0010", "1000", "1010"), choices.matching("").map { it.code }.sorted())
            assertNull(choices.selected)
            assertEquals(blank, form(blank).detail("deliveringPlantCode"))
        }
        // Even a sales organization with exactly one plant requires the person's tap.
        val single = DeliveringPlantChoices(setup, form().withSalesOrg("2000"))
        assertEquals(listOf("2000"), single.options.map { it.code })
        assertNull(single.selected)
    }

    @Test fun searchDoesNotSelectOrClearAPlantAndNeverMakesAnUnlistedAnswer() {
        val blank = DeliveringPlantChoices(setup, form())
        assertEquals("1000", blank.matching("PRODUCTION 1000").single().code)
        assertEquals("0010", blank.matching("nino").single().code)
        assertEquals(2, blank.matching("Cebu").size)
        assertTrue(blank.matching("9999").isEmpty())
        assertNull(blank.selected)
        val selected = DeliveringPlantChoices(setup, form("0010"))
        assertEquals("0010", selected.selected!!.code)
        assertTrue(selected.matching("ARI").isEmpty())
        assertEquals("0010", selected.selected!!.code)
        assertEquals("0010", selected.value)
    }

    @Test fun parentChangesRetireThePreviousPlantWhileChannelChangesKeepIt() {
        val selected = form("1000")
        assertEquals("1000", DeliveringPlantChoices(setup, selected.withChannel("50")).selected!!.code)
        val changed = selected.withSalesOrg("2000")
        val choices = DeliveringPlantChoices(setup, changed)
        assertEquals("", changed.detail("deliveringPlantCode"))
        assertEquals(listOf("2000"), choices.options.map { it.code })
        assertNull(choices.selected)
        // A stale, wrong-parent answer remains editable but is not shown as an official selection.
        assertNull(DeliveringPlantChoices(setup, changed.withDetail("deliveringPlantCode", "1000")).selected)
    }

    @Test fun absentSetupOrParentDoesNotOfferTypedOrAutomaticPlants() {
        for (choices in listOf(DeliveringPlantChoices(null, form("1000")),
            DeliveringPlantChoices(setup, form().withSalesOrg("")),
            DeliveringPlantChoices(setup, form().withSalesOrg("unknown")))) {
            assertTrue(choices.options.isEmpty())
            assertTrue(choices.matching("1000").isEmpty())
            assertNull(choices.selected)
        }
        assertTrue(CustomerCapture.deliveringPlantHelp(setup, form().withSalesOrg("")).contains("Choose Sales Organization first"))
        assertTrue(CustomerCapture.deliveringPlantHelp(null, form()).contains("reopen Add customer"))
    }

    @Test fun unknownOrOldDisplayAnswersArePreservedButNotClaimedAsSelected() {
        for (value in listOf("Cebu Production", "Cebu Production (1000)", "9999", "10")) {
            val original = form(value)
            val choices = DeliveringPlantChoices(setup, original)
            assertNull(choices.selected)
            val reopened = CustomerCapture.parseDraft(CustomerCapture.draftJson(CustomerCapture.Draft(original, null, null)))!!.form
            assertEquals(value, reopened.detail("deliveringPlantCode"))
            assertNull(DeliveringPlantChoices(setup, reopened).selected)
        }
        assertEquals("0010", DeliveringPlantChoices(setup, form("0010")).selected!!.code)
        assertNull(DeliveringPlantChoices(setup, form("010")).selected)
    }
}
