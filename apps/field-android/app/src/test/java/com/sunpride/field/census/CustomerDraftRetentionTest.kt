package com.sunpride.field.census

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class CustomerDraftRetentionTest {
    @Test fun whitespaceOnlyUnfinishedInputIsNotMistakenForAnUntouchedForm() {
        val forms = listOf(CustomerCapture.Form(firstName = " "), CustomerCapture.Form(contactPerson = " "),
            CustomerCapture.Form(shipToEmail = " "), CustomerCapture.Form(customFields = mapOf("answer" to " ")))
        for (form in forms) {
            val draft = CustomerCapture.Draft(form, null, null)
            assertFalse(draft.isEmpty())
            val restored = CustomerDrafts.parse(CustomerDrafts().keep(draft).json()).active!!
            assertEquals(form, restored.form)
        }
        assertTrue(CustomerCapture.Draft(CustomerCapture.start(null), null, null).isEmpty())
    }

    @Test fun everyFieldAndUnfinishedAnswerSurvivesCheckpointAndFreshHolder() {
        val form = CustomerCapture.Form(registeredName = "  Registered store ", tradeName = "Trade ", customerName = "Legacy ",
            firstName = "Ana ", middleName = "M ", lastName = "Cruz ", email = " unfinished@ ",
            mobileNo = "0917 ", telNo = "032 ", tin = "000- ", regionCode = "07", provinceCode = "07022",
            municipalityCode = "07306", barangayCode = "073060003", houseNo = "001 ", street1 = "Street one ",
            street2 = "Street two ", floor = "2 ", roomStallNo = "03 ", postalCode = "0600 ",
            salesOrgCode = "1000", distributionChannelCode = "10", customerGroup1Code = "001", customerGroup2Code = "002",
            customerGroupCode = "03", typeOfBusiness = "retail ", contactPerson = " ",
            details = mapOf("salesOfficeCode" to "0100 ", "deliveringPlantCode" to "P1 ", "paymentTermsCode" to "N30"),
            sameAsCustomer = false, shipToParty = "Recipient ", shipToAddress = "Address ", shipToMobileNo = "09 ",
            shipToEmail = "delivery@ ", addressEdited = true, customFields = mapOf("cf_answer" to " not finished "))
        val fix = JSONObject().put("latitude", 10.3).put("longitude", 123.9)
        val photo = byteArrayOf(1, 2, 3, 4)
        val draft = CustomerCapture.Draft(form, fix, photo)
        val holder = CustomerDraftHolder()
        var disk: String? = null
        assertTrue(holder.checkpoint(draft) { disk = it }())
        val reopened = CustomerDraftHolder().apply { restore(disk) }.draft!!
        assertEquals(form, reopened.form)
        assertEquals(fix.toString(), reopened.fix.toString())
        assertArrayEquals(photo, reopened.photo)
        assertEquals("Registered store", reopened.form.values()["registeredName"]) // submission normalization unchanged
        val saved = CustomerDrafts(active = reopened).save(reopened)
        assertEquals(form, CustomerDrafts.parse(saved.json()).saved.single().draft.form)
    }
}
