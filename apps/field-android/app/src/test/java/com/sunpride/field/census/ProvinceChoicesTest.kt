package com.sunpride.field.census

import org.junit.Assert.*
import org.junit.Test

/** Synthetic choice-state proof, not evidence of a particular person's form or phone. */
class ProvinceChoicesTest {
    private val g = CustomerCapture.Geography(
        listOf(CustomerMaster.GeoRegion("07", "Central Visayas"), CustomerMaster.GeoRegion("08", "Eastern Visayas")),
        listOf(CustomerMaster.GeoProvince("0702200000", "Cebu", "07"),
            CustomerMaster.GeoProvince("0704600000", "Bohol", "07"),
            CustomerMaster.GeoProvince("0800000001", "Sample Eastern Province", "08")), emptyList(), emptyMap())
    private fun form(province: String = "", region: String = "07") = CustomerCapture.Form(regionCode = region, provinceCode = province)

    @Test fun officialChoicesAreVisibleWithoutSearchingAndNoProvinceIsGuessed() {
        val choices = ProvinceChoices(g, form())
        assertEquals(listOf("0704600000", "0702200000"), choices.matching("").map { it.code })
        assertNull(choices.selected)
        val single = ProvinceChoices(g, form(region = "08"))
        assertEquals(1, single.options.size)
        assertNull(single.selected)
        for (region in listOf("", "unknown")) assertTrue(ProvinceChoices(g, form(region = region)).options.isEmpty())
        assertTrue(ProvinceChoices(null, form()).options.isEmpty())
    }

    @Test fun searchingByNameOrCodeOnlyFiltersAndCannotClearAnExistingChoice() {
        val choices = ProvinceChoices(g, form("0702200000"))
        assertEquals("0702200000", choices.matching("CEBU 0702200000").single().code)
        assertEquals("0704600000", choices.matching("bohol").single().code)
        for (query in listOf("0800000001", "unknown", "Sample Eastern Province")) assertTrue(choices.matching(query).isEmpty())
        assertEquals("0702200000", choices.selected!!.code)
        assertNull(ProvinceChoices(g, form()).selected)
        val changed = form("0702200000").withRegion("08")
        assertEquals("", changed.provinceCode)
        assertNull(ProvinceChoices(g, changed).selected)
        assertEquals(listOf("0800000001"), ProvinceChoices(g, changed).options.map { it.code })
    }

    @Test fun unknownAndWrongParentAnswersRemainVisibleForCorrectionNotOfficiallySelected() {
        for (value in listOf("unknown", "07022", "0800000001")) {
            val original = form(value)
            val reopened = CustomerCapture.parseDraft(CustomerCapture.draftJson(CustomerCapture.Draft(original, null, null)))!!.form
            assertEquals(value, reopened.provinceCode)
            assertNull(ProvinceChoices(g, reopened).selected)
            assertEquals(value, CustomerCapture.resolveGeography(reopened, g).provinceCode)
        }
        val recovered = CustomerCapture.resolveGeography(form("Cebu"), g)
        assertEquals("0702200000", ProvinceChoices(g, recovered).selected!!.code)
    }
}
