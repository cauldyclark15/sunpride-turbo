package com.sunpride.field.census

import com.sunpride.field.storage.StoreScope
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.File
import java.util.Base64
import java.util.UUID

/** SP-0170 Add customer: dependent pickers, conditional required fields, payload and outbox checks. */
class CustomerCaptureTest {
    private val config: JSONObject by lazy {
        var dir: File? = File(System.getProperty("user.dir")).absoluteFile
        while (dir != null) {
            val f = File(dir, "packages/customer-master/fixtures/android-parity.json")
            if (f.isFile) {
                val lists = JSONObject(f.readText()).getJSONArray("lists")
                return@lazy JSONObject().put("customerMaster", JSONObject().put("salesOrgCode", "1000")
                    .put("provinceCodes", JSONArray(listOf("0702200000"))).put("lists", lists))
            }
            dir = dir.parentFile
        }
        error("fixture not found")
    }
    private val setup by lazy { CustomerCapture.setup(config)!! }
    private fun plain(value: Any?): Any? = when (value) {
        is JSONObject -> value.keys().asSequence().associateWith { plain(value.get(it)) }
        is JSONArray -> (0 until value.length()).map { plain(value.get(it)) }
        is Number -> value.toDouble()
        JSONObject.NULL -> null
        else -> value
    }
    private val pack = JSONObject()
        .put("regions", JSONArray().put(JSONObject().put("code", "0700000000").put("name", "Region VII (Central Visayas)"))
            .put(JSONObject().put("code", "1300000000").put("name", "NCR")))
        .put("provinces", JSONArray().put(JSONObject().put("code", "0702200000").put("name", "Cebu").put("regionCode", "0700000000"))
            .put(JSONObject().put("code", "0704600000").put("name", "Bohol").put("regionCode", "0700000000")))
        .put("municipalities", JSONArray()
            .put(JSONObject().put("code", "0730600000").put("name", "City of Cebu").put("provinceCode", "0702200000"))
            .put(JSONObject().put("code", "0731100000").put("name", "City of Mandaue").put("provinceCode", "0702200000"))
            .put(JSONObject().put("code", "0701200000").put("name", "Tagbilaran").put("provinceCode", "0704600000")))
        .put("postalCodes", JSONArray().put(JSONObject().put("municipalityCode", "0730600000").put("code", "6000"))
            .put(JSONObject().put("municipalityCode", "0731100000").put("code", "6014")).put(JSONObject().put("municipalityCode", "0731100000").put("code", "6015")))
    private val cebuBarangays = JSONObject().put("provinceCode", "0702200000").put("barangays", JSONArray()
        .put(JSONObject().put("code", "0730600003").put("name", "Apas").put("municipalityCode", "0730600000"))
        .put(JSONObject().put("code", "0731100001").put("name", "Alang-alang").put("municipalityCode", "0731100000")))
    private val geography by lazy {
        CustomerCapture.Geography.parse(pack).withBarangays("0702200000", CustomerCapture.Geography.barangays(cebuBarangays))
    }
    private fun complete() = CustomerCapture.start(setup, "Aling Nena Store").copy(registeredName = "Aling Nena Store Inc.", firstName = "Aling Nena", lastName = "Store", mobileNo = "0917 555 0101",
        regionCode = "0700000000", provinceCode = "0702200000", municipalityCode = "0730600000", barangayCode = "0730600003",
        houseNo = "12", street1 = "Gorordo Ave", postalCode = "6000", distributionChannelCode = "41", customerGroup1Code = "RSF",
        customerGroup2Code = "RSS", customerGroupCode = "74", typeOfBusiness = "Sole Proprietor", contactPerson = "Nena Cruz",
        details = mapOf("taxClassificationCode" to "1", "salesOfficeCode" to "100",
            "paymentTermsCode" to "0003", "pricingProcedureCode" to "2", "deliveringPlantCode" to "1000"))
    private val fix = JSONObject().put("latitude", 10.3312).put("longitude", 123.9056).put("accuracyMeters", 9.0)
        .put("fixTime", 5000L).put("provider", "gps").put("mockSignal", false)
    private val jpeg = Base64.getEncoder().encodeToString(byteArrayOf(0xff.toByte(), 0xd8.toByte(), 0xff.toByte(), 0xd9.toByte()))

    @Test fun draftCanBeEditedButCompletenessIsStillRequiredBeforeApprovalSubmission() {
        val missingStreet = complete().copy(registeredName = "", street1 = "", mobileNo = "0917")
        val draft = CustomerCapture.Draft(missingStreet, fix, Base64.getDecoder().decode(jpeg))
        val stored = CustomerDrafts.parse(CustomerDrafts().save(draft).json())
        val reopened = stored.open(stored.saved.single().id)
        val form = reopened.active!!.form
        assertTrue(CustomerCapture.missing(form, setup, geography, true, true).any { it.key == "registeredName" })
        val premature = CustomerCapture.payload(UUID.randomUUID().toString(), form, geography, 5000L, fix, jpeg)
        assertThrows(IllegalArgumentException::class.java) { CensusRules.validate(premature) }
        val corrected = form.copy(registeredName = "Aling Nena Store Inc.", street1 = "Gorordo Ave", mobileNo = "09175550101")
        assertTrue(CustomerCapture.missing(corrected, setup, geography, true, true).isEmpty())
        assertTrue(CustomerCapture.draftErrors(corrected, setup, geography, 10.3312, 123.9056).isEmpty())
        val submitted = CustomerCapture.payload(UUID.randomUUID().toString(), corrected, geography, 5000L, fix, jpeg)
        val intent = CensusRules.intent(StoreScope("account", "device", "scope"), submitted, 5000L)
        assertEquals(CensusRules.KIND, intent.kind)
        assertEquals("Gorordo Ave", JSONObject(intent.serializedOperation).getJSONObject("payload").getJSONObject("customer").getString("street1"))
        assertTrue(reopened.keep(draft.copy(form = corrected)).clear().saved.isEmpty())
    }

    @Test fun confirmedSearchTextFillsOnlyAnEmptyRegisteredName() {
        val form = CustomerCapture.start(setup).copy(firstName = "Ana", lastName = "Cruz", tradeName = "Corner shop")
        val confirmed = CustomerCapture.useSearchedRegisteredName(form, "  Sample Store Inc.  ")
        assertEquals(form.copy(registeredName = "Sample Store Inc."), confirmed)
        assertSame(confirmed, CustomerCapture.useSearchedRegisteredName(confirmed, "Another search"))
        assertEquals("", CustomerCapture.start(setup).customerName)
        assertEquals("", form.registeredName)
        assertEquals(200, CustomerCapture.useSearchedRegisteredName(form, "A".repeat(201)).registeredName.length)
    }

    @Test fun registeredNamesSurviveDraftReopenAndImmutableOutboxWithoutAnAlphabetOnlyRule() {
        for (name in listOf("A", "7-Eleven #12", "Peña & O’Neil's Store (Cebu)", "商店", "A".repeat(200))) {
            val f = complete().copy(registeredName = name)
            val book = CustomerDrafts.parse(CustomerDrafts().save(CustomerCapture.Draft(f, fix, null)).json())
            val reopened = book.open(book.saved.single().id).active!!.form
            assertEquals(name, reopened.registeredName)
            assertTrue(CustomerCapture.missing(reopened, setup, geography, true, false).isEmpty())
            assertTrue(CustomerCapture.draftErrors(reopened, setup, geography, 10.3312, 123.9056).isEmpty())
            val p = CustomerCapture.payload(UUID.randomUUID().toString(), reopened, geography, 5000L, fix, null)
            val operation = CensusRules.intent(StoreScope("account", "device", "scope"), p, 5000L)
            val queued = JSONObject(operation.serializedOperation).getJSONObject("payload")
            assertEquals(CustomerCapture.normalizeText("registeredName", name), queued.getJSONObject("customer").getString("registeredName"))
            assertEquals(queued.getJSONObject("customer").getString("registeredName"), queued.getString("name"))
            assertEquals("Aling Nena Store", queued.getJSONObject("customer").getString("customerName"))
        }
    }

    @Test fun visibleRegisteredNameWinsOverAConflictingDraftDetailThroughValidationAndOutbox() {
        for (hidden in listOf("", " ", "Earlier store name")) {
            // The draft decoder accepts main fields in details as well as form.
            // A hidden duplicate must not replace the answer shown in the actual control.
            val form = complete().copy(details = complete().details + ("registeredName" to hidden))
            assertEquals(form.registeredName, form.values()["registeredName"])
            val disk = CustomerCapture.draftJson(CustomerCapture.Draft(form, fix, null))
            val restored = CustomerCapture.parseDraft(disk)!!.form
            assertEquals(form.registeredName, restored.registeredName)
            assertTrue(CustomerCapture.missing(restored, setup, geography, true, false).isEmpty())
            val edited = restored.copy(registeredName = "Peña & Sons #7")
            val book = CustomerDrafts().save(CustomerCapture.Draft(edited, fix, null))
            val reopened = CustomerDrafts.parse(book.json()).open(book.saved.single().id).active!!.form
            assertEquals(edited.registeredName, reopened.registeredName)
            val payload = CustomerCapture.payload(UUID.randomUUID().toString(), reopened, geography, 5000L, fix, null)
            val queued = JSONObject(CensusRules.intent(StoreScope("account", "device", "scope"), payload, 5000L).serializedOperation)
                .getJSONObject("payload")
            assertEquals("Peña & Sons #7", queued.getJSONObject("customer").getString("registeredName"))
            assertEquals("Peña & Sons #7", queued.getString("name"))
        }
    }

    @Test fun duplicateDraftDetailsCannotShadowOtherDedicatedControls() {
        val form = complete()
        val mainKeys = form.values().keys - form.details.keys - "countryCode"
        val shadowed = form.copy(details = form.details + mainKeys.associateWith { "" })
        assertEquals(form.values(), shadowed.values())
        assertEquals("1", shadowed.values()["taxClassificationCode"])
        assertEquals("0003", shadowed.values()["paymentTermsCode"])
        assertEquals("PH", shadowed.values()["countryCode"])
    }

    @Test fun aHiddenDraftNameCannotSupplyAClearedVisibleRegisteredName() {
        val form = complete().copy(registeredName = "", details = complete().details + ("registeredName" to "Hidden store"))
        val missing = CustomerCapture.missing(form, setup, geography, true, false)
        assertEquals("registeredName", missing.single().key)
        assertFalse(form.values().containsKey("registeredName"))
        val payload = CustomerCapture.payload(UUID.randomUUID().toString(), form, geography, 5000L, fix, null)
        assertThrows(IllegalArgumentException::class.java) { CensusRules.validate(payload) }
    }

    @Test fun missingRegisteredNameGivesARecoveryWithoutInventingItFromAnotherName() {
        for (blank in listOf("", " ", "\t\n")) {
            val f = complete().copy(registeredName = blank, tradeName = "Sample trading name")
            val book = CustomerDrafts.parse(CustomerDrafts().save(CustomerCapture.Draft(f, null, null)).json())
            val reopened = book.open(book.saved.single().id).active!!.form
            val missing = CustomerCapture.missing(reopened, setup, geography, false, false).single()
            assertEquals("registeredName", missing.key)
            assertEquals(CustomerCapture.REGISTERED_NAME_REQUIRED, missing.message)
            assertTrue(missing.message.contains("Save as draft"))
            assertEquals(blank, reopened.registeredName) // unfinished input is kept verbatim
            val premature = CustomerCapture.payload(UUID.randomUUID().toString(), reopened, geography, 5000L, null, null)
            assertThrows(IllegalArgumentException::class.java) { CensusRules.validate(premature) }
            val corrected = CustomerCapture.useSearchedRegisteredName(reopened, "Sample Store Inc.")
            assertTrue(CustomerCapture.missing(corrected, setup, geography, false, false).isEmpty())
            CensusRules.validate(CustomerCapture.payload(UUID.randomUUID().toString(), corrected, geography, 5000L, null, null))
        }
    }

    @Test fun customerNameBecomesTheDeliveryContactOnlyAfterConfirmation() {
        val form = complete().copy(firstName = "  María José  ", middleName = "Peña", lastName = "O’Neil", contactPerson = "")
        assertEquals("María José Peña O’Neil", CustomerCapture.contactPersonSuggestion(form))
        assertEquals("", form.contactPerson)
        assertEquals("", CustomerCapture.shipTo(form, geography)["contactPerson"])
        val confirmed = CustomerCapture.useCustomerNameAsContact(form)
        assertEquals(form.copy(contactPerson = "María José Peña O’Neil"), confirmed)
        assertNull(CustomerCapture.contactPersonSuggestion(confirmed))
        // A later name edit must not replace the separately confirmed delivery contact.
        val renamed = confirmed.copy(firstName = "Changed")
        assertSame(renamed, CustomerCapture.useCustomerNameAsContact(renamed))
        val differentContact = form.copy(contactPerson = "Delivery manager")
        assertSame(differentContact, CustomerCapture.useCustomerNameAsContact(differentContact))
        val unnamed = CustomerCapture.Form(registeredName = "Not a person's name", tradeName = "A store")
        assertNull(CustomerCapture.contactPersonSuggestion(unnamed))
        assertSame(unnamed, CustomerCapture.useCustomerNameAsContact(unnamed))
        val legacy = CustomerCapture.Form(customerName = "Ana Cruz")
        assertEquals("Ana Cruz", CustomerCapture.useCustomerNameAsContact(legacy).contactPerson)
        val tooLong = form.copy(firstName = "A".repeat(150), middleName = "", lastName = "B")
        assertNull(CustomerCapture.contactPersonSuggestion(tooLong))
        assertSame(tooLong, CustomerCapture.useCustomerNameAsContact(tooLong))
    }

    @Test fun confirmedAndDifferentDeliveryContactsSurviveDraftReopenAndImmutableOutbox() {
        for (same in listOf(true, false)) for (contact in listOf("A", "Peña & O’Neil", "王小明", "A".repeat(150))) {
            val base = complete().copy(contactPerson = "", sameAsCustomer = same,
                shipToParty = "Sample warehouse", shipToAddress = "Sample delivery address",
                shipToMobileNo = "09175550202", shipToEmail = "delivery@example.ph")
            for (form in listOf(CustomerCapture.useCustomerNameAsContact(base), base.copy(contactPerson = contact))) {
                val book = CustomerDrafts().save(CustomerCapture.Draft(form, fix, null))
                val reopened = CustomerDrafts.parse(book.json()).open(book.saved.single().id).active!!.form
                assertEquals(form.contactPerson, reopened.contactPerson)
                assertTrue(CustomerCapture.missing(reopened, setup, geography, true, false).none { it.key == "contactPerson" })
                assertTrue(CustomerCapture.draftErrors(reopened, setup, geography, 10.3312, 123.9056).isEmpty())
                val payload = CustomerCapture.payload(UUID.randomUUID().toString(), reopened, geography, 5000L, fix, null)
                    .put("submitForApproval", true)
                val intent = CensusRules.intent(StoreScope("account", "device", "scope"), payload, 5000L)
                val queued = JSONObject(intent.serializedOperation).getJSONObject("payload")
                CensusRules.validate(queued)
                val expected = CustomerCapture.normalizeText("contactPerson", form.contactPerson)
                assertEquals(expected, queued.getString("ownerName"))
                val ship = queued.getJSONObject("customer").getJSONArray("shipTos").getJSONObject(0)
                assertEquals(expected, ship.getString("contactPerson"))
                assertEquals(same, ship.getBoolean("sameAsCustomer"))
                assertEquals(plain(payload), plain(queued))
            }
        }
    }

    @Test fun missingDeliveryContactOffersDraftRecoveryWithoutWaivingCompletionOrGuessing() {
        for (same in listOf(true, false)) for (blank in listOf("", " ", "\t\n")) {
            val form = complete().copy(contactPerson = blank, sameAsCustomer = same,
                shipToParty = "Sample warehouse", shipToAddress = "Sample delivery address", shipToMobileNo = "09175550202")
            val book = CustomerDrafts().save(CustomerCapture.Draft(form, fix, null))
            val reopened = CustomerDrafts.parse(book.json()).open(book.saved.single().id).active!!.form
            val missing = CustomerCapture.missing(reopened, setup, geography, true, false).single()
            assertEquals("contactPerson", missing.key)
            assertEquals(CustomerCapture.CONTACT_PERSON_REQUIRED, missing.message)
            assertTrue(missing.message.contains("Use customer name"))
            assertTrue(missing.message.contains("Save as draft"))
            assertTrue(reopened.contactPerson.isBlank())
            assertFalse(CustomerCapture.isComplete(reopened, setup, geography, fix))
            val payload = CustomerCapture.payload(UUID.randomUUID().toString(), reopened, geography, 5000L, fix, null)
                .put("submitForApproval", true)
            assertThrows(IllegalArgumentException::class.java) { CensusRules.validate(payload) }
            val corrected = CustomerCapture.useCustomerNameAsContact(reopened)
            assertTrue(CustomerCapture.missing(corrected, setup, geography, true, false).isEmpty())
            assertTrue(CustomerCapture.isComplete(corrected, setup, geography, fix))
            CensusRules.validate(CustomerCapture.payload(UUID.randomUUID().toString(), corrected, geography, 5000L, fix, null)
                .put("submitForApproval", true))
        }
    }

    @Test fun optionalStorePhotoSurvivesDraftAndImmutableOutbox() {
        assertTrue(CustomerCapture.missing(complete(), setup, geography, true, false).isEmpty())
        val restored = CustomerCapture.parseDraft(CustomerCapture.draftJson(CustomerCapture.Draft(complete(), fix, null)))!!
        assertNull(restored.photo)
        for (photo in listOf(null, "")) {
            val p = CustomerCapture.payload(UUID.randomUUID().toString(), restored.form, geography, 5000L, restored.fix, photo)
            assertFalse(p.has("photoJpegBase64"))
            val intent = CensusRules.intent(StoreScope("account", "device", "scope"), p, 5000L)
            assertFalse(JSONObject(intent.serializedOperation).getJSONObject("payload").has("photoJpegBase64"))
            p.put("photoJpegBase64", JSONObject.NULL); CensusRules.validate(p)
            p.put("photoJpegBase64", ""); CensusRules.validate(p)
        }
        val p = CustomerCapture.payload(UUID.randomUUID().toString(), complete(), geography, 5000L, fix, jpeg)
        for (bad in listOf<Any>(false, "invalid", Base64.getEncoder().encodeToString(byteArrayOf(1, 2, 3, 4)),
            Base64.getEncoder().encodeToString(ByteArray(CensusRules.MAX_PHOTO_BYTES + 1)))) {
            assertThrows(IllegalArgumentException::class.java) { CensusRules.validate(JSONObject(p.toString()).put("photoJpegBase64", bad)) }
        }
        CensusRules.validate(p)
        assertEquals(jpeg, p.getString("photoJpegBase64"))
    }

    @Test fun weakOldAndMissingLocationSurviveDraftAndImmutableOutbox() {
        val now = 2_000_000L
        val weak = JSONObject(fix.toString()).put("accuracyMeters", 500.0).put("fixTime", now - 1_800_000L)
        assertTrue(CustomerLocation.usable(weak, now))
        assertTrue(CustomerCapture.missing(complete(), setup, geography, false, true).isEmpty())
        assertTrue(CustomerCapture.draftErrors(complete(), setup, geography, null, null).isEmpty())
        for (reading in listOf(weak, null, JSONObject(weak.toString()).put("fixTime", now - 1_800_001L),
            JSONObject(weak.toString()).put("accuracyMeters", 501.0))) {
            val kept = CustomerCapture.parseDraft(CustomerCapture.draftJson(CustomerCapture.Draft(complete(), reading, byteArrayOf(1, 2))))!!
            assertEquals(complete(), kept.form)
            val p = CustomerCapture.payload(UUID.randomUUID().toString(), kept.form, geography, now, kept.fix, jpeg)
            CensusRules.validate(p)
            val intent = CensusRules.intent(StoreScope("account", "device", "scope"), p, now)
            val saved = JSONObject(intent.serializedOperation).getJSONObject("payload")
            assertEquals(plain(p), plain(saved))
            assertEquals(reading !== weak, saved.isNull("location"))
        }
        val strong = JSONObject(weak.toString()).put("accuracyMeters", 30.0)
        assertSame(strong, CustomerLocation.best(strong, weak, now))
        assertSame(strong, CustomerLocation.best(strong, null, now))
        assertSame(strong, CustomerLocation.best(strong, JSONObject(weak.toString()).put("mockSignal", true), now))
        assertSame(strong, CustomerLocation.best(weak, strong, now))
    }

    @Test fun separateNamesAreRequiredAndSurviveDraftPayloadAndOutbox() {
        val f = complete().copy(firstName = "María José", middleName = "Peña", lastName = "O’Neil")
        assertEquals("First Name *", CustomerCapture.formLabel("firstName"))
        assertEquals("Middle Name", CustomerCapture.formLabel("middleName"))
        assertEquals("Last Name *", CustomerCapture.formLabel("lastName"))
        val restored = CustomerCapture.parseDraft(CustomerCapture.draftJson(CustomerCapture.Draft(f, fix, null)))!!.form
        assertEquals(f, restored)
        val p = CustomerCapture.payload(UUID.randomUUID().toString(), restored, geography, 5000L, fix, jpeg)
        CensusRules.validate(p)
        val c = p.getJSONObject("customer")
        assertEquals("María José", c.getString("firstName")); assertEquals("Peña", c.getString("middleName")); assertEquals("O’Neil", c.getString("lastName"))
        assertEquals("María José Peña O’Neil", c.getString("customerName"))
        assertEquals(c.getString("customerName"), c.getJSONArray("shipTos").getJSONObject(0).getString("shipToParty"))
        assertTrue(CustomerCapture.missing(f.copy(middleName = ""), setup, geography, true, true).isEmpty())
        val blank = f.copy(firstName = " \t ", lastName = "", middleName = "")
        assertEquals(listOf("firstName", "lastName"), CustomerCapture.missing(blank, setup, geography, true, true).map { it.key })
        val bad = CustomerCapture.payload(UUID.randomUUID().toString(), blank, geography, 5000L, fix, jpeg)
        assertTrue(runCatching { CensusRules.validate(bad) }.isFailure)
        assertTrue(CustomerCapture.draftErrors(f.copy(firstName = "A".repeat(200)), setup, geography, 10.33, 123.9).any { it.field == "lastName" && it.code == "too_long" })
        // Pending payloads from an older build remain replayable; legacy text is never split.
        val old = JSONObject(p.toString()).also { o -> CustomerMaster.NAME_FIELDS.forEach { o.getJSONObject("customer").remove(it.key) } }
        CensusRules.validate(old)
        val legacy = CustomerCapture.parseDraft(CustomerCapture.draftJson(CustomerCapture.Draft(CustomerCapture.Form(customerName = "CRUZ, María José"), null, null)))!!.form
        assertEquals("CRUZ, María José", legacy.customerName)
        assertEquals("", legacy.firstName); assertEquals("", legacy.lastName)
    }

    @Test fun setupReadsListsAndDefaultsTheAgentsSalesOrganization() {
        assertEquals("1000", setup.salesOrgCode)
        assertEquals(listOf("0702200000"), setup.provinceCodes)
        assertEquals("1000", CustomerCapture.start(setup).salesOrgCode)
        assertNull(CustomerCapture.setup(JSONObject().put("channels", JSONArray()))) // old server: no customer lists
        // Unknown default is not invented.
        val other = CustomerCapture.setup(JSONObject(config.toString()).also { it.getJSONObject("customerMaster").put("salesOrgCode", "9999") })!!
        assertEquals("", CustomerCapture.start(other).salesOrgCode)
        assertEquals(listOf("SFI (1000)", "ARI (2000)"), CustomerCapture.salesOrgs(setup).map { it.label })
    }

    @Test fun everyListedPaymentTermSurvivesDraftReopenAndSubmissionWithoutChangingItsCode() {
        val terms = CustomerCapture.refOptions(setup.options("payment_terms"))
        assertEquals(5, terms.size)
        assertTrue(terms.any { it.code == "0003" && it.label == "Due in 7 days (0003)" })
        for (term in terms) {
            val form = complete().withDetail("paymentTermsCode", term.code)
            val saved = CustomerDrafts.parse(CustomerDrafts().save(CustomerCapture.Draft(form, fix, null)).json())
            val restored = saved.open(saved.saved.single().id).active!!.form
            assertEquals(term.code, restored.detail("paymentTermsCode"))
            assertTrue(CustomerCapture.missing(restored, setup, geography, true, false).isEmpty())
            assertTrue(CustomerCapture.draftErrors(restored, setup, geography, 10.3312, 123.9056).isEmpty())
            val payload = CustomerCapture.payload(UUID.randomUUID().toString(), restored, geography, 5000L, fix, null)
                .put("submitForApproval", true)
            val intent = CensusRules.intent(StoreScope("account", "device", "scope"), payload, 5000L)
            val queued = JSONObject(intent.serializedOperation).getJSONObject("payload")
            assertTrue(queued.getBoolean("submitForApproval"))
            assertEquals(plain(payload), plain(queued))
            assertEquals(term.code, queued.getJSONObject("customer").get("paymentTermsCode"))
        }
    }

    @Test fun blankAndUnlistedPaymentTermsStayEditableInDraftsButCannotCompleteEnrollment() {
        for (term in listOf("", " \t ", "Due in 7 days", "Due in 7 days (0003)", "3", "UNKNOWN")) {
            val form = complete().withDetail("paymentTermsCode", term)
            val book = CustomerDrafts.parse(CustomerDrafts().save(CustomerCapture.Draft(form, fix, null)).json())
            val restored = book.open(book.saved.single().id).active!!.form
            assertEquals(term, restored.detail("paymentTermsCode"))
            assertFalse(CustomerCapture.isComplete(restored, setup, geography, fix))
            if (term.isBlank()) assertTrue(CustomerCapture.missing(restored, setup, geography, true, false).any { it.key == "paymentTermsCode" })
            else assertTrue(CustomerCapture.draftErrors(restored, setup, geography, 10.3312, 123.9056)
                .any { it.field == "paymentTermsCode" && it.code == "invalid_option" })
            val corrected = restored.withDetail("paymentTermsCode", "0003")
            assertTrue(CustomerCapture.missing(corrected, setup, geography, true, false).isEmpty())
            assertTrue(CustomerCapture.draftErrors(corrected, setup, geography, 10.3312, 123.9056).isEmpty())
            CensusRules.validate(CustomerCapture.payload(UUID.randomUUID().toString(), corrected, geography, 5000L, fix, null))
        }
    }

    @Test fun absentPaymentListNeverInventsTermsOrChangesTheSavedDraft() {
        val cfg = JSONObject(config.toString())
        val rows = cfg.getJSONObject("customerMaster").getJSONArray("lists")
        val withoutTerms = JSONArray()
        for (i in 0 until rows.length()) if (rows.getJSONObject(i).getString("list") != "payment_terms") withoutTerms.put(rows.getJSONObject(i))
        cfg.getJSONObject("customerMaster").put("lists", withoutTerms)
        val unavailable = CustomerCapture.setup(cfg)!!
        assertTrue(unavailable.options("payment_terms").isEmpty())
        val form = CustomerCapture.start(unavailable).copy(registeredName = "Sample Store", firstName = "Ana")
        assertEquals("", form.detail("paymentTermsCode"))
        val saved = CustomerCapture.parseDraft(CustomerCapture.draftJson(CustomerCapture.Draft(form, null, null)))!!.form
        assertEquals(form, saved)
        assertTrue(CustomerCapture.missing(saved, unavailable, geography, false, false).any { it.key == "paymentTermsCode" })
        assertFalse(CustomerCapture.isComplete(complete(), unavailable, geography, fix))
    }

    @Test fun geographyPickersAreDependentAndClearChildren() {
        val g = geography
        assertEquals(listOf("Bohol", "Cebu"), g.provincesOf("0700000000").map { it.name })
        assertEquals(emptyList<Any>(), g.provincesOf(""))
        assertEquals(listOf("City of Cebu", "City of Mandaue"), g.municipalitiesOf("0702200000").map { it.name })
        assertEquals(listOf("Apas"), g.barangaysOf("0730600000")!!.map { it.name })
        assertNull("Bohol barangays are not on the phone", g.barangaysOf("0701200000"))
        val f = complete()
        val noProvince = f.withRegion("1300000000")
        assertEquals(listOf("", "", "", ""), listOf(noProvince.provinceCode, noProvince.municipalityCode, noProvince.barangayCode, noProvince.postalCode))
        val mandaue = f.withMunicipality("0731100000", g)
        assertEquals("", mandaue.barangayCode); assertEquals("two postal codes: agent chooses", "", mandaue.postalCode)
        assertEquals("one postal code fills itself", "6000", f.withProvince("0704600000").withMunicipality("0730600000", g).postalCode)
        assertSame(f, f.withRegion(f.regionCode))
        assertEquals("Apas", g.resolve(f).barangay?.name)
    }

    @Test fun typedMunicipalityDraftAnswersRecoverOnlyAnExactOfficialMatchAndQueueTheCode() {
        for (answer in listOf("0730600000", " city of cebu ", "City of Cebu (0730600000)")) {
            val typed = complete().copy(municipalityCode = answer)
            // Validation and serialization must recover the same exact saved answer as the screen,
            // even when submission happens before the screen's recovery effect.
            assertTrue(answer, CustomerCapture.draftErrors(typed, setup, geography, 10.3312, 123.9056).isEmpty())
            assertTrue(CustomerCapture.isComplete(typed, setup, geography, fix))
            assertEquals("0730600000", CustomerCapture.customer(typed, geography).getString("municipalityCode"))
            val stored = CustomerDrafts.parse(CustomerDrafts().save(CustomerCapture.Draft(typed, fix, null)).json())
            val reopened = stored.open(stored.saved.single().id)
            assertEquals(answer, reopened.active!!.form.municipalityCode)
            val corrected = CustomerCapture.resolveMunicipality(reopened.active.form, geography)
            assertEquals(complete(), corrected) // Keep the chosen parents, barangay, ZIP and every other answer.
            assertTrue(CustomerCapture.missing(corrected, setup, geography, true, false).isEmpty())
            assertTrue(CustomerCapture.draftErrors(corrected, setup, geography, 10.3312, 123.9056).isEmpty())
            val updated = reopened.keep(reopened.active.copy(form = corrected))
            assertEquals(reopened.activeId, updated.activeId)
            val kept = CustomerDrafts.parse(updated.json()).active!!.form
            val payload = CustomerCapture.payload(UUID.randomUUID().toString(), kept, geography, 5000L, fix, null)
                .put("submitForApproval", true)
            val intent = CensusRules.intent(StoreScope("account", "device", "scope"), payload, 5000L)
            val sent = JSONObject(intent.serializedOperation).getJSONObject("payload")
            assertEquals("0730600000", sent.getJSONObject("customer").getString("municipalityCode"))
            assertEquals("0730600003", sent.getJSONObject("customer").getString("barangayCode"))
            assertEquals("0702200000", sent.getJSONObject("customer").getString("provinceCode"))
            assertEquals(plain(payload), plain(sent))
            assertEquals(answer, reopened.active.form.municipalityCode) // Original immutable draft is not rewritten.
        }
    }

    @Test fun municipalityRecoveryKeepsBarangayRecoveryWhenItsPackArrivesLater() {
        val typed = complete().copy(municipalityCode = " city of cebu ", barangayCode = " apas ", postalCode = "0123")
        val saved = CustomerDrafts.parse(CustomerDrafts().save(CustomerCapture.Draft(typed, fix, null)).json())
        val reopened = saved.open(saved.saved.single().id)
        val base = CustomerCapture.Geography.parse(pack)
        val municipality = CustomerCapture.resolveMunicipality(reopened.active!!.form, base)
        assertEquals("0730600000", municipality.municipalityCode)
        assertEquals(" apas ", municipality.barangayCode)
        assertSame(municipality, CustomerCapture.resolveBarangay(municipality, base))
        assertEquals("0702200000", CustomerCapture.barangayProvinceToDownload(municipality, base))
        val corrected = CustomerCapture.resolveBarangay(CustomerCapture.resolveMunicipality(municipality, geography), geography)
        assertEquals(complete().copy(postalCode = "0123"), corrected)
        assertNull(CustomerCapture.barangayProvinceToDownload(corrected, geography))
        assertTrue(CustomerCapture.missing(corrected, setup, geography, true, false).isEmpty())
        assertTrue(CustomerCapture.draftErrors(corrected, setup, geography, 10.3312, 123.9056).isEmpty())
        val kept = CustomerDrafts.parse(reopened.keep(reopened.active.copy(form = corrected)).json()).active!!.form
        val payload = CustomerCapture.payload(UUID.randomUUID().toString(), kept, geography, 5000L, fix, null)
            .put("submitForApproval", true)
        val intent = CensusRules.intent(StoreScope("account", "device", "scope"), payload, 5000L)
        val sent = JSONObject(intent.serializedOperation).getJSONObject("payload")
        assertEquals("0730600000", sent.getJSONObject("customer").getString("municipalityCode"))
        assertEquals("0730600003", sent.getJSONObject("customer").getString("barangayCode"))
        assertEquals("0123", sent.getJSONObject("customer").getString("postalCode"))
        assertEquals(plain(payload), plain(sent))
        assertEquals(typed, reopened.active.form)
    }

    @Test fun municipalityRecoveryNeverGuessesUnknownAmbiguousOrWrongParentAnswers() {
        val ambiguous = CustomerCapture.Geography(geography.regions, geography.provinces,
            geography.municipalities + CustomerMaster.GeoMunicipality("0730699000", "City of Cebu", "0702200000"), emptyMap())
        val cases = listOf(
            complete().copy(municipalityCode = "Not listed") to geography,
            complete().copy(municipalityCode = "City of") to geography,
            complete().copy(municipalityCode = "730600000") to geography, // Do not restore missing leading zeroes.
            complete().copy(municipalityCode = "Wrong place (0730600000)") to geography,
            complete().copy(municipalityCode = "City of Cebu") to ambiguous,
            complete().copy(municipalityCode = "City of Cebu", provinceCode = "") to geography,
            complete().copy(municipalityCode = "City of Cebu", provinceCode = "0704600000") to geography,
            complete().copy(municipalityCode = "City of Cebu", regionCode = "1300000000") to geography,
            complete().copy(municipalityCode = "0701200000") to geography,
        )
        for ((form, geo) in cases) {
            assertSame(form, CustomerCapture.resolveMunicipality(form, geo))
            assertTrue(form.toString(), CustomerCapture.draftErrors(form, setup, geo, 10.3312, 123.9056).any {
                it.field == "municipalityCode"
            })
            assertEquals(form, CustomerCapture.parseDraft(CustomerCapture.draftJson(CustomerCapture.Draft(form, null, null)))!!.form)
        }
        val typed = complete().copy(municipalityCode = "City of Cebu")
        assertSame(typed, CustomerCapture.resolveMunicipality(typed, null))
        val noMunicipalities = CustomerCapture.Geography(geography.regions, geography.provinces, emptyList(), emptyMap())
        assertSame(typed, CustomerCapture.resolveMunicipality(typed, noMunicipalities))
        assertSame(typed, CustomerCapture.resolveMunicipality(typed, CustomerCapture.Geography(emptyList(), geography.provinces, geography.municipalities, emptyMap())))
    }

    @Test fun municipalityGuidanceDistinguishesParentsMissingListsAndUnrecognizedSavedAnswers() {
        val empty = CustomerCapture.Form()
        assertTrue(CustomerCapture.municipalityHelp(empty, null).contains("reopen Add customer"))
        assertTrue(CustomerCapture.municipalityHelp(empty, geography).contains("Choose Region and Province first"))
        assertTrue(CustomerCapture.municipalityHelp(empty.copy(regionCode = "0700000000"), geography).contains("Choose a Province"))
        assertTrue(CustomerCapture.municipalityHelp(complete().copy(regionCode = "1300000000"), geography).contains("Choose a Province"))
        val noMunicipalities = CustomerCapture.Geography(geography.regions, geography.provinces, emptyList(), emptyMap())
        assertTrue(CustomerCapture.municipalityHelp(complete(), noMunicipalities).contains("municipality list for this Province"))
        assertTrue(CustomerCapture.municipalityHelp(complete().copy(municipalityCode = "Unknown town"), geography).contains("saved Municipality is not in"))
        assertTrue(CustomerCapture.municipalityHelp(complete(), geography).contains("Search text alone does not select a place"))
        assertTrue(CustomerCapture.municipalityHelp(complete(), geography).contains("Changing Province clears Municipality"))
    }

    @Test fun municipalitySearchAndReplacementPreserveParentsAndClearOnlyItsChildren() {
        val before = complete().withMunicipality("", geography)
        val choices = geography.municipalitiesOf(before.provinceCode).map { it.code to it.name }
        for (search in listOf("city cebu", "0730600000", "0730600000 Cebu")) {
            val choice = requireNotNull(pickerConfirmation(choices, search))
            assertEquals("", before.municipalityCode) // Filtering never selects a municipality.
            val selected = before.withMunicipality(choice.first, geography)
            assertEquals(complete().copy(barangayCode = ""), selected)
        }
        assertNull(pickerConfirmation(choices, "City"))
        assertNull(pickerConfirmation(choices, "Tagbilaran")) // Municipality of another province.
        val changed = complete().withMunicipality("0731100000", geography)
        assertEquals("0731100000", changed.municipalityCode)
        assertEquals("", changed.barangayCode)
        assertEquals("", changed.postalCode)
        assertEquals("0702200000", changed.provinceCode)
        assertEquals("0700000000", changed.regionCode)
        assertEquals("Aling Nena Store Inc.", changed.registeredName)
        assertEquals("", complete().withProvince("0704600000").municipalityCode)
        assertEquals("", complete().withRegion("1300000000").municipalityCode)
    }

    @Test fun blankMunicipalityCanBeDraftedButCannotBeSubmittedOrGuessedFromOneOption() {
        val oneOption = CustomerCapture.Geography(geography.regions, geography.provinces, listOf(geography.municipalities.first()), emptyMap())
        for (blank in listOf("", " ", "\t\n")) {
            val form = complete().copy(municipalityCode = blank)
            val restored = CustomerCapture.parseDraft(CustomerCapture.draftJson(CustomerCapture.Draft(form, null, null)))!!.form
            assertEquals(blank, restored.municipalityCode)
            assertSame(restored, CustomerCapture.resolveMunicipality(restored, oneOption))
            assertTrue(CustomerCapture.missing(restored, setup, geography, true, false).any { it.key == "municipalityCode" })
            assertThrows(IllegalArgumentException::class.java) {
                CensusRules.validate(CustomerCapture.payload(UUID.randomUUID().toString(), restored, geography, 5000L, fix, null))
            }
        }
        for (blank in listOf(null, JSONObject.NULL, "", " ")) {
            val payload = CustomerCapture.payload(UUID.randomUUID().toString(), complete(), geography, 5000L, fix, null)
            if (blank == null) payload.getJSONObject("customer").remove("municipalityCode") else payload.getJSONObject("customer").put("municipalityCode", blank)
            assertThrows(IllegalArgumentException::class.java) { CensusRules.validate(payload) }
        }
    }

    @Test fun provinceSelectionSurvivesDraftReopenAndTheImmutableOutboxWithLeadingZeroes() {
        val choices = geography.provincesOf(complete().regionCode).map { it.code to it.name }
        for (search in listOf("cebu", "0702200000")) {
            val before = complete().withProvince("")
            val choice = requireNotNull(pickerConfirmation(choices, search))
            assertEquals("", before.provinceCode) // searching/confirming is not an automatic form mutation
            val picked = before.withProvince(choice.first).withMunicipality("0730600000", geography).withBarangay("0730600003", geography)
            val book = CustomerDrafts.parse(CustomerDrafts().save(CustomerCapture.Draft(picked, fix, null)).json())
            val reopened = book.open(book.saved.single().id).active!!.form
            assertEquals("0702200000", reopened.provinceCode)
            assertTrue(CustomerCapture.missing(reopened, setup, geography, true, false).isEmpty())
            assertTrue(CustomerCapture.draftErrors(reopened, setup, geography, 10.3312, 123.9056).isEmpty())
            val payload = CustomerCapture.payload(UUID.randomUUID().toString(), reopened, geography, 5000L, fix, null)
            val intent = CensusRules.intent(StoreScope("account", "device", "scope"), payload, 5000L)
            val customer = JSONObject(intent.serializedOperation).getJSONObject("payload").getJSONObject("customer")
            assertEquals("0702200000", customer.getString("provinceCode"))
            assertEquals("0730600000", customer.getString("municipalityCode"))
            assertEquals("0730600003", customer.getString("barangayCode"))
        }
    }

    @Test fun exactLegacyGeographyAnswersReopenValidateAndQueueAsOfficialCodes() {
        for (province in listOf("Cebu", " cEbU ", "Cebu (0702200000)", "0702200000")) {
            val original = complete().copy(provinceCode = province)
            val book = CustomerDrafts.parse(CustomerDrafts().save(CustomerCapture.Draft(original, fix, null)).json())
            val reopened = book.open(book.saved.single().id).active!!.form
            assertEquals(province, reopened.provinceCode) // keep the original draft until it is used
            assertTrue(province, CustomerCapture.draftErrors(reopened, setup, geography, 10.3312, 123.9056).isEmpty())
            assertTrue(CustomerCapture.isComplete(reopened, setup, geography, fix))
            val payload = CustomerCapture.payload(UUID.randomUUID().toString(), reopened, geography, 5000L, fix, null)
            val intent = CensusRules.intent(StoreScope("account", "device", "scope"), payload, 5000L)
            val queued = JSONObject(intent.serializedOperation).getJSONObject("payload")
            assertEquals("0702200000", queued.getJSONObject("customer").getString("provinceCode"))
            assertEquals("0730600000", queued.getJSONObject("customer").getString("municipalityCode"))
            assertEquals("0730600003", queued.getJSONObject("customer").getString("barangayCode"))
            assertEquals("12 Gorordo Ave, Apas, City of Cebu, Cebu 6000", queued.getString("address"))
        }
        // The other geography controls used to allow the same typed-answer path.
        val typed = complete().copy(regionCode = "Region VII (Central Visayas)", provinceCode = "Cebu",
            municipalityCode = "City of Cebu", barangayCode = "Apas")
        assertTrue(CustomerCapture.draftErrors(typed, setup, geography, 10.3312, 123.9056).isEmpty())
        val customer = CustomerCapture.customer(typed, geography)
        for (key in listOf("regionCode", "provinceCode", "municipalityCode", "barangayCode"))
            assertEquals(complete().values()[key], customer.getString(key))
    }

    @Test fun legacyProvinceRecoveryNeverGuessesFromSearchOrChangesAConflictingParent() {
        for (value in listOf("Ceb", "07022", "702200000", "unknown province", "", " \t ")) {
            val old = complete().copy(provinceCode = value)
            assertFalse(value, CustomerCapture.isComplete(old, setup, geography, fix))
            val customer = CustomerCapture.customer(old, geography)
            assertEquals(value.trim(), customer.optString("provinceCode"))
        }
        val wrongParent = complete().copy(regionCode = "1300000000", provinceCode = "Cebu")
        assertTrue(CustomerCapture.draftErrors(wrongParent, setup, geography, 10.3312, 123.9056).any { it.field == "provinceCode" })
        assertEquals("Cebu", CustomerCapture.customer(wrongParent, geography).getString("provinceCode"))
        val ambiguous = CustomerCapture.Geography(geography.regions,
            geography.provinces + CustomerMaster.GeoProvince("sample-duplicate", "Cebu", "0700000000"),
            geography.municipalities, emptyMap(), geography.barangaysByProvince)
        assertFalse(CustomerCapture.isComplete(complete().copy(provinceCode = "Cebu"), setup, ambiguous, fix))
        assertEquals("Cebu", CustomerCapture.customer(complete().copy(provinceCode = "Cebu"), ambiguous).getString("provinceCode"))
        assertEquals("Cebu", CustomerCapture.customer(complete().copy(provinceCode = "Cebu"), null).getString("provinceCode"))
        val noParent = complete().copy(regionCode = "", provinceCode = "Cebu")
        assertTrue(CustomerCapture.missing(noParent, setup, geography, true, false).any { it.key == "regionCode" })
        assertEquals("Cebu", CustomerCapture.customer(noParent, geography).getString("provinceCode"))
    }

    @Test fun provinceGuidanceExplainsParentsMissingListsAndUnknownSavedAnswersWithoutChangingThem() {
        val empty = CustomerCapture.Form()
        assertTrue(CustomerCapture.provinceHelp(empty, geography).contains("Choose Region first"))
        assertTrue(CustomerCapture.provinceHelp(empty.copy(regionCode = "unknown"), geography).contains("Choose Region first"))
        assertTrue(CustomerCapture.provinceHelp(complete(), null).contains("reopen Add customer"))
        val noProvinces = CustomerCapture.Geography(geography.regions, emptyList(), emptyList(), emptyMap())
        assertTrue(CustomerCapture.provinceHelp(complete(), noProvinces).contains("province list for this Region"))
        assertTrue(CustomerCapture.provinceHelp(complete(), geography).contains("Search only filters the list"))
        val old = complete().copy(provinceCode = "unlisted province")
        assertTrue(CustomerCapture.provinceHelp(old, geography).contains("saved Province is not in"))
        assertEquals("unlisted province", CustomerCapture.parseDraft(CustomerCapture.draftJson(CustomerCapture.Draft(old, null, null)))!!.form.provinceCode)
        assertTrue(CustomerCapture.draftErrors(old, setup, geography, 10.3312, 123.9056).any { it.field == "provinceCode" })
    }

    @Test fun blankProvinceCanBeKeptInADraftButStillNeedsASelectionBeforeSubmission() {
        for (blank in listOf("", " ", "\t\n")) {
            val f = complete().copy(provinceCode = blank)
            val restored = CustomerCapture.parseDraft(CustomerCapture.draftJson(CustomerCapture.Draft(f, null, null)))!!.form
            assertEquals(blank, restored.provinceCode)
            assertTrue(CustomerCapture.missing(restored, setup, geography, true, false).any { it.key == "provinceCode" })
            assertThrows(IllegalArgumentException::class.java) {
                CensusRules.validate(CustomerCapture.payload(UUID.randomUUID().toString(), restored, geography, 5000L, fix, null))
            }
        }
        for (blank in listOf(null, JSONObject.NULL, "", " ")) {
            val payload = CustomerCapture.payload(UUID.randomUUID().toString(), complete(), geography, 5000L, fix, null)
            if (blank == null) payload.getJSONObject("customer").remove("provinceCode") else payload.getJSONObject("customer").put("provinceCode", blank)
            assertThrows(IllegalArgumentException::class.java) { CensusRules.validate(payload) }
        }
        val changedRegion = complete().withRegion("1300000000")
        assertEquals("", changedRegion.provinceCode)
        assertEquals("", changedRegion.municipalityCode)
        assertEquals("", changedRegion.barangayCode)
        assertEquals("", changedRegion.postalCode)
        assertEquals("Aling Nena Store Inc.", changedRegion.registeredName)
    }

    @Test fun restoredProvinceRequestsBarangaysWhenGeographyArrivesWithoutAnotherProvinceEdit() {
        val restored = CustomerCapture.parseDraft(CustomerCapture.draftJson(CustomerCapture.Draft(complete(), null, null)))!!.form
        assertNull(CustomerCapture.barangayProvinceToDownload(restored, null))
        val base = CustomerCapture.Geography.parse(pack)
        assertEquals("0702200000", CustomerCapture.barangayProvinceToDownload(restored, base))
        assertNull(CustomerCapture.barangayProvinceToDownload(restored, geography))
        val other = restored.withProvince("0704600000").withMunicipality("0701200000", base)
        assertEquals("0704600000", CustomerCapture.barangayProvinceToDownload(other, geography))
        assertNull(CustomerCapture.barangayProvinceToDownload(restored.copy(provinceCode = "unknown"), base))
        assertNull(CustomerCapture.barangayProvinceToDownload(restored.copy(provinceCode = ""), base))
    }

    @Test fun legacyProvinceRecoveryRequestsMissingBarangaysAndResolvesThemAfterDownload() {
        val original = complete().copy(provinceCode = "Cebu", barangayCode = " apas ", postalCode = "0123")
        val reopened = CustomerCapture.parseDraft(CustomerCapture.draftJson(CustomerCapture.Draft(original, fix, null)))!!.form
        assertEquals(reopened, CustomerCapture.resolveGeography(reopened, null))
        assertNull(CustomerCapture.barangayProvinceToDownload(reopened, null))
        val base = CustomerCapture.Geography.parse(pack)
        val provinceResolved = CustomerCapture.resolveGeography(reopened, base)
        assertEquals(original.copy(provinceCode = "0702200000"), provinceResolved)
        assertEquals("0702200000", CustomerCapture.barangayProvinceToDownload(provinceResolved, base))
        val resolved = CustomerCapture.resolveBarangay(CustomerCapture.resolveGeography(provinceResolved, geography), geography)
        assertEquals(complete().copy(postalCode = "0123"), resolved)
        assertNull(CustomerCapture.barangayProvinceToDownload(resolved, geography))
        val persisted = CustomerCapture.parseDraft(CustomerCapture.draftJson(CustomerCapture.Draft(resolved, fix, null)))!!.form
        assertTrue(CustomerCapture.draftErrors(persisted, setup, geography, 10.3312, 123.9056).isEmpty())
        val operation = CensusRules.intent(StoreScope("account", "device", "scope"),
            CustomerCapture.payload(UUID.randomUUID().toString(), persisted, geography, 5000L, fix, null), 5000L)
        val customer = JSONObject(operation.serializedOperation).getJSONObject("payload").getJSONObject("customer")
        assertEquals("0702200000", customer.getString("provinceCode"))
        assertEquals("0730600003", customer.getString("barangayCode"))
        assertEquals("0123", customer.getString("postalCode"))
    }

    @Test fun legacyProvinceMunicipalityAndBarangayRecoverTogetherAcrossListArrival() {
        val original = complete().copy(provinceCode = " cEbU ", municipalityCode = " city of cebu ",
            barangayCode = " apas ", postalCode = "0123")
        val saved = CustomerDrafts.parse(CustomerDrafts().save(CustomerCapture.Draft(original, fix, null)).json())
        val reopened = saved.open(saved.saved.single().id)
        fun recover(form: CustomerCapture.Form, geo: CustomerCapture.Geography?) =
            CustomerCapture.resolveBarangay(CustomerCapture.resolveMunicipality(
                CustomerCapture.resolveGeography(form, geo), geo), geo)
        assertEquals(original, recover(reopened.active!!.form, null))
        val base = CustomerCapture.Geography.parse(pack)
        val parents = recover(reopened.active.form, base)
        assertEquals(original.copy(provinceCode = "0702200000", municipalityCode = "0730600000"), parents)
        assertEquals("0702200000", CustomerCapture.barangayProvinceToDownload(parents, base))
        val resolved = recover(parents, geography)
        assertEquals(complete().copy(postalCode = "0123"), resolved)
        assertNull(CustomerCapture.barangayProvinceToDownload(resolved, geography))
        assertTrue(CustomerCapture.missing(resolved, setup, geography, true, false).isEmpty())
        assertTrue(CustomerCapture.draftErrors(resolved, setup, geography, 10.3312, 123.9056).isEmpty())
        assertTrue(CustomerCapture.isComplete(resolved, setup, geography, fix))
        val updated = reopened.keep(reopened.active.copy(form = resolved))
        assertEquals(reopened.activeId, updated.activeId)
        val persisted = CustomerDrafts.parse(updated.json()).active!!.form
        val payload = CustomerCapture.payload(UUID.randomUUID().toString(), persisted, geography, 5000L, fix, null)
            .put("submitForApproval", true)
        val operation = CensusRules.intent(StoreScope("account", "device", "scope"), payload, 5000L)
        val sent = JSONObject(operation.serializedOperation).getJSONObject("payload")
        val customer = sent.getJSONObject("customer")
        assertEquals("0702200000", customer.getString("provinceCode"))
        assertEquals("0730600000", customer.getString("municipalityCode"))
        assertEquals("0730600003", customer.getString("barangayCode"))
        assertEquals("0123", customer.getString("postalCode"))
        assertEquals(plain(payload), plain(sent))
        assertEquals(original, reopened.active.form)
    }

    @Test fun exactOlderBarangayAnswersRecoverAfterDraftReopenAndKeepOfficialOutboxCodes() {
        for (answer in listOf("Apas", " apas ", "Apas (0730600003)", " 0730600003 ", "0730600003")) {
            val original = complete().copy(barangayCode = answer, postalCode = "0123")
            val saved = CustomerCapture.parseDraft(CustomerCapture.draftJson(CustomerCapture.Draft(original, fix, null)))!!
            // Submission now recovers the same exact answer as the restored form, without
            // depending on the screen effect having run before validation or serialization.
            assertTrue(answer, CustomerCapture.draftErrors(saved.form, setup, geography, 10.33, 123.9).isEmpty())
            assertTrue(CustomerCapture.isComplete(saved.form, setup, geography, fix))
            assertEquals("0730600003", CustomerCapture.customer(saved.form, geography).getString("barangayCode"))
            val resolved = CustomerCapture.resolveBarangay(saved.form, geography)
            assertEquals(original.copy(barangayCode = "0730600003"), resolved)
            assertTrue(CustomerCapture.missing(resolved, setup, geography, true, false).isEmpty())
            assertTrue(CustomerCapture.draftErrors(resolved, setup, geography, 10.33, 123.9).isEmpty())
            val book = CustomerDrafts.parse(CustomerDrafts().save(saved.copy(form = resolved)).json())
            val reopened = book.open(book.saved.single().id).active!!.form
            val payload = CustomerCapture.payload(UUID.randomUUID().toString(), reopened, geography, 5000L, fix, null)
                .put("submitForApproval", true)
            val operation = CensusRules.intent(StoreScope("account", "device", "scope"), payload, 5000L)
            val queued = JSONObject(operation.serializedOperation).getJSONObject("payload")
            assertEquals("0730600003", queued.getJSONObject("customer").get("barangayCode"))
            assertEquals("0123", queued.getJSONObject("customer").get("postalCode"))
            assertEquals(plain(payload), plain(queued))
        }
    }

    @Test fun barangayRecoveryNeverGuessesMissingPartialAmbiguousOrForeignAnswers() {
        for (answer in listOf("", " ", "Apa", "unknown", "Alang-alang", "0731100001", "730600003")) {
            val input = complete().copy(barangayCode = answer)
            assertSame(answer, input, CustomerCapture.resolveBarangay(input, geography))
            if (answer.isNotBlank()) assertTrue(CustomerCapture.draftErrors(input, setup, geography, 10.33, 123.9).any { it.field == "barangayCode" })
        }
        val typed = complete().copy(barangayCode = "Apas")
        for (input in listOf(typed.copy(regionCode = "1300000000"), typed.copy(provinceCode = "0704600000"),
            typed.copy(municipalityCode = "0731100000"), typed.copy(municipalityCode = "")))
            assertSame(input, CustomerCapture.resolveBarangay(input, geography))
        assertSame(typed, CustomerCapture.resolveBarangay(typed, null))
        assertSame(typed, CustomerCapture.resolveBarangay(typed, CustomerCapture.Geography.parse(pack)))
        val ambiguous = geography.withBarangays("0702200000", listOf(
            CustomerMaster.GeoBarangay("0730600003", "Apas", "0730600000"),
            CustomerMaster.GeoBarangay("0730600099", "Apas", "0730600000")))
        assertSame(typed, CustomerCapture.resolveBarangay(typed, ambiguous))
        // Even a one-item list must not fill a blank answer without a choice.
        assertEquals("", CustomerCapture.resolveBarangay(complete().copy(barangayCode = ""), geography).barangayCode)
    }

    @Test fun barangayNameOrCodeSelectionKeepsLeadingZeroesAndChangingTownClearsIt() {
        val choices = geography.barangaysOf(complete().municipalityCode)!!.map { it.code to it.name }
        val blank = complete().copy(barangayCode = "")
        for (query in listOf("apas", "0730600003")) {
            val picked = requireNotNull(pickerConfirmation(choices, query))
            assertEquals("", blank.barangayCode)
            val chosen = blank.withBarangay(picked.first, geography)
            assertEquals("0730600003", chosen.barangayCode)
            assertTrue(CustomerCapture.missing(chosen, setup, geography, true, false).isEmpty())
            assertEquals("", chosen.withMunicipality("0731100000", geography).barangayCode)
        }
        for (answer in listOf("", " ", "\t\n")) {
            val input = complete().copy(barangayCode = answer)
            val reopened = CustomerCapture.parseDraft(CustomerCapture.draftJson(CustomerCapture.Draft(input, null, null)))!!.form
            assertEquals(answer, reopened.barangayCode)
            assertTrue(CustomerCapture.missing(reopened, setup, geography, true, false).any { it.key == "barangayCode" })
            assertThrows(IllegalArgumentException::class.java) {
                CensusRules.validate(CustomerCapture.payload(UUID.randomUUID().toString(), reopened, geography, 5000L, fix, null))
            }
        }
        for (answer in listOf(null, JSONObject.NULL)) {
            val payload = CustomerCapture.payload(UUID.randomUUID().toString(), complete(), geography, 5000L, fix, null)
            if (answer == null) payload.getJSONObject("customer").remove("barangayCode") else payload.getJSONObject("customer").put("barangayCode", answer)
            assertThrows(IllegalArgumentException::class.java) { CensusRules.validate(payload) }
        }
    }

    @Test fun barangayGuidanceExplainsParentsDownloadsPreviousAnswersAndExplicitSelection() {
        assertTrue(CustomerCapture.barangayHelp(complete(), null).contains("reopen Add customer"))
        assertTrue(CustomerCapture.barangayHelp(CustomerCapture.Form(), geography).contains("Choose Region"))
        assertTrue(CustomerCapture.barangayHelp(complete().copy(provinceCode = ""), geography).contains("Choose Province"))
        assertTrue(CustomerCapture.barangayHelp(complete().copy(municipalityCode = ""), geography).contains("Choose Municipality"))
        assertTrue(CustomerCapture.barangayHelp(complete(), CustomerCapture.Geography.parse(pack)).contains("download it"))
        assertTrue(CustomerCapture.barangayHelp(complete(), geography.withBarangays("0702200000", emptyList())).contains("Save as draft"))
        assertTrue(CustomerCapture.barangayHelp(complete().copy(barangayCode = "unlisted"), geography).contains("saved Barangay is not in"))
        assertTrue(CustomerCapture.barangayHelp(complete(), geography).contains("Search text alone does not select"))
        assertFalse(CustomerCapture.barangayHelp(complete(), geography).contains("for the office"))
    }

    @Test fun barangayAutofillUsesAreaMetadataAndNeverGuessesAmongUnknownAreas() {
        val packWithAreas = JSONObject(pack.toString())
        packWithAreas.getJSONArray("postalCodes").getJSONObject(1).put("area", "Alang-alang")
        val g = CustomerCapture.Geography.parse(packWithAreas).withBarangays("0702200000", CustomerCapture.Geography.barangays(cebuBarangays))
        val selected = complete().withMunicipality("0731100000", g).withBarangay("0731100001", g)
        assertEquals("6014", selected.postalCode)
        assertEquals("6014 Alang-alang", g.postalOptionsOf("0731100000").first().label)
        assertEquals("", selected.withBarangay("unknown", g).postalCode)
        assertEquals("6000", complete().copy(barangayCode = "", postalCode = "").withBarangay("0730600003", g).postalCode)
        val manual = selected.copy(postalCode = "9999")
        assertSame(manual, manual.withBarangay(manual.barangayCode, g))
        assertEquals("9999", CustomerCapture.parseDraft(CustomerCapture.draftJson(CustomerCapture.Draft(manual, fix, null)))!!.form.postalCode)
        assertEquals("", selected.withBarangay("", g).postalCode)
    }

    @Test fun postalCanBeBlankOrManualThroughSaveDraftAndOutbox() {
        assertEquals("Postal Code", CustomerCapture.formLabel("postalCode"))
        for (postal in listOf("", " \t ", "9999", "0123")) {
            val f = complete().copy(postalCode = postal)
            assertTrue(CustomerCapture.missing(f, setup, geography, true, true).isEmpty())
            assertTrue(CustomerCapture.draftErrors(f, setup, geography, 10.33, 123.9).isEmpty())
            val restored = CustomerCapture.parseDraft(CustomerCapture.draftJson(CustomerCapture.Draft(f, fix, null)))!!.form
            val p = CustomerCapture.payload(UUID.randomUUID().toString(), restored, geography, 5000L, fix, jpeg)
            CensusRules.validate(p)
            assertEquals(postal.trim(), p.getJSONObject("customer").optString("postalCode"))
        }
        val p = CustomerCapture.payload(UUID.randomUUID().toString(), complete(), geography, 5000L, fix, jpeg)
        for (blank in listOf(null, JSONObject.NULL, "", " \t ")) {
            val c = JSONObject(p.toString())
            if (blank == null) c.getJSONObject("customer").remove("postalCode") else c.getJSONObject("customer").put("postalCode", blank)
            CensusRules.validate(c)
        }
        for (invalid in listOf("123", "12345", "6a00", "１２３４")) {
            val c = JSONObject(p.toString()).also { it.getJSONObject("customer").put("postalCode", invalid) }
            assertTrue(invalid, runCatching { CensusRules.validate(c) }.isFailure)
        }
    }

    @Test fun channelChainIsDependentAndClearsGroups() {
        val f = complete()
        assertTrue(CustomerCapture.channels(setup, f).any { it.label == "Route Sales (41)" })
        assertEquals(listOf("20", "70", "80"), CustomerCapture.channels(setup, f.withSalesOrg("2000")).map { it.code })
        val ch = f.withChannel("30")
        assertEquals(listOf("", ""), listOf(ch.customerGroup1Code, ch.customerGroup2Code))
        assertEquals("", f.withGroup1("RSD").customerGroup2Code)
        assertTrue(CustomerCapture.group2s(setup, f).any { it.code == "RSS" })
        assertEquals(emptyList<Any>(), CustomerCapture.group1s(setup, f.withChannel("")))
    }

    @Test fun recognizableTypedGroupAnswersCanCompleteEnrollmentAndKeepCanonicalOutboxBytes() {
        for (answer in listOf(" rss ", "Sari-Sari Store", "Sari-Sari Store (RSS)")) {
            val kept = CustomerCapture.parseDraft(CustomerCapture.draftJson(CustomerCapture.Draft(
                complete().copy(customerGroup2Code = answer), fix, null)))!!
            val corrected = CustomerCapture.resolveAssignment(kept.form, setup)
            assertTrue(CustomerCapture.missing(corrected, setup, geography, true, false).isEmpty())
            assertTrue(CustomerCapture.draftErrors(corrected, setup, geography, 10.3312, 123.9056).isEmpty())
            val payload = CustomerCapture.payload(UUID.randomUUID().toString(), corrected, geography, 5000L, kept.fix, null)
                .put("submitForApproval", true)
            CensusRules.validate(payload)
            val intent = CensusRules.intent(StoreScope("account", "device", "scope"), payload, 5000L)
            val sent = JSONObject(intent.serializedOperation).getJSONObject("payload")
            assertEquals("RSS", sent.getJSONObject("customer").getString("customerGroup2Code"))
            assertTrue(sent.getBoolean("submitForApproval"))
            assertEquals(plain(payload), plain(sent))
        }
    }

    @Test fun conditionalRequiredFollowsTheChain() {
        fun missing(f: CustomerCapture.Form) = CustomerCapture.missing(f, setup, geography, hasFix = true, hasPhoto = true).map { it.key }
        assertEquals(emptyList<String>(), missing(complete()))
        val route = complete().copy(customerGroup1Code = "", customerGroup2Code = "")
        assertEquals(listOf("customerGroup1Code", "customerGroup2Code"), missing(route))
        // Services (50): no Grp 1 and no Grp 2.
        assertEquals(emptyList<String>(), missing(complete().withChannel("50")))
        // Food Service (20): Grp 1 but no Grp 2.
        val food = complete().withChannel("20")
        assertEquals(listOf("customerGroup1Code"), missing(food))
        val g1 = CustomerCapture.group1s(setup, food).first().code
        assertEquals(emptyList<String>(), missing(food.withGroup1(g1)))
        // SP-0184: missing offline geography must not submit an incomplete profile for an Admin.
        val bohol = complete().withProvince("0704600000").withMunicipality("0701200000", geography)
        assertEquals(listOf("barangayCode"), missing(bohol))
        assertEquals(listOf("barangayCode"), missing(complete().copy(barangayCode = "")))
        val blank = CustomerCapture.missing(CustomerCapture.Form(), setup, geography, hasFix = false, hasPhoto = false)
        assertEquals(listOf("registeredName", "firstName", "lastName", "mobileNo", "taxClassificationCode", "regionCode", "provinceCode", "municipalityCode", "barangayCode",
            "salesOrgCode", "salesOfficeCode", "distributionChannelCode", "customerGroup1Code", "customerGroup2Code", "customerGroupCode", "typeOfBusiness",
            "paymentTermsCode", "pricingProcedureCode", "deliveringPlantCode", "contactPerson"), blank.map { it.key })
        assertEquals(CustomerCapture.REGISTERED_NAME_REQUIRED, blank.first().message)
        assertEquals(CustomerCapture.CONTACT_PERSON_REQUIRED, blank.first { it.key == "contactPerson" }.message)
    }

    @Test fun longerTinBranchesSurviveDraftPayloadAndOutbox() {
        for (tin in listOf("001-002-003-0012", "0010020030012", "001-002-003-00123", "00100200300123")) {
            val f = complete().copy(tin = tin)
            val restored = CustomerCapture.parseDraft(CustomerCapture.draftJson(CustomerCapture.Draft(f, fix, null)))!!.form
            assertEquals(tin, restored.tin)
            assertTrue(CustomerCapture.draftErrors(restored, setup, geography, 10.3312, 123.9056).isEmpty())
            val payload = CustomerCapture.payload(UUID.randomUUID().toString(), restored, geography, 5000L, fix, null)
            CensusRules.validate(payload)
            val intent = CensusRules.intent(StoreScope("account", "device", "scope"), payload, 5000L)
            val queued = JSONObject(intent.serializedOperation).getJSONObject("payload").getJSONObject("customer")
            assertEquals(tin, queued.getString("tin"))
            assertEquals(if (tin.replace("-", "").length == 13) "001-002-003-0012" else "001-002-003-00123",
                CustomerMaster.normalizeTin(queued.getString("tin")))
        }
    }

    @Test fun mobileFormatsSurviveDraftReopenAndBothShipToOutboxes() {
        for (mobile in listOf("9175550101", "639175550101", "  +63 (917) 555 - 0101  ", "+63\u00a0917\u202f555\u20070101")) {
            for (same in listOf(true, false)) {
                val f = complete().copy(mobileNo = mobile, sameAsCustomer = same, shipToParty = "Sample delivery",
                    shipToAddress = "Sample address", shipToMobileNo = mobile)
                val book = CustomerDrafts.parse(CustomerDrafts().save(CustomerCapture.Draft(f, fix, null)).json())
                val reopened = book.open(book.saved.single().id).active!!.form
                assertEquals(mobile, reopened.mobileNo) // drafts retain typing; the outbox still normalizes below
                assertTrue(CustomerCapture.missing(reopened, setup, geography, true, false).isEmpty())
                assertTrue(CustomerCapture.draftErrors(reopened, setup, geography, 10.3312, 123.9056).isEmpty())
                assertTrue(CustomerCapture.isComplete(reopened, setup, geography, fix))
                val p = CustomerCapture.payload(UUID.randomUUID().toString(), reopened, geography, 5000L, fix, null)
                val intent = CensusRules.intent(StoreScope("account", "device", "scope"), p, 5000L)
                val queued = JSONObject(intent.serializedOperation).getJSONObject("payload")
                val customer = queued.getJSONObject("customer")
                assertEquals(mobile.trim(), customer.getString("mobileNo"))
                assertEquals("09175550101", CustomerMaster.normalizePhMobile(customer.getString("mobileNo")))
                assertEquals("09175550101", CustomerMaster.normalizePhMobile(customer.getJSONArray("shipTos").getJSONObject(0).getString("mobileNo")))
                assertEquals(mobile.trim(), queued.getString("ownerPhone"))
            }
        }
    }

    @Test fun missingMobileGuidanceIdentifiesTheCustomerOrDeliverySection() {
        val customerMissing = complete().copy(mobileNo = "", sameAsCustomer = false, shipToParty = "Sample delivery",
            shipToAddress = "Sample address", shipToMobileNo = "09175550202")
        assertEquals(listOf(CustomerCapture.Missing("mobileNo", CustomerCapture.CUSTOMER_MOBILE_REQUIRED)),
            CustomerCapture.missing(customerMissing, setup, geography, true, false))
        val deliveryMissing = customerMissing.copy(mobileNo = "09175550101", shipToMobileNo = "")
        assertEquals(listOf(CustomerCapture.Missing("shipToMobileNo", CustomerCapture.DELIVERY_MOBILE_REQUIRED)),
            CustomerCapture.missing(deliveryMissing, setup, geography, true, false))
        assertTrue(CustomerCapture.mobileHelp("mobileNo", customerMissing).contains("Customer's mobile number"))
        assertTrue(CustomerCapture.mobileHelp("shipToMobileNo", customerMissing).contains("Delivery contact's mobile number"))
        assertTrue(CustomerCapture.mobileHelp("shipToMobileNo", customerMissing.copy(sameAsCustomer = true))
            .contains("Copied from Mobile No. in Customer General Information"))
    }

    @Test fun confirmedMobileCopiesSurviveDraftReopenAndImmutableOutboxInBothDirections() {
        for (key in listOf("mobileNo", "shipToMobileNo")) {
            for (number in listOf("09175550101", "  +63 (917) 555 - 0101  ", "+63\u00a0917\u202f555\u20070101")) {
                val base = complete().copy(sameAsCustomer = false, shipToParty = "Sample delivery", shipToAddress = "Sample address")
                val original = if (key == "mobileNo") base.copy(mobileNo = "", shipToMobileNo = number)
                    else base.copy(mobileNo = number, shipToMobileNo = " \t ")
                val saved = CustomerDrafts.parse(CustomerDrafts().save(CustomerCapture.Draft(original, fix, null)).json())
                val opened = saved.open(saved.saved.single().id).active!!.form
                assertEquals(original, opened) // no implicit copy during restoration or validation
                assertEquals(listOf(key), CustomerCapture.missing(opened, setup, geography, true, false).map { it.key })
                assertEquals(number, CustomerCapture.mobileCopySource(opened, key))
                val corrected = CustomerCapture.useMobileCopy(opened, key)
                assertEquals(number, corrected.mobileNo); assertEquals(number, corrected.shipToMobileNo)
                assertEquals(original.copy(mobileNo = number, shipToMobileNo = number), corrected)
                assertTrue(CustomerCapture.missing(corrected, setup, geography, true, false).isEmpty())
                assertTrue(CustomerCapture.isComplete(corrected, setup, geography, fix))
                val reopened = CustomerCapture.parseDraft(CustomerCapture.draftJson(CustomerCapture.Draft(corrected, fix, null)))!!.form
                assertEquals(corrected, reopened)
                val payload = CustomerCapture.payload(UUID.randomUUID().toString(), reopened, geography, 5000L, fix, null)
                val intent = CensusRules.intent(StoreScope("account", "device", "scope"), payload, 5000L)
                val queued = JSONObject(intent.serializedOperation).getJSONObject("payload")
                CensusRules.validate(queued)
                assertEquals(number.trim(), queued.getString("ownerPhone"))
                assertEquals(number.trim(), queued.getJSONObject("customer").getString("mobileNo"))
                assertEquals(number.trim(), queued.getJSONObject("customer").getJSONArray("shipTos").getJSONObject(0).getString("mobileNo"))
                assertEquals(number, opened.let { if (key == "mobileNo") it.shipToMobileNo else it.mobileNo })
            }
        }
    }

    @Test fun mobileCopyNeverOverwritesTypingGuessesInvalidNumbersOrUsesHiddenShipToAnswers() {
        val base = complete().copy(sameAsCustomer = false, shipToParty = "Sample delivery", shipToAddress = "Sample address")
        for (key in listOf("mobileNo", "shipToMobileNo")) {
            for (bad in listOf("", " \t ", "0917", "091755501011", "0917abc5550101", "+65 9175 5501", "09175550101 ext 2")) {
                val f = if (key == "mobileNo") base.copy(mobileNo = "", shipToMobileNo = bad)
                    else base.copy(mobileNo = bad, shipToMobileNo = "")
                assertNull(CustomerCapture.mobileCopySource(f, key))
                assertSame(f, CustomerCapture.useMobileCopy(f, key))
            }
            for (entered in listOf("09175550202", "0917")) {
                val f = if (key == "mobileNo") base.copy(mobileNo = entered, shipToMobileNo = "09175550101")
                    else base.copy(mobileNo = "09175550101", shipToMobileNo = entered)
                assertNull(CustomerCapture.mobileCopySource(f, key))
                assertSame(f, CustomerCapture.useMobileCopy(f, key))
            }
            val hidden = base.copy(sameAsCustomer = true, mobileNo = "", shipToMobileNo = "09175550202")
            assertNull(CustomerCapture.mobileCopySource(hidden, key))
            assertSame(hidden, CustomerCapture.useMobileCopy(hidden, key))
        }
        val distinct = base.copy(mobileNo = "09175550101", shipToMobileNo = "09175550202")
        val reopened = CustomerCapture.parseDraft(CustomerCapture.draftJson(CustomerCapture.Draft(distinct, fix, null)))!!.form
        assertEquals(distinct, reopened)
        assertEquals("09175550101", CustomerCapture.shipTo(reopened.copy(sameAsCustomer = true), geography)["mobileNo"])
        assertEquals("09175550202", CustomerCapture.shipTo(reopened, geography)["mobileNo"])
    }

    @Test fun missingOrInvalidMobileStaysEditableButCannotBeSubmitted() {
        for (mobile in listOf("", " \t ", "0917", "091755501011", "0917abc5550101", "+65 9175 5501", "09175550101 ext 2")) {
            for (same in listOf(true, false)) {
                val f = if (same) complete().copy(mobileNo = mobile) else complete().copy(sameAsCustomer = false,
                    shipToParty = "Sample delivery", shipToAddress = "Sample address", shipToMobileNo = mobile)
                val key = if (same) "mobileNo" else "shipToMobileNo"
                assertTrue(CustomerCapture.saveMissing(f).isEmpty())
                assertTrue(CustomerCapture.saveErrors(f, setup, geography).isEmpty())
                val book = CustomerDrafts.parse(CustomerDrafts().save(CustomerCapture.Draft(f, fix, null)).json())
                val reopened = book.open(book.saved.single().id).active!!.form
                assertEquals(f, reopened)
                if (mobile.isBlank()) assertTrue(CustomerCapture.missing(reopened, setup, geography, true, false).any { it.key == key })
                else assertTrue(CustomerCapture.draftErrors(reopened, setup, geography, 10.3312, 123.9056).any { it.field == key })
                assertFalse(CustomerCapture.isComplete(reopened, setup, geography, fix))
                val p = CustomerCapture.payload(UUID.randomUUID().toString(), reopened, geography, 5000L, fix, null)
                assertThrows(IllegalArgumentException::class.java) { CensusRules.validate(p) }
            }
        }
    }

    @Test fun draftErrorsUseTheClientsLabels() {
        assertEquals(emptyList<Any>(), CustomerCapture.draftErrors(complete(), setup, geography, 10.33, 123.9))
        val bad = complete().copy(mobileNo = "12345", tin = "12-3", email = "x")
        assertEquals(listOf("email", "mobileNo", "tin"), CustomerCapture.draftErrors(bad, setup, geography, 10.33, 123.9).map { it.field })
        assertEquals("Mobile No. must be a Philippine mobile number: 09XXXXXXXXX, 9XXXXXXXXX, 639XXXXXXXXX or +639XXXXXXXXX.",
            CustomerCapture.draftErrors(bad, setup, geography, 10.33, 123.9).first { it.field == "mobileNo" }.message)
        assertTrue(CustomerCapture.draftErrors(complete().copy(postalCode = "6014"), setup, geography, 10.33, 123.9).isEmpty())
    }

    @Test fun payloadCarriesTheCustomerObjectAndPassesTheOutboxCheck() {
        val id = UUID.randomUUID().toString()
        val p = CustomerCapture.payload(id, complete(), geography, 5000L, fix, jpeg)
        val c = p.getJSONObject("customer")
        assertEquals("12 Gorordo Ave, Apas, City of Cebu, Cebu 6000", c.getString("customerAddress"))
        assertEquals(c.getString("customerAddress"), p.getString("address"))
        assertEquals(listOf("registeredName", "firstName", "middleName", "lastName", "customerName", "mobileNo", "regionCode", "provinceCode", "municipalityCode", "barangayCode", "houseNo",
            "street1", "postalCode", "salesOrgCode", "distributionChannelCode", "customerGroup1Code", "customerGroup2Code",
            "customerGroupCode", "typeOfBusiness", "customerAddress", "countryCode", "taxClassificationCode", "salesOfficeCode",
            "paymentTermsCode", "pricingProcedureCode", "deliveringPlantCode", "shipTos").sorted(), c.keys().asSequence().toList().sorted())
        // SP-0196: `name` is the store (Registered Name); both CDM names stay as entered in the customer object.
        assertEquals("Aling Nena Store Inc.", p.getString("name")); assertEquals("Nena Cruz", p.getString("ownerName"))
        assertEquals("Aling Nena Store Inc.", c.getString("registeredName")); assertEquals("Aling Nena Store", c.getString("customerName"))
        assertEquals("0917 555 0101", p.getString("ownerPhone")); assertEquals("gps", p.getString("locationSource"))
        for (old in listOf("channelId", "subchannelId", "estimatedClass", "batchId", "kind")) assertFalse(old, p.has(old))
        CensusRules.validate(p) // routes to CustomerCapture.validate
        val intent = CensusRules.intent(StoreScope("account", "device", "scope"), p, 5000L)
        assertEquals(CensusRules.KIND, intent.kind)
        // Nested JSON object order is unspecified; every value must survive the intent serialization.
        assertEquals(plain(p), plain(JSONObject(intent.serializedOperation).getJSONObject("payload")))
    }

    @Test fun everyEnrollmentSectionSurvivesDraftAndOutboxIncludingSeparateDeliveryAndAdp() {
        val adp = CustomerMaster.CUSTOMER_FIELDS.filter { it.adp }.associate { it.key to "Sample ${it.label}" }
        val f = complete().withChannel("40").copy(customerGroup1Code = "ADP", customerGroup2Code = "DAW",
            sameAsCustomer = false, shipToParty = "Nena Warehouse", shipToAddress = "99 Delivery Road",
            shipToMobileNo = "09175550202", shipToEmail = "delivery@example.ph").let {
            it.copy(details = it.details + adp + mapOf("creditLimit" to "12345.67", "salesPartnerCode" to "",
                "customerAddress" to "12 Custom Street, Cebu"))
        }
        val roundtrip = CustomerCapture.parseDraft(CustomerCapture.draftJson(CustomerCapture.Draft(f, fix, byteArrayOf(1, 2))))!!
        assertEquals(f, roundtrip.form)
        assertTrue(CustomerCapture.missing(f, setup, geography, true, true).isEmpty())
        assertTrue(CustomerCapture.draftErrors(f, setup, geography, 10.33, 123.9).isEmpty())
        val p = CustomerCapture.payload(UUID.randomUUID().toString(), f, geography, 5000L, fix, jpeg)
        CensusRules.validate(p)
        val c = p.getJSONObject("customer")
        for ((key, value) in adp) assertEquals(key, value, c.getString(key))
        assertEquals("12345.67", c.getString("creditLimit"))
        // SP-0220: a typed Customer Address (older drafts) is ignored; the address is built from Street 1 and the location.
        assertEquals(CustomerCapture.builtAddress(f, geography), c.getString("customerAddress"))
        val ship = c.getJSONArray("shipTos").getJSONObject(0)
        assertFalse(ship.getBoolean("sameAsCustomer"))
        assertEquals("Nena Warehouse", ship.getString("shipToParty"))
        assertEquals("99 Delivery Road", ship.getString("shipToAddress"))
        assertEquals("Nena Cruz", ship.getString("contactPerson"))
        assertEquals("09175550202", ship.getString("mobileNo"))
        assertEquals("delivery@example.ph", ship.getString("email"))
        // Every scalar contract field has a control/model value; coordinates come from GPS.
        // Blank dedicated controls are still main fields, not extension details.
        val direct = f.copy(tradeName = "sample", email = "sample", telNo = "sample", tin = "sample",
            street2 = "sample", floor = "sample", roomStallNo = "sample")
        val dedicatedKeys = direct.values().keys - f.values().keys
        val fields = CustomerMaster.CUSTOMER_FIELDS.filter { it.key !in complete().values() && it.key !in listOf("coordinates", "customerAddress") }
        for (field in fields) {
            val set = if (field.key in dedicatedKeys) direct else f.withDetail(field.key, "sample")
            assertEquals(field.key, "sample", set.values()[field.key])
        }
    }

    @Test fun everyOfficialTaxClassificationIncludingZeroSurvivesDraftReopenAndImmutableOutbox() {
        val choices = CustomerCapture.refOptions(setup.options("tax_classification"))
        assertEquals(listOf("0", "1", "2", "3", "4"), choices.map { it.code })
        assertEquals("Tax Exempt (0)", choices.first().label)
        assertEquals("", CustomerCapture.start(setup).detail("taxClassificationCode"))
        for (choice in choices) {
            val form = complete().withDetail("taxClassificationCode", choice.code)
            val book = CustomerDrafts().save(CustomerCapture.Draft(form, fix, null))
            val reopened = CustomerDrafts.parse(book.json()).open(book.saved.single().id).active!!.form
            assertEquals(choice.code, reopened.detail("taxClassificationCode"))
            assertTrue(CustomerCapture.missing(reopened, setup, geography, true, false).isEmpty())
            assertTrue(CustomerCapture.draftErrors(reopened, setup, geography, 10.3312, 123.9056).isEmpty())
            val input = HashMap<String, Any?>(reopened.values()).apply {
                put("customerName", CustomerCapture.customerName(reopened))
                put("latitude", 10.3312); put("longitude", 123.9056)
                put("shipTos", listOf(CustomerCapture.shipTo(reopened, geography)))
            }
            assertTrue(CustomerMaster.validate(input, "complete", setup.index, geography.resolve(reopened)).ok)
            val payload = CustomerCapture.payload(UUID.randomUUID().toString(), reopened, geography, 5000L, fix, null)
            val intent = CensusRules.intent(StoreScope("account", "device", "scope"), payload, 5000L)
            val queued = JSONObject(intent.serializedOperation).getJSONObject("payload")
            CensusRules.validate(queued)
            assertEquals(choice.code, queued.getJSONObject("customer").getString("taxClassificationCode"))
            assertEquals(choice.code, reopened.withSalesOrg("2000").withChannel("20").detail("taxClassificationCode"))
        }
    }

    @Test fun missingTaxClassificationExplainsSelectionAndKeepsTheSameDraftUntilAnExplicitChoice() {
        val key = "taxClassificationCode"
        for (blank in listOf("", " \t ")) {
            val form = complete().withDetail(key, blank)
            val stored = CustomerDrafts.parse(CustomerDrafts().save(CustomerCapture.Draft(form, fix, null)).json())
            val id = stored.saved.single().id
            val opened = stored.open(id)
            val reopened = opened.active!!.form
            assertEquals(blank, reopened.detail(key))
            val missing = CustomerCapture.missing(reopened, setup, geography, true, false).single()
            assertEquals(key, missing.key)
            assertEquals(CustomerCapture.TAX_CLASSIFICATION_REQUIRED, missing.message)
            assertTrue(CustomerCapture.taxClassificationHelp(setup).contains("even if TIN is blank"))
            assertTrue(CustomerCapture.saveErrors(reopened, setup, geography).isEmpty())
            val premature = CustomerCapture.payload(UUID.randomUUID().toString(), reopened, geography, 5000L, fix, null)
            assertThrows(IllegalArgumentException::class.java) { CensusRules.validate(premature) }
            // Repeated checks must not guess a value or change the saved work.
            assertEquals(listOf(missing), CustomerCapture.missing(reopened, setup, geography, true, false))
            assertEquals(blank, reopened.detail(key))
            val corrected = reopened.withDetail(key, "0")
            val saved = CustomerDrafts.parse(opened.save(CustomerCapture.Draft(corrected, fix, null)).json())
            assertEquals(id, saved.saved.single().id)
            val ready = saved.open(id).active!!.form
            assertEquals(form.withDetail(key, "0"), ready)
            assertTrue(CustomerCapture.missing(ready, setup, geography, true, false).isEmpty())
            val payload = CustomerCapture.payload(UUID.randomUUID().toString(), ready, geography, 5000L, fix, null)
            val intent = CensusRules.intent(StoreScope("account", "device", "scope"), payload, 5000L)
            assertEquals("0", JSONObject(intent.serializedOperation).getJSONObject("payload").getJSONObject("customer").getString(key))
        }
    }

    @Test fun missingTaxListGuidanceNeverAsksForAnUnavailableChoiceOrInventsTaxTreatment() {
        val noTax = setup.copy(index = CustomerMaster.ReferenceIndex(setup.index.all("sales_organization")))
        for (s in listOf(null, noTax)) {
            val missing = CustomerCapture.missing(complete().withDetail("taxClassificationCode", ""), s, geography, true, false)
                .single { it.key == "taxClassificationCode" }
            assertTrue(missing.message.contains("not saved on this phone"))
            assertTrue(missing.message.contains("Connect to the internet, reopen Add customer"))
            assertTrue(missing.message.contains("Save as draft"))
            assertFalse(missing.message.contains("Tap the circle"))
            assertEquals("", CustomerCapture.start(s).detail("taxClassificationCode"))
        }
    }

    @Test fun unknownOrMissingTaxClassificationStaysInTheDraftWithoutGuessingOrWaivingCompletion() {
        val noTaxLists = setup.copy(index = CustomerMaster.ReferenceIndex(setup.index.all("sales_organization")))
        for (value in listOf("", " \t ", "Not sure yet", "Tax Exempt (0)")) {
            val form = complete().withDetail("taxClassificationCode", value)
            val book = CustomerDrafts().save(CustomerCapture.Draft(form, null, null))
            val reopened = CustomerDrafts.parse(book.json()).open(book.saved.single().id).active!!.form
            assertEquals(value, reopened.detail("taxClassificationCode"))
            assertTrue(CustomerCapture.saveMissing(reopened).isEmpty())
            assertTrue(CustomerCapture.saveErrors(reopened, noTaxLists, geography).isEmpty())
            if (value.isBlank()) {
                assertTrue(CustomerCapture.missing(reopened, setup, geography, false, false).any { it.key == "taxClassificationCode" })
                val payload = CustomerCapture.payload(UUID.randomUUID().toString(), reopened, geography, 5000L, null, null)
                assertThrows(IllegalArgumentException::class.java) { CensusRules.validate(payload) }
            } else {
                assertTrue(CustomerCapture.draftErrors(reopened, setup, geography, null, null)
                    .any { it.field == "taxClassificationCode" && it.code == "invalid_option" })
            }
        }
        assertEquals("", CustomerCapture.start(noTaxLists).detail("taxClassificationCode"))
        val kept = complete().withDetail("taxClassificationCode", "0")
        assertTrue(CustomerCapture.draftErrors(kept, noTaxLists, geography, null, null)
            .any { it.field == "taxClassificationCode" && it.code == "invalid_option" })
        assertFalse(CustomerCapture.isComplete(kept, noTaxLists, geography, fix))
    }

    @Test fun deliveringPlantChoicesFollowSalesOrganizationButNotChannelAndExplainMissingLists() {
        val f = complete()
        val plants = CustomerCapture.detailOptions("deliveringPlantCode", setup, f)
        assertEquals(15, plants.size)
        assertTrue(plants.any { it.code == "1000" && it.label == "Cebu Production (1000)" })
        assertEquals(plants, CustomerCapture.detailOptions("deliveringPlantCode", setup, f.withChannel("50")))
        assertEquals("1000", f.withChannel("50").detail("deliveringPlantCode"))
        val ari = f.withSalesOrg("2000")
        val ariPlants = CustomerCapture.detailOptions("deliveringPlantCode", setup, ari)
        assertEquals(11, ariPlants.size)
        assertTrue(ariPlants.any { it.code == "2000" })
        assertTrue(ariPlants.none { it.code in plants.map { p -> p.code } })
        assertEquals("", ari.detail("deliveringPlantCode"))
        assertTrue(CustomerCapture.detailOptions("deliveringPlantCode", setup, f.withSalesOrg("")).isEmpty())
        assertTrue(CustomerCapture.deliveringPlantHelp(setup, f.withSalesOrg("")).contains("Choose Sales Organization first"))
        val noPlants = setup.copy(index = CustomerMaster.ReferenceIndex(setup.index.all("sales_organization")))
        assertTrue(CustomerCapture.detailOptions("deliveringPlantCode", noPlants, f).isEmpty())
        assertTrue(CustomerCapture.deliveringPlantHelp(noPlants, f).contains("connect and refresh"))
        assertTrue(CustomerCapture.deliveringPlantHelp(setup, f).contains("Search by name or number"))
    }

    @Test fun missingDeliveringPlantCanBeKeptInDraftThenEveryListedPlantSubmitsUnchanged() {
        for (blank in listOf("", " \t ")) {
            val f = complete().withDetail("deliveringPlantCode", blank)
            assertEquals(listOf("deliveringPlantCode"), CustomerCapture.missing(f, setup, geography, true, true).map { it.key })
            val book = CustomerDrafts().save(CustomerCapture.Draft(f, fix, null))
            val reopenedBook = CustomerDrafts.parse(book.json()).open(book.saved.single().id)
            val reopened = reopenedBook.active!!.form
            assertTrue(reopened.detail("deliveringPlantCode").isBlank())
            val incomplete = CustomerCapture.payload(UUID.randomUUID().toString(), reopened, geography, 5000L, fix, null)
            assertThrows(IllegalArgumentException::class.java) { CensusRules.validate(incomplete) }
            for (plant in DeliveringPlantChoices(setup, reopened).matching("")) {
                val corrected = reopened.withDetail("deliveringPlantCode", plant.code)
                val selected = DeliveringPlantChoices(setup, corrected)
                assertEquals(plant, selected.selected)
                selected.matching("no matching plant")
                assertEquals(plant, selected.selected)
                val savedAgain = CustomerCapture.parseDraft(CustomerCapture.draftJson(CustomerCapture.Draft(corrected, fix, null)))!!
                assertEquals(plant, DeliveringPlantChoices(setup, savedAgain.form).selected)
                assertTrue(CustomerCapture.missing(corrected, setup, geography, true, true).isEmpty())
                assertTrue(CustomerCapture.draftErrors(corrected, setup, geography, 10.3312, 123.9056).isEmpty())
                val p = CustomerCapture.payload(UUID.randomUUID().toString(), savedAgain.form, geography, 5000L, savedAgain.fix, null)
                val intent = CensusRules.intent(StoreScope("account", "device", "scope"), p, 5000L)
                val queued = JSONObject(intent.serializedOperation).getJSONObject("payload")
                assertEquals(plant.code, queued.getJSONObject("customer").getString("deliveringPlantCode"))
                CensusRules.validate(queued)
            }
        }
        // No automatic plant or invented number when a reference list has not been downloaded.
        val withoutLists = setup.copy(index = CustomerMaster.ReferenceIndex(emptyList()))
        assertTrue(CustomerCapture.detailOptions("deliveringPlantCode", withoutLists, complete()).isEmpty())
        assertTrue(CustomerCapture.missing(complete().withDetail("deliveringPlantCode", ""), withoutLists, geography, true, true)
            .any { it.key == "deliveringPlantCode" })
    }

    @Test fun salesOfficeSelectionSurvivesDraftReopenAndCompleteOutboxWithoutChangingItsCode() {
        val blank = complete().withDetail("salesOfficeCode", "")
        assertTrue(CustomerCapture.missing(blank, setup, geography, true, true).any { it.key == "salesOfficeCode" })
        val options = SalesOfficeSelection.state(setup, blank).options
        val selected = SalesOfficeSelection.search(options, "100").single { it.code == "100" }
        val form = blank.withDetail("salesOfficeCode", selected.code)
        val book = CustomerDrafts.parse(CustomerDrafts().save(CustomerCapture.Draft(form, fix, null)).json())
        val reopened = book.open(book.saved.single().id).active!!.form
        assertEquals("100", reopened.detail("salesOfficeCode"))
        assertTrue(CustomerCapture.missing(reopened, setup, geography, true, false).isEmpty())
        assertTrue(CustomerCapture.draftErrors(reopened, setup, geography, 10.3312, 123.9056).isEmpty())
        assertTrue(CustomerCapture.isComplete(reopened, setup, geography, fix))
        val payload = CustomerCapture.payload(UUID.randomUUID().toString(), reopened, geography, 5000L, fix, null)
            .put("submitForApproval", true)
        val intent = CensusRules.intent(StoreScope("account", "device", "scope"), payload, 5000L)
        val queued = JSONObject(intent.serializedOperation).getJSONObject("payload")
        CensusRules.validate(queued)
        assertEquals("100", queued.getJSONObject("customer").getString("salesOfficeCode"))
        val changedOrg = reopened.withSalesOrg("2000")
        assertEquals("", changedOrg.detail("salesOfficeCode"))
        assertTrue(CustomerCapture.missing(changedOrg, setup, geography, true, true).any { it.key == "salesOfficeCode" })
        assertTrue(CustomerCapture.draftErrors(changedOrg.withDetail("salesOfficeCode", "100"), setup, geography, 10.3312, 123.9056)
            .any { it.field == "salesOfficeCode" && it.code == "not_for_sales_org" })
    }

    @Test fun formerOfficeFieldsAreRequiredAndValidatedAndDependentSelectionsClear() {
        val f = complete()
        for (key in listOf("taxClassificationCode", "salesOfficeCode", "paymentTermsCode", "pricingProcedureCode", "deliveringPlantCode")) {
            assertTrue(key, CustomerCapture.missing(f.withDetail(key, ""), setup, geography, true, true).any { it.key == key })
            assertTrue(key, CustomerCapture.draftErrors(f.withDetail(key, "NOPE"), setup, geography, 10.33, 123.9).any { it.field == key })
        }
        assertTrue(CustomerCapture.draftErrors(f.withDetail("creditLimit", "-1"), setup, geography, 10.33, 123.9).any { it.code == "invalid_credit_limit" })
        val adp = f.withChannel("40").copy(customerGroup1Code = "ADP", customerGroup2Code = "DAW")
        assertEquals(CustomerMaster.CUSTOMER_FIELDS.filter { it.adp }.map { it.key },
            CustomerCapture.missing(adp, setup, geography, true, true).map { it.key })
        val filled = adp.withDetail("distributorCode", "D001")
        assertFalse(filled.withChannel("41").values().containsKey("distributorCode"))
        assertFalse(filled.withChannel("41").details.containsKey("distributorCode"))
        val ari = filled.withSalesOrg("2000")
        for (key in listOf("salesOfficeCode", "deliveringPlantCode", "distributorCode")) assertEquals("", ari.detail(key))
        assertEquals("", ari.distributionChannelCode)
        assertEquals("0003", ari.detail("paymentTermsCode"))
    }

    @Test fun shipToCopyIsDerivedAndSeparateDeliveryErrorsPointToVisibleControls() {
        val f = complete().copy(email = "shop@example.ph")
        val ship = CustomerCapture.customer(f, geography).getJSONArray("shipTos").getJSONObject(0)
        assertEquals(f.customerName, ship.getString("shipToParty"))
        assertEquals(f.email, ship.getString("email"))
        val separate = f.copy(sameAsCustomer = false, shipToMobileNo = "123", shipToEmail = "bad")
        assertEquals(listOf("shipToParty", "shipToAddress"), CustomerCapture.missing(separate, setup, geography, true, true).map { it.key })
        assertEquals(listOf("shipToMobileNo", "shipToEmail"), CustomerCapture.draftErrors(separate, setup, geography, 10.33, 123.9).map { it.field })
        val bad = CustomerCapture.payload(UUID.randomUUID().toString(), separate, geography, 5000L, fix, jpeg)
        assertTrue(runCatching { CensusRules.validate(bad) }.isFailure)
        val old = CustomerCapture.parseDraft("{\"version\":1,\"form\":{\"customerName\":\"Old draft\",\"contactPerson\":\"Nena\"}}")!!
        assertEquals("Old draft", old.form.customerName)
        assertTrue(old.form.sameAsCustomer)
        assertEquals("PH", old.form.detail("countryCode"))
    }

    @Test fun everyRequiredAgentFieldBlocksSaveIncludingWhitespaceAndMissingOfflineLists() {
        val required = listOf("registeredName", "firstName", "lastName", "mobileNo", "regionCode", "provinceCode", "municipalityCode",
            "barangayCode", "salesOrgCode", "distributionChannelCode", "customerGroup1Code", "customerGroup2Code",
            "customerGroupCode", "typeOfBusiness", "contactPerson")
        for (key in required) for (blank in listOf("", " \t ")) {
            val draft = JSONObject(CustomerCapture.draftJson(CustomerCapture.Draft(complete(), fix, null)))
            draft.getJSONObject("form").put(key, blank)
            val f = CustomerCapture.parseDraft(draft.toString())!!.form
            assertTrue(key, CustomerCapture.missing(f, setup, geography, true, true).any { it.key == key })
        }
        assertTrue(CustomerCapture.missing(complete().copy(barangayCode = ""), setup,
            CustomerCapture.Geography.parse(pack), true, true).any { it.key == "barangayCode" })
        assertEquals("Registered Name *", CustomerCapture.formLabel("registeredName"))
        assertEquals("Trade Name", CustomerCapture.formLabel("tradeName"))
        assertEquals("Street 1", CustomerCapture.formLabel("street1"))
        assertEquals("Street 2", CustomerCapture.formLabel("street2"))
    }

    @Test fun completionIndicatorsMatchEveryApplicableValidationFieldWithoutChangingSave() {
        val food = complete().withSalesOrg("2000").withChannel("20").copy(customerGroup1Code = "FSR")
        val forms = listOf(complete(), complete().withChannel("50"), complete().withChannel("40"), food)
        val fields = CustomerMaster.CUSTOMER_FIELDS.filter { it.key !in listOf("customerName", "customerAddress") } +
            CustomerMaster.NAME_FIELDS + CustomerMaster.SHIP_TO_FIELDS
        for (form in forms) for (field in fields) {
            val key = when {
                field.shipTo && field.key == "mobileNo" -> "shipToMobileNo"
                field.shipTo && field.key == "email" -> "shipToEmail"
                else -> field.key
            }
            val input = HashMap<String, Any?>(form.values())
            input["customerName"] = CustomerCapture.customerName(form)
            input["latitude"] = 10.3312; input["longitude"] = 123.9056
            val ship = CustomerCapture.shipTo(form, geography).toMutableMap()
            if (field.shipTo) ship[field.key] = "" else input[field.key] = ""
            input["shipTos"] = listOf(ship)
            val errors = if (field in CustomerMaster.NAME_FIELDS) CustomerMaster.nameErrors(input)
                else CustomerMaster.validate(input, "complete", setup.index, geography.resolve(form)).errors
            val path = if (field.shipTo) "shipTos[0].${field.key}" else field.key
            // SP-0243 deliberately permits GPS later, even on Submit for approval.
            val required = field.key != "coordinates" && errors.any { it.field == path && it.code == "required" }
            assertEquals("${form.distributionChannelCode}: $key", required, CustomerCapture.requiredForCompletion(key, setup, form))
            assertEquals(CustomerCapture.label(key) + if (required) " *" else "", CustomerCapture.formLabel(key, setup, form))
        }
        val partial = CustomerCapture.Form(registeredName = "Sample Store", firstName = "Ana")
        assertEquals("Region *", CustomerCapture.formLabel("regionCode"))
        assertEquals("Terms of payment *", CustomerCapture.formLabel("paymentTermsCode"))
        assertTrue(CustomerCapture.saveMissing(partial).isEmpty())
        assertTrue(CustomerCapture.saveErrors(partial, null, null).isEmpty())
        CensusRules.validate(CustomerCapture.payload(UUID.randomUUID().toString(), partial, null, 5000L, null, null)
            .put("allowIncomplete", true))
        val draft = CustomerDrafts().save(CustomerCapture.Draft(CustomerCapture.Form(firstName = "A"), null, null))
        assertEquals("A", CustomerDrafts.parse(draft.json()).saved.single().draft.form.firstName)
    }

    @Test fun optionalStreetSurvivesDraftReopenFormSaveAndOutbox() {
        assertFalse(CustomerMaster.field("street1").required)
        for (street in listOf("", " \t ")) {
            val form = complete().copy(street1 = street)
            val reopened = CustomerCapture.parseDraft(CustomerCapture.draftJson(CustomerCapture.Draft(form, fix, null)))!!.form
            assertEquals(street, reopened.street1)
            assertTrue(CustomerCapture.missing(reopened, setup, geography, true, true).isEmpty())
            assertTrue(CustomerCapture.draftErrors(reopened, setup, geography, 10.33, 123.9).isEmpty())
            val payload = CustomerCapture.payload(UUID.randomUUID().toString(), reopened, geography, 5000L, fix, jpeg)
            assertTrue(payload.getString("address").isNotBlank())
            CensusRules.validate(payload)
            val intent = CensusRules.intent(StoreScope("account", "device", "scope"), payload, 5000L)
            CensusRules.validate(JSONObject(intent.serializedOperation).getJSONObject("payload"))
            for (blank in listOf(null, JSONObject.NULL, "", " \t ")) {
                val p = JSONObject(payload.toString())
                if (blank == null) p.getJSONObject("customer").remove("street1") else p.getJSONObject("customer").put("street1", blank)
                CensusRules.validate(p)
            }
        }
    }

    @Test fun outboxCannotQueueAnIncompleteCustomerEvenWithoutTheScreenCheck() {
        val ok = CustomerCapture.payload(UUID.randomUUID().toString(), complete(), geography, 5000L, fix, jpeg)
        for (key in listOf("registeredName", "customerName", "firstName", "lastName", "mobileNo", "regionCode", "provinceCode",
            "municipalityCode", "barangayCode", "salesOrgCode", "distributionChannelCode", "customerGroupCode", "typeOfBusiness", "countryCode", "taxClassificationCode",
            "salesOfficeCode", "paymentTermsCode", "pricingProcedureCode", "deliveringPlantCode")) {
            for (blank in listOf(null, JSONObject.NULL, "", " \t ")) {
                val p = JSONObject(ok.toString())
                if (blank == null) p.getJSONObject("customer").remove(key) else p.getJSONObject("customer").put(key, blank)
                assertTrue(key, runCatching { CensusRules.validate(p) }.isFailure)
            }
        }
        CensusRules.validate(ok)
    }

    @Test fun outboxHandlesNestedNullsAndRequiresDeliveryAndConditionalAdp() {
        val ok = CustomerCapture.payload(UUID.randomUUID().toString(), complete(), geography, 5000L, fix, jpeg)
        val optional = JSONObject(ok.toString())
        for (key in listOf("tradeName", "email", "telNo", "tin", "creditLimit", "salesPartnerCode")) optional.getJSONObject("customer").put(key, JSONObject.NULL)
        optional.getJSONObject("customer").getJSONArray("shipTos").getJSONObject(0).put("email", JSONObject.NULL)
        CensusRules.validate(optional)
        for (key in CustomerMaster.SHIP_TO_FIELDS.filter { it.required }.map { it.key }) {
            for (blank in listOf(null, JSONObject.NULL, "", " ")) {
                val p = JSONObject(ok.toString())
                val ship = p.getJSONObject("customer").getJSONArray("shipTos").getJSONObject(0)
                if (blank == null) ship.remove(key) else ship.put(key, blank)
                assertTrue(key, runCatching { CensusRules.validate(p) }.isFailure)
            }
        }
        assertTrue(runCatching { CensusRules.validate(JSONObject(ok.toString()).also { it.getJSONObject("customer").remove("shipTos") }) }.isFailure)
        val f = complete().withChannel("40").copy(customerGroup1Code = "ADP", customerGroup2Code = "DAW")
        val adp = CustomerMaster.CUSTOMER_FIELDS.filter { it.adp }.associate { it.key to "Sample ${it.label}" }
        val full = f.copy(details = f.details + adp)
        val valid = CustomerCapture.payload(UUID.randomUUID().toString(), full, geography, 5000L, fix, jpeg)
        CensusRules.validate(valid)
        for (key in adp.keys) for (blank in listOf(null, JSONObject.NULL, "", " ")) {
            val p = JSONObject(valid.toString())
            if (blank == null) p.getJSONObject("customer").remove(key) else p.getJSONObject("customer").put(key, blank)
            assertTrue(key, runCatching { CensusRules.validate(p) }.isFailure)
        }
    }

    @Test fun mixedCaseRestoredCapturePassesTheRealOutboxWithNormalizedNames() {
        val typed = complete().copy(registeredName = "ALING NENA STORE INC.", customerName = "aling nena store",
            tradeName = "nEna'S", street1 = "GORORDO AVE", contactPerson = "NENA CRUZ", email = "Nena.Team@Example.COM")
        val restored = CustomerCapture.parseDraft(CustomerCapture.draftJson(CustomerCapture.Draft(typed, fix, null)))!!.form
        val p = CustomerCapture.payload(UUID.randomUUID().toString(), restored, geography, 5000L, fix, jpeg)
        CensusRules.validate(p)
        val intent = CensusRules.intent(StoreScope("account", "device", "scope"), p, 5000L)
        val saved = JSONObject(intent.serializedOperation).getJSONObject("payload")
        val c = saved.getJSONObject("customer")
        assertEquals("Aling Nena Store Inc.", saved.getString("name"))
        assertEquals("Aling Nena Store", c.getString("customerName"))
        assertEquals("Nena Cruz", saved.getString("ownerName"))
        assertEquals("Aling Nena Store Inc.", c.getString("registeredName"))
        assertEquals("Nena's", c.getString("tradeName"))
        assertEquals("12 Gorordo Ave, Apas, City of Cebu, Cebu 6000", c.getString("customerAddress"))
        assertEquals("Nena.Team@Example.COM", c.getString("email"))
        assertEquals("Nena.Team@Example.COM", c.getJSONArray("shipTos").getJSONObject(0).getString("email"))
        assertEquals("RSS", c.getString("customerGroup2Code"))
        assertEquals(plain(p), plain(saved))
    }

    @Test fun outboxCheckRefusesBadCaptures() {
        fun refused(p: JSONObject) = runCatching { CensusRules.validate(p) }.isFailure
        val ok = CustomerCapture.payload(UUID.randomUUID().toString(), complete(), geography, 5000L, fix, jpeg)
        assertTrue(refused(JSONObject(ok.toString()).also { it.getJSONObject("customer").put("mobileNo", "123") }))
        assertTrue(refused(JSONObject(ok.toString()).also { it.getJSONObject("customer").put("nonsense", "x") }))
        assertTrue(refused(JSONObject(ok.toString()).put("ownerName", " ")))
        assertFalse(refused(JSONObject(ok.toString()).put("photoJpegBase64", "")))
        assertTrue(refused(JSONObject(ok.toString()).put("photoJpegBase64", "broken-photo")))
        assertFalse(refused(JSONObject(ok.toString()).also { it.getJSONObject("location").put("accuracyMeters", 80.0) }))
        assertTrue(refused(JSONObject(ok.toString()).also { it.getJSONObject("location").put("accuracyMeters", 501.0) }))
        assertTrue(refused(JSONObject(ok.toString()).also { it.getJSONObject("location").put("mockSignal", true) }))
        assertFalse(refused(ok))
    }

    // SP-0196 (fails on the old code: the outlet/list name was the owner's Customer Name).
    @Test fun savedCustomersAreNamedByTheStoreWithTheOwnerUnderneath() {
        val f = complete().copy(registeredName = "Aling Nena Sari-Sari Store", customerName = "Nena Reyes", firstName = "Nena", lastName = "Reyes")
        val p = CustomerCapture.payload(UUID.randomUUID().toString(), f, geography, 5000L, fix, jpeg)
        assertEquals("Aling Nena Sari-Sari Store", p.getString("name"))
        assertEquals("Nena Reyes", p.getJSONObject("customer").getString("customerName"))
        assertEquals("Aling Nena Sari-Sari Store" to "Nena Reyes", CustomerCapture.savedNames(p))
        // A save queued by an older build (owner sent as `name`) still lists the store first.
        val old = JSONObject(p.toString()).put("name", "Nena Reyes")
        assertEquals("Aling Nena Sari-Sari Store" to "Nena Reyes", CustomerCapture.savedNames(old))
        // No Registered Name (very old saves): the name that was sent; the owner line is not repeated.
        val bare = JSONObject().put("name", "Nena Reyes").put("customer", JSONObject().put("customerName", "Nena Reyes"))
        assertEquals("Nena Reyes" to null, CustomerCapture.savedNames(bare))
        assertEquals("Aling Nena Sari-Sari Store", CustomerCapture.storeName(f))
        assertEquals("Nena Reyes", CustomerCapture.storeName(f.copy(registeredName = " ")))
    }

    // SP-0196 problem 3: the suggestion follows the pickers only until the agent edits the field.
    @Test fun customerAddressIsSuggestedUntilEditedAndNeverRefilledOrAppended() {
        val picked = CustomerCapture.Form(regionCode = "0700000000", provinceCode = "0702200000", municipalityCode = "0730600000")
        assertEquals("City of Cebu, Cebu", CustomerCapture.addressField(picked, geography))
        // Clearing it keeps it clear (the old field showed the suggestion again at once).
        val cleared = CustomerCapture.withAddressTyped(picked, "")
        assertEquals("", CustomerCapture.addressField(cleared, geography))
        assertEquals("", CustomerCapture.addressField(cleared.copy(barangayCode = "0730600003", houseNo = "12"), geography))
        // Typing after clearing is only what was typed (the old field appended it to the suggestion).
        val typed = CustomerCapture.withAddressTyped(cleared, "123 Rizal Street, Lahug, Cebu City")
        assertEquals("123 Rizal Street, Lahug, Cebu City", CustomerCapture.addressField(typed, geography))
        // A cleared field still sends the built address (the office needs one); the field stays as left.
        assertEquals("City of Cebu, Cebu 6000", CustomerCapture.address(cleared.copy(postalCode = "6000"), geography))
        // The edit survives the draft; drafts kept before SP-0196 count a typed address as edited.
        val back = CustomerCapture.parseDraft(CustomerCapture.draftJson(CustomerCapture.Draft(cleared, null, null)))!!.form
        assertTrue(back.addressEdited); assertEquals("", CustomerCapture.addressField(back, geography))
        val legacy = JSONObject(CustomerCapture.draftJson(CustomerCapture.Draft(typed, null, null))).apply { remove("addressEdited") }
        assertTrue(CustomerCapture.parseDraft(legacy.toString())!!.form.addressEdited)
    }

    // SP-0220: no separate Customer Address; a typed one in an older draft is not sent, the built address is.
    @Test fun customerAddressIsAlwaysBuiltFromStreet1AndLocation() {
        val f = complete().let { CustomerCapture.withAddressTyped(it, "Near the chapel") }
        val p = CustomerCapture.payload(UUID.randomUUID().toString(), f, geography, 5000L, fix, jpeg)
        assertEquals("12 Gorordo Ave, Apas, City of Cebu, Cebu 6000", p.getString("address"))
        assertEquals("12 Gorordo Ave, Apas, City of Cebu, Cebu 6000", p.getJSONObject("customer").getString("customerAddress"))
        assertFalse(CustomerMaster.field("customerAddress").required)
        CensusRules.validate(p)
    }
}
