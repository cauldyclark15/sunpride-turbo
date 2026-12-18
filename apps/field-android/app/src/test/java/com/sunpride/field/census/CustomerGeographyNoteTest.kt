package com.sunpride.field.census

import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class CustomerGeographyNoteTest {
    private val region = "0700000000"
    private val cebu = "0702200000"
    private val bohol = "0701200000"
    private val municipality = "0730600000"
    private val barangay = "0730600003"
    private val pack = JSONObject()
        .put("regions", JSONArray().put(JSONObject().put("code", region).put("name", "Region VII")))
        .put("provinces", JSONArray()
            .put(JSONObject().put("code", cebu).put("name", "Cebu").put("regionCode", region))
            .put(JSONObject().put("code", bohol).put("name", "Bohol").put("regionCode", region)))
        .put("municipalities", JSONArray().put(JSONObject().put("code", municipality).put("name", "City of Cebu").put("provinceCode", cebu)))
        .put("barangaysComplete", true)
        .put("barangays", JSONArray().put(JSONObject().put("code", barangay).put("name", "Apas").put("municipalityCode", municipality)))
    private val geography = CustomerCapture.Geography.parse(pack)
    private val selected = CustomerCapture.Form(regionCode = region, provinceCode = cebu,
        municipalityCode = municipality, barangayCode = barangay)
    private val missingPack = "Connect once to download the Region, Province and Municipality lists."

    @Test fun missingListsStillExplainTheDownload() {
        for (form in listOf(CustomerCapture.Form(), selected)) {
            assertEquals(missingPack, CustomerCapture.geographyNote(form, null))
            assertEquals(missingPack, CustomerCapture.geographyNote(form, null, edit = true))
        }
    }

    @Test fun cachedListsNeedNoConnectionWarningBeforeOrAfterEachSelection() {
        val start = CustomerCapture.Form()
        val withRegion = start.withRegion(region)
        val withProvince = withRegion.withProvince(cebu)
        val withMunicipality = withProvince.withMunicipality(municipality, geography)
        val complete = withMunicipality.withBarangay(barangay, geography)
        for (form in listOf(start, withRegion, withProvince, withMunicipality, complete)) {
            assertNull(CustomerCapture.geographyNote(form, geography))
            assertNull(CustomerCapture.geographyNote(form, geography, edit = true))
        }
    }

    @Test fun laterSuccessfulLoadCannotKeepAnEarlierMissingListWarning() {
        var current: CustomerCapture.Geography? = null
        assertEquals(missingPack, CustomerCapture.geographyNote(selected, current))
        current = geography
        assertNull(CustomerCapture.geographyNote(selected, current))
        // A later genuine loss must not be hidden either.
        current = null
        assertEquals(missingPack, CustomerCapture.geographyNote(selected, current))
    }

    @Test fun missingBarangaysExplainOnlyThatListAndClearWhenItArrives() {
        val base = CustomerCapture.Geography.parse(JSONObject(pack.toString()).put("barangaysComplete", false))
        val addNote = CustomerCapture.geographyNote(selected, base)!!
        assertTrue(addNote.startsWith("The Barangay list for this province is not on the phone yet."))
        assertTrue(addNote.contains("Save as draft"))
        assertFalse(addNote.contains("Region, Province and Municipality"))
        val editNote = CustomerCapture.geographyNote(selected, base, edit = true)!!
        assertTrue(editNote.contains("type the place for the office to check"))
        val loaded = base.withBarangays(cebu, geography.barangaysByProvince.getValue(cebu))
        assertNull(CustomerCapture.geographyNote(selected, loaded))
        assertNull(CustomerCapture.geographyNote(selected, loaded, edit = true))
    }

    @Test fun changingToACachedProvinceOrClearingTheParentCannotKeepAnotherProvincesWarning() {
        val partial = CustomerCapture.Geography(geography.regions, geography.provinces, geography.municipalities,
            emptyMap(), mapOf(cebu to geography.barangaysByProvince.getValue(cebu)))
        val uncached = selected.withProvince(bohol)
        assertNotNull(CustomerCapture.geographyNote(uncached, partial))
        assertNull(CustomerCapture.geographyNote(uncached.withProvince(cebu), partial))
        assertNull(CustomerCapture.geographyNote(uncached.withRegion(""), partial))
    }

    @Test fun reopeningSavedListsAndSelectionsWithoutSignalNeedsNoWarning() = runBlocking {
        val savedPack = pack.toString()
        val savedDraft = CustomerCapture.draftJson(CustomerCapture.Draft(selected, null, null))
        val cached = CustomerGeographyCache.load("pack", 1000L, savedPack, 999L,
            fetch = { throw java.io.IOException("No connection") },
            save = { fail("An unavailable download cannot replace the saved lists") })
        val reopened = CustomerCapture.Geography.parse(JSONObject(cached!!))
        val restored = CustomerCapture.parseDraft(savedDraft)!!.form
        assertEquals(selected, restored)
        assertEquals("Region VII", reopened.region(restored.regionCode)?.name)
        assertEquals("Cebu", reopened.province(restored.provinceCode)?.name)
        assertEquals("City of Cebu", reopened.municipality(restored.municipalityCode)?.name)
        assertEquals("Apas", reopened.barangay(restored.municipalityCode, restored.barangayCode)?.name)
        assertNull(CustomerCapture.geographyNote(restored, reopened))
    }
}
