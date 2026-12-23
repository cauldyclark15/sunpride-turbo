package com.sunpride.field.census

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

/** SP-0431: every displayed submit error is a projection of the current answers, not a saved attempt. */
class CustomerSubmissionMarksTest {
    private val rows = CustomerMaster.CUSTOMER_FIELDS.filter { it.list != null }.map {
        CustomerMaster.RefRow(it.list!!, if (it.key in setOf("salesOfficeCode", "distributionChannelCode", "deliveringPlantCode", "customerGroup1Code", "customerGroup2Code")) "1000" else "",
            if (it.key in setOf("customerGroup1Code", "customerGroup2Code")) "40" else "",
            if (it.key == "customerGroup2Code") "G1" else "",
            when (it.key) { "salesOrgCode" -> "1000"; "distributionChannelCode" -> "40"; "customerGroup1Code" -> "G1"; "countryCode" -> "PH"; else -> "A" }, "Sample ${it.label}")
    }
    private val setup = CustomerCapture.Setup("1000", emptyList(), CustomerMaster.ReferenceIndex(rows))
    private val base = CustomerCapture.Form(registeredName = "Sample Store", firstName = "Ana", lastName = "Sample", salesOrgCode = "1000",
        distributionChannelCode = "40", customerGroup1Code = "G1")
    private val geo = CustomerCapture.Geography(
        listOf(CustomerMaster.GeoRegion("R", "Sample region")),
        listOf(CustomerMaster.GeoProvince("P", "Sample province", "R")),
        listOf(CustomerMaster.GeoMunicipality("M", "Sample town", "P")), emptyMap()
    ).withBarangays("P", listOf(CustomerMaster.GeoBarangay("B", "Sample barangay", "M")))
    private fun marks(form: CustomerCapture.Form, lists: CustomerCapture.Setup = setup, geography: CustomerCapture.Geography? = null) =
        CustomerCapture.submissionMarks(form, lists, geography, null, false)
    private fun answer(form: CustomerCapture.Form, key: String, value: String): CustomerCapture.Form {
        val json = JSONObject(CustomerCapture.draftJson(CustomerCapture.Draft(form, null, null)))
        when (key) {
            "shipToParty", "shipToAddress", "shipToMobileNo", "shipToEmail" -> json.put(key, value)
            "contactPerson" -> json.getJSONObject("form").put(key, value)
            else -> {
                json.getJSONObject("form").put(key, value)
                json.getJSONObject("details").put(key, value)
            }
        }
        return checkNotNull(CustomerCapture.parseDraft(json.toString())).form
    }

    @Test fun missingNamesClearIndependentlyAndNeverLeaveAnInvisibleCombinedNameError() {
        val empty = CustomerCapture.Form()
        assertEquals(setOf("registeredName", "firstName", "lastName"), marks(empty).keys)
        assertEquals("First Name is required.", marks(empty)["firstName"])
        val first = empty.copy(firstName = "Ana")
        assertEquals(setOf("registeredName", "lastName"), marks(first).keys)
        val person = first.copy(lastName = "Sample")
        assertEquals(setOf("registeredName"), marks(person).keys)
        assertTrue(marks(person.copy(registeredName = "Sample Store")).isEmpty())
        assertTrue(marks(base.copy(firstName = " \t")).containsKey("firstName"))
        assertFalse(marks(base).containsKey("customerName"))
        assertTrue(marks(base.copy(lastName = "")).containsKey("lastName"))
    }

    @Test fun everyTextLengthErrorClearsOnlyWhenItsCurrentAnswerFits() {
        assertTrue(marks(base).isEmpty())
        val fields = (CustomerMaster.CUSTOMER_FIELDS + CustomerMaster.NAME_FIELDS + CustomerMaster.SHIP_TO_FIELDS)
            .filter { it.kind == CustomerMaster.Kind.TEXT && it.max != null && it.key !in setOf("customerName", "customerAddress") }
        for (field in fields) {
            val separate = base.copy(sameAsCustomer = false)
            val key = field.key
            val invalid = answer(separate, key, "x".repeat(field.max!! + 1))
            assertTrue(key, marks(invalid).containsKey(key))
            // A partial correction is still invalid; unrelated edits do not dismiss the message.
            val unrelated = if (key == "tradeName") invalid.copy(telNo = "Sample") else invalid.copy(tradeName = "Another sample")
            assertTrue(key, marks(unrelated).containsKey(key))
            val corrected = answer(invalid, key, "Sample")
            assertFalse(key, marks(corrected).containsKey(key))
            assertTrue(key, marks(corrected).isEmpty())
        }
    }

    @Test fun combinedNameLengthIsAttachedToAnEditableNameAndRecheckedAfterAnyNamePartChanges() {
        val long = base.copy(firstName = "A".repeat(100), middleName = "B".repeat(100))
        assertTrue(marks(long).containsKey("lastName"))
        assertFalse(marks(long).containsKey("customerName"))
        assertTrue(marks(long.copy(middleName = "B")).isEmpty())
    }

    @Test fun formatsClearOnCorrectionOrOptionalRemovalButNotOnAnotherInvalidValue() {
        val cases = listOf(
            Triple("email", "unfinished@", "sample@example.com"),
            Triple("mobileNo", "0917", "09175550101"),
            Triple("tin", "123", "123456789"),
            Triple("postalCode", "1", "6000"),
            Triple("creditLimit", "-1", "0"),
            Triple("shipToMobileNo", "0917", "09175550202"),
            Triple("shipToEmail", "unfinished@", "sample@example.com")
        )
        for ((key, bad, good) in cases) {
            val invalid = answer(base.copy(sameAsCustomer = false), key, bad)
            assertTrue(key, marks(invalid).containsKey(key))
            assertTrue(key, marks(answer(invalid, key, "?")).containsKey(key))
            assertTrue(key, marks(answer(invalid, key, good)).isEmpty())
            assertTrue(key, marks(answer(invalid, key, "")).isEmpty())
        }
    }

    @Test fun everyListMessageRechecksTheAnswerAndParentSelections() {
        for (field in CustomerMaster.CUSTOMER_FIELDS.filter { it.list != null }) {
            val bad = answer(base, field.key, "NOT-A-CHOICE")
            assertTrue(field.key, marks(bad).containsKey(field.key))
            val good = rows.first { it.list == field.list }.code
            assertFalse(field.key, marks(answer(bad, field.key, good)).containsKey(field.key))
        }
        val office = base.withDetail("salesOfficeCode", "A")
        assertTrue(marks(office).isEmpty())
        val orgs = setup.copy(index = CustomerMaster.ReferenceIndex(rows + CustomerMaster.RefRow("sales_organization", "", "", "", "2000", "Sample other org")))
        val mismatched = office.copy(salesOrgCode = "2000")
        assertTrue(marks(mismatched, orgs).containsKey("salesOfficeCode"))
        assertFalse(marks(mismatched.withDetail("salesOfficeCode", ""), orgs).containsKey("salesOfficeCode"))
        assertTrue(marks(office, orgs).isEmpty())
    }

    @Test fun geographyMessagesRecheckCurrentSelectionsAndNewlyDownloadedLists() {
        val valid = base.copy(regionCode = "R", provinceCode = "P", municipalityCode = "M", barangayCode = "B")
        for (key in listOf("regionCode", "provinceCode", "municipalityCode", "barangayCode")) {
            assertTrue(key, marks(answer(valid, key, "unknown"), geography = geo).containsKey(key))
            assertTrue(key, marks(valid, geography = geo).isEmpty())
        }
        val emptyGeo = CustomerCapture.Geography(emptyList(), emptyList(), emptyList(), emptyMap())
        assertTrue(marks(valid, geography = emptyGeo).isNotEmpty())
        assertTrue(marks(valid, geography = geo).isEmpty())
    }

    @Test fun copiedDeliveryMessagesFollowTheirEditableSourceAndCopyToggle() {
        val invalid = base.copy(email = "unfinished@", mobileNo = "0917", shipToEmail = "other@", shipToMobileNo = "09")
        assertEquals(setOf("email", "mobileNo"), marks(invalid).keys)
        val fixed = invalid.copy(email = "sample@example.com", mobileNo = "09175550101")
        assertTrue(marks(fixed).isEmpty())
        assertEquals(setOf("shipToEmail", "shipToMobileNo"), marks(fixed.copy(sameAsCustomer = false)).keys)
        assertTrue(marks(fixed.copy(sameAsCustomer = false, shipToEmail = "", shipToMobileNo = "")).isEmpty())
    }

    @Test fun everyAdditionalQuestionMessageClearsAndNewInvalidAnswersRemainVisible() {
        val photo = "data:image/jpeg;base64,/9j/2Q=="
        val cases = listOf(Triple("text", "x".repeat(501), "Sample"), Triple("number", "not a number", "0"),
            Triple("date", "2026-02-30", "2026-12-23"), Triple("choice", "unknown", "Sample"),
            Triple("boolean", "unknown", "false"), Triple("photo", "not a picture", photo))
        for ((kind, bad, good) in cases) {
            val key = "cf_" + "a".repeat(32)
            val lists = setup.copy(enrollmentFields = listOf(EnrollmentFields.Field(key, "Sample answer", kind, listOf("Sample"), emptyList(), emptyList())))
            assertEquals(setOf("customFields.$key"), marks(base.copy(customFields = mapOf(key to bad)), lists).keys)
            assertTrue(kind, marks(base.copy(customFields = mapOf(key to good)), lists).isEmpty())
            assertTrue(kind, marks(base.copy(customFields = mapOf(key to "")), lists).isEmpty())
        }
    }
}
