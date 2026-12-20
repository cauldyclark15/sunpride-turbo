package com.sunpride.field.census

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.util.UUID

class NameOnlyCustomerTest {
    @Test fun namesAloneAreCompleteWithoutListsLocationStreetContactOrPhone() {
        val f = CustomerCapture.Form(registeredName = "SAMPLE shop", firstName = "Sample", lastName = "Owner").withDetail("countryCode", "")
        assertTrue(CustomerCapture.missing(f, null, null, false, false).isEmpty())
        assertTrue(CustomerCapture.isComplete(f, null, null, null))
        val p = CustomerCapture.payload(UUID.randomUUID().toString(), f, null, System.currentTimeMillis(), null, null)
            .put("submitForApproval", true)
        CustomerCapture.validate(p)
        assertTrue(p.isNull("location"))
        assertFalse(p.getJSONObject("customer").has("mobileNo"))
        for (key in listOf("mobileNo", "street1", "countryCode", "taxClassificationCode", "regionCode", "provinceCode", "municipalityCode", "barangayCode", "salesOfficeCode", "contactPerson")) {
            assertFalse(key, CustomerCapture.requiredForCompletion(key))
        }
        assertEquals(setOf("registeredName", "customerName"), CustomerMaster.FIELDS.filter { it.required }.map { it.key }.toSet())
    }
    @Test fun namedCustomerStillNeedsItsNamesAndKeepsAGoodLocationWhenAvailable() {
        assertEquals(listOf("registeredName", "firstName", "lastName"), CustomerCapture.missing(CustomerCapture.Form(), null, null, false, false).map { it.key })
        val f = CustomerCapture.Form(registeredName = "SAMPLE shop", firstName = "Sample", lastName = "Owner")
        val at = System.currentTimeMillis()
        val fix = JSONObject().put("latitude",10.3).put("longitude",123.9).put("accuracyMeters",8.0).put("fixTime",at).put("provider","gps").put("mockSignal",false)
        assertEquals(10.3, CustomerCapture.payload(UUID.randomUUID().toString(), f, null, at, fix, null).getJSONObject("location").getDouble("latitude"), 0.0)
    }
}
