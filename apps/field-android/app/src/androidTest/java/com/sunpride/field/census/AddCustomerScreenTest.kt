package com.sunpride.field.census

import android.Manifest
import android.graphics.Bitmap
import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.test.platform.app.InstrumentationRegistry
import com.sunpride.field.auth.EnrollmentState
import com.sunpride.field.device.DeviceSigner
import com.sunpride.field.ui.FieldBackend
import com.sunpride.field.ui.SunprideTokens
import com.sunpride.field.ui.diagnosticvisit.VisitLocation
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import java.io.File

/** SP-0170 Add customer against a fake API: the client's sections, labels and dependent pickers, offline geography,
 * and the queued census.capture with the `customer` object. Screenshots go to the app's files/cg-shots. */
class AddCustomerScreenTest {
    @get:Rule val rule = createAndroidComposeRule<androidx.activity.ComponentActivity>()
    @org.junit.Before fun grantCamera() {
        val i = InstrumentationRegistry.getInstrumentation(); i.uiAutomation.grantRuntimePermission(i.targetContext.packageName, Manifest.permission.CAMERA)
    }
    private fun ref(list: String, code: String, name: String, org: String = "", ch: String = "", g1: String = "") =
        JSONObject().put("list", list).put("salesOrgCode", org).put("channelCode", ch).put("group1Code", g1).put("code", code).put("name", name)
    private val config = JSONObject().put("addressSearch", false).put("batches", JSONArray()).put("channels", JSONArray()).put("subchannels", JSONArray())
        .put("customerMaster", JSONObject().put("salesOrgCode", "1000").put("provinceCodes", JSONArray().put("0702200000")).put("lists", JSONArray()
            .put(ref("sales_organization", "1000", "SFI")).put(ref("sales_organization", "2000", "ARI"))
            .put(ref("distribution_channel", "41", "Route Sales", "1000")).put(ref("distribution_channel", "50", "Services", "1000"))
            .put(ref("customer_group_1", "RSF", "RS Frozen", "1000", "41"))
            .put(ref("customer_group_2", "RSS", "Sari-Sari Store", "1000", "41", "RSF"))
            .put(ref("customer_group", "74", "NO GROUP")).put(ref("type_of_business", "Sole Proprietor", "Sole Proprietor"))
            .put(ref("country", "PH", "Philippines")).put(ref("tax_classification", "1", "Liable for Taxes"))
            .put(ref("sales_office", "100", "SFI Cebu", "1000")).put(ref("payment_terms", "0003", "Due in 7 days"))
            .put(ref("pricing_procedure", "2", "Standard Inclusive Tax")).put(ref("delivering_plant", "1000", "Cebu Production", "1000"))
            .put(ref("distribution_channel", "40", "Distributive Trade", "1000"))))
    private val geography = CustomerCapture.Geography.parse(JSONObject()
        .put("regions", JSONArray().put(JSONObject().put("code", "0700000000").put("name", "Region VII (Central Visayas)")))
        .put("provinces", JSONArray().put(JSONObject().put("code", "0702200000").put("name", "Cebu").put("regionCode", "0700000000")))
        .put("municipalities", JSONArray().put(JSONObject().put("code", "0730600000").put("name", "City of Cebu").put("provinceCode", "0702200000")))
        .put("postalCodes", JSONArray().put(JSONObject().put("municipalityCode", "0730600000").put("code", "6000"))))
        .withBarangays("0702200000", listOf(CustomerMaster.GeoBarangay("0730600003", "Apas", "0730600000")))

    private class Backend(val cfg: JSONObject, val geo: CustomerCapture.Geography,
        val loadGeography: ((List<String>) -> CustomerCapture.Geography)? = null) : FieldBackend {
        val queued = mutableListOf<JSONObject>()
        override val isSignedIn = true
        override fun loadSigner(): DeviceSigner = error("unused")
        override fun signIn(email: String, password: String) = Unit
        override fun signOut() = Unit
        override fun refreshEnrollment(signer: DeviceSigner) = EnrollmentState.SignedOut
        override fun censusConfig() = cfg
        @Volatile private var draft: String? = null
        override fun customerDraft() = draft
        override fun saveCustomerDraft(json: String?) { draft = json }
        override fun customerGeography(provinces: List<String>) = loadGeography?.invoke(provinces) ?: geo
        override fun queueCensus(payload: JSONObject) { CensusRules.validate(payload); queued += payload }
    }
    private val gps = object : VisitLocation {
        override val requiresPermission = false
        override suspend fun fix(): JSONObject = JSONObject().put("latitude", 10.3312).put("longitude", 123.9056).put("accuracyMeters", 8.0)
            .put("fixTime", System.currentTimeMillis()).put("provider", "fused").put("mockSignal", false)
    }
    private val jpeg = byteArrayOf(0xff.toByte(), 0xd8.toByte(), 1, 2, 0xff.toByte(), 0xd9.toByte())
    private fun shot(name: String) {
        rule.runOnUiThread { val w = rule.activity.window
            androidx.core.view.WindowInsetsControllerCompat(w, w.decorView).hide(androidx.core.view.WindowInsetsCompat.Type.ime()) }
        rule.waitForIdle(); Thread.sleep(800)
        val bmp = InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot() ?: return
        val dir = File(InstrumentationRegistry.getInstrumentation().targetContext.filesDir, "cg-shots").apply { mkdirs() }
        File(dir, "field-$name.png").outputStream().use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }
    private fun waitTag(tag: String, ms: Long = 10_000) = rule.waitUntil(ms) { rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty() }
    private fun show(backend: Backend, holder: CustomerDraftHolder = CustomerDraftHolder()) = rule.setContent {
        MaterialTheme(colorScheme = SunprideTokens.lightColors) { CensusScreenForTest(backend, gps, {}, photoForTest = jpeg, draftHolder = holder) }
    }
    private fun choose(tag: String, option: String) {
        if (tag == "customer-provinceCode") {
            rule.onNodeWithText("$option (0702200000)").performScrollTo().performClick()
            rule.waitForIdle(); return
        }
        rule.onNodeWithTag(tag).performScrollTo().performClick(); rule.waitForIdle()
        rule.waitUntil(5_000) { rule.onAllNodesWithText(option).fetchSemanticsNodes().isNotEmpty() }
        Thread.sleep(300)
        rule.onAllNodesWithText(option).fetchSemanticsNodes().size.let { if (it > 1) rule.onAllNodesWithText(option)[it - 1].performClick() else rule.onNodeWithText(option).performClick() }
        rule.waitForIdle()
    }
    private fun type(key: String, text: String) = rule.onNodeWithTag("customer-$key").performScrollTo().performTextInput(text)

    @Test fun fullCaptureQueuesTheCustomerObject() {
        val backend = Backend(config, geography); show(backend)
        waitTag("customer-firstName")
        rule.onNodeWithText(CustomerMaster.GENERAL).assertExists()
        rule.onNodeWithTag("customer-salesOrgCode").performScrollTo().assertTextContains("SFI (1000)", substring = true)
        rule.onNodeWithTag("customer-registeredName").performScrollTo(); shot("01-general-information")
        // SP-0240: keep Middle Name blank throughout this complete enrollment.
        rule.onAllNodesWithTag("customer-customerName").assertCountEquals(0)
        rule.onNodeWithTag("customer-firstName").performScrollTo().assertTextContains("First Name *")
        rule.onNodeWithTag("customer-middleName").performScrollTo().assertTextContains("Middle Name")
        rule.onNodeWithTag("customer-lastName").performScrollTo().assertTextContains("Last Name *")
        type("firstName", "Aling Nena"); type("lastName", "Store"); type("tradeName", "Nena's"); type("mobileNo", "09175550101")
        rule.onNodeWithTag("customer-taxClassificationCode-option-1").performScrollTo().performClick()
        choose("customer-regionCode", "Region VII (Central Visayas)"); choose("customer-provinceCode", "Cebu")
        choose("customer-municipalityCode", "City of Cebu"); choose("customer-barangayCode", "Apas")
        rule.onNodeWithTag("customer-postalCode").performScrollTo().assertTextContains("6000", substring = true)
        type("houseNo", "12"); type("street1", "Gorordo Ave")
        rule.onNodeWithTag("census-gps").performScrollTo().performClick(); waitTag("census-accuracy")
        rule.onNodeWithTag("census-accuracy").assertTextContains("±8 m", substring = true)
        shot("02-location")
        choose("customer-salesOfficeCode", "SFI Cebu (100)")
        choose("customer-distributionChannelCode", "Route Sales (41)"); choose("customer-customerGroup1Code", "RS Frozen (RSF)")
        choose("customer-customerGroup2Code", "Sari-Sari Store (RSS)"); choose("customer-customerGroupCode", "NO GROUP (74)")
        choose("customer-typeOfBusiness", "Sole Proprietor")
        rule.onNodeWithTag("customer-typeOfBusiness").performScrollTo(); shot("03-assignment")
        choose("customer-paymentTermsCode", "Due in 7 days (0003)")
        type("creditLimit", "1000.50")
        rule.onNodeWithTag("customer-pricingProcedureCode-option-2").performScrollTo().performClick()
        rule.onNodeWithTag("customer-deliveringPlantCode-option-1000").performScrollTo().performClick()
        rule.onNodeWithTag("customer-sameAsCustomer").performScrollTo().performClick()
        type("shipToParty", "Nena Warehouse"); type("shipToAddress", "99 Delivery Road")
        type("shipToMobileNo", "09175550202"); type("shipToEmail", "delivery@example.ph")
        type("contactPerson", "Nena Cruz"); shot("04-delivery-contact")
        // SP-0220: no separate Customer Address field; it is built from Street 1 and the location.
        rule.onAllNodesWithTag("customer-customerAddress").assertCountEquals(0)
        // SP-0183: every other required field is filled; Registered Name alone must block saving.
        rule.onNodeWithTag("census-save").performClick()
        waitTag("customer-missing-registeredName")
        rule.onNodeWithTag("customer-missing-registeredName").assertTextContains("Registered Name is required.")
        assertTrue(backend.queued.isEmpty())
        type("registeredName", "Aling Nena Store Inc.")
        rule.onNodeWithTag("census-save").performClick()
        rule.waitUntil(10_000) { backend.queued.isNotEmpty() }
        val p = backend.queued.single(); val c = p.getJSONObject("customer")
        assertEquals("Aling Nena Store Inc.", p.getString("name")); assertEquals("Nena Cruz", p.getString("ownerName"))
        assertEquals("Aling Nena", c.getString("firstName")); assertEquals("", c.getString("middleName")); assertEquals("Store", c.getString("lastName"))
        assertEquals("Aling Nena Store", c.getString("customerName"))
        assertEquals("RSS", c.getString("customerGroup2Code")); assertEquals("0730600003", c.getString("barangayCode"))
        assertEquals("12 Gorordo Ave, Apas, City of Cebu, Cebu 6000", c.getString("customerAddress"))
        assertFalse(p.has("channelId"))
        for (key in listOf("taxClassificationCode", "salesOfficeCode", "paymentTermsCode", "pricingProcedureCode", "deliveringPlantCode")) assertTrue(c.has(key))
        assertEquals("Nena Warehouse", c.getJSONArray("shipTos").getJSONObject(0).getString("shipToParty"))
        shot("05-saved")
    }

    @Test fun provinceWaitsForRegionAndRequiresAnExplicitListedSelectionByCode() {
        val holder = CustomerDraftHolder()
        val backend = Backend(config, geography); show(backend, holder); waitTag("customer-firstName")
        val tag = "customer-provinceCode"
        rule.onNodeWithTag("$tag-help").performScrollTo().assertTextContains("Choose Region first", substring = true)
        rule.onNodeWithTag("$tag-search").assertDoesNotExist()
        rule.onNodeWithTag("$tag-option-0702200000").assertDoesNotExist()
        rule.onNodeWithTag("customer-municipalityCode").performScrollTo().assertIsNotEnabled()
        rule.onNodeWithTag("customer-barangayCode").performScrollTo().assertIsNotEnabled()
        choose("customer-regionCode", "Region VII (Central Visayas)")
        rule.onNodeWithTag("$tag-option-0702200000").performScrollTo().assertIsNotSelected()
        rule.onNodeWithTag("$tag-selected").assertTextContains("No province selected.")
        rule.onNodeWithTag("$tag-blank").assertDoesNotExist()
        rule.onNodeWithTag("$tag-confirm").assertDoesNotExist()
        rule.onNodeWithTag("$tag-search").performScrollTo().performTextInput("unknown province")
        rule.onNodeWithTag("$tag-no-match").assertExists()
        rule.onNodeWithTag("$tag-use-typed").assertDoesNotExist()
        rule.onNodeWithTag("$tag-manual").assertDoesNotExist()
        rule.onNodeWithTag("$tag-search").performTextReplacement("0702200000")
        rule.runOnIdle { assertEquals("", holder.draft!!.form.provinceCode) }
        rule.onNodeWithTag("$tag-option-0702200000").performScrollTo().performClick().assertIsSelected()
        rule.onNodeWithTag("$tag-selected").assertTextContains("Selected: Cebu (0702200000)")
        rule.runOnIdle { assertEquals("0702200000", holder.draft!!.form.provinceCode) }
        choose("customer-municipalityCode", "City of Cebu"); choose("customer-barangayCode", "Apas")
        rule.onNodeWithTag("$tag-search").performScrollTo().performTextReplacement("Bohol")
        rule.onNodeWithTag("$tag-no-match").assertExists()
        rule.onNodeWithTag("$tag-selected").assertTextContains("Selected: Cebu (0702200000)")
        rule.runOnIdle { assertEquals("0702200000", holder.draft!!.form.provinceCode) }
        rule.onNodeWithTag("$tag-clear-draft").performScrollTo().performClick()
        rule.runOnIdle {
            assertEquals("", holder.draft!!.form.provinceCode)
            assertEquals("", holder.draft!!.form.municipalityCode)
            assertEquals("", holder.draft!!.form.barangayCode)
            assertEquals("", holder.draft!!.form.postalCode)
        }
        rule.onNodeWithTag("customer-municipalityCode").performScrollTo().assertIsNotEnabled()
        rule.onNodeWithTag("census-save").performClick()
        waitTag("customer-missing-provinceCode")
        rule.onNodeWithTag("customer-save-draft").assertExists()
        assertTrue(backend.queued.isEmpty())
    }

    @Test fun changingRegionClearsProvinceAndMissingProvinceListsExplainRecovery() {
        val holder = CustomerDraftHolder()
        val geo = CustomerCapture.Geography(geography.regions + CustomerMaster.GeoRegion("1300000000", "Sample Region"),
            geography.provinces, geography.municipalities, emptyMap())
        val backend = Backend(config, geo); show(backend, holder); waitTag("customer-firstName")
        type("registeredName", "Sample Store")
        choose("customer-regionCode", "Region VII (Central Visayas)"); choose("customer-provinceCode", "Cebu")
        choose("customer-regionCode", "Sample Region")
        rule.runOnIdle {
            assertEquals("", holder.draft!!.form.provinceCode)
            assertEquals("Sample Store", holder.draft!!.form.registeredName)
        }
        rule.onNodeWithTag("customer-provinceCode-help").performScrollTo()
            .assertTextContains("province list for this Region is not saved", substring = true)
        rule.onNodeWithTag("customer-provinceCode-search").assertDoesNotExist()
        rule.onNodeWithTag("customer-provinceCode-option-0702200000").assertDoesNotExist()
        rule.onNodeWithTag("customer-provinceCode-manual").assertDoesNotExist()
        rule.onNodeWithTag("customer-save-draft").assertExists()
        assertTrue(backend.queued.isEmpty())
    }

    @Test fun restoredProvinceDownloadsItsBarangaysAfterBaseGeographyLoads() {
        val cfg = JSONObject(config.toString()).apply { getJSONObject("customerMaster").put("provinceCodes", JSONArray()) }
        val base = CustomerCapture.Geography(geography.regions, geography.provinces, geography.municipalities, emptyMap())
        val requests = java.util.concurrent.CopyOnWriteArrayList<List<String>>()
        val backend = Backend(cfg, base) { provinces ->
            requests += provinces
            if ("0702200000" in provinces) geography else base
        }
        val holder = CustomerDraftHolder().apply { keep(CustomerCapture.Draft(CustomerCapture.Form(
            regionCode = "0700000000", provinceCode = "0702200000", municipalityCode = "0730600000"), null, null)) }
        show(backend, holder); waitTag("customer-firstName")
        rule.waitUntil(10_000) { requests.any { "0702200000" in it } }
        rule.waitUntil(10_000) { rule.onAllNodesWithText("Search text alone does not select", substring = true).fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("customer-barangayCode-help").performScrollTo().assertTextContains("Search text alone does not select", substring = true)
        rule.onNodeWithTag("customer-barangayCode").performScrollTo().performClick()
        waitTag("customer-barangayCode-search")
        rule.onNodeWithTag("customer-barangayCode-search").performTextInput("0730600003")
        rule.runOnIdle { assertEquals("", holder.draft!!.form.barangayCode) }
        rule.onNodeWithTag("customer-barangayCode-use-typed").assertDoesNotExist()
        rule.onNodeWithTag("customer-barangayCode-confirm").performClick()
        rule.runOnIdle { assertEquals("0730600003", holder.draft!!.form.barangayCode) }
        assertTrue(backend.queued.isEmpty())
    }

    @Test fun restoredTypedBarangayRecoversOnlyAnExactOfficialAnswer() {
        val holder = CustomerDraftHolder().apply { keep(CustomerCapture.Draft(CustomerCapture.Form(
            registeredName = "Sample Store", regionCode = "0700000000", provinceCode = "0702200000",
            municipalityCode = "0730600000", barangayCode = " apas ", postalCode = "0123"), null, null)) }
        val backend = Backend(config, geography); show(backend, holder); waitTag("customer-firstName")
        rule.waitUntil(10_000) { holder.draft?.form?.barangayCode == "0730600003" }
        rule.onNodeWithTag("customer-barangayCode").performScrollTo().assertTextContains("Apas")
        rule.runOnIdle { assertEquals("0123", holder.draft!!.form.postalCode) }
        rule.onNodeWithTag("customer-barangayCode").performClick()
        rule.onNodeWithTag("customer-barangayCode-search").performTextInput("unknown barangay")
        rule.onNodeWithTag("customer-barangayCode-no-match").assertExists()
        rule.onNodeWithTag("customer-barangayCode-use-typed").assertDoesNotExist()
        rule.onNodeWithText("Cancel").performClick()
        rule.runOnIdle { assertEquals("0730600003", holder.draft!!.form.barangayCode) }
        rule.onNodeWithTag("customer-save-draft").assertExists()
        assertTrue(backend.queued.isEmpty())
    }

    @Test fun municipalitySearchNeedsAListedSelectionAndQueuesTheChosenCode() {
        val form = municipalityForm().copy(municipalityCode = "", barangayCode = "", postalCode = "")
        val holder = CustomerDraftHolder().apply { keep(CustomerCapture.Draft(form, null, null)) }
        val backend = Backend(config, geography); show(backend, holder); waitTag("customer-firstName")
        val tag = "customer-municipalityCode"
        rule.onNodeWithTag("census-save").performClick()
        waitTag("customer-missing-municipalityCode")
        assertTrue(backend.queued.isEmpty())
        rule.onNodeWithTag("$tag-help").performScrollTo().assertTextContains("Search text alone does not select a place", substring = true)
        rule.onNodeWithTag(tag).performScrollTo().performClick()
        waitTag("$tag-search") // A single option is searchable but never chosen automatically.
        rule.onNodeWithTag("$tag-required-help").assertTextContains("Submit for approval", substring = true)
        rule.onNodeWithTag("$tag-blank").assertTextContains("Leave blank for draft")
        rule.onNodeWithTag("$tag-search").performTextInput("not a municipality")
        rule.onNodeWithTag("$tag-no-match").assertExists()
        rule.onNodeWithTag("$tag-use-typed").assertDoesNotExist()
        rule.onNodeWithTag("$tag-search").performTextReplacement("0730600000")
        rule.onNodeWithTag("$tag-confirm").assertTextContains("Use City of Cebu")
        rule.runOnIdle { assertEquals("", holder.draft!!.form.municipalityCode) }
        rule.onNodeWithText("Cancel").performClick()
        rule.runOnIdle { assertEquals("", holder.draft!!.form.municipalityCode) }
        rule.onNodeWithTag(tag).performClick()
        rule.onNodeWithTag("$tag-search").performTextInput("0730600000")
        rule.onNodeWithTag("$tag-confirm").performClick()
        rule.runOnIdle { assertEquals("0730600000", holder.draft!!.form.municipalityCode) }
        rule.onNodeWithTag("customer-missing-municipalityCode").assertDoesNotExist()
        choose("customer-barangayCode", "Apas")
        rule.onNodeWithTag("census-save").performClick()
        rule.waitUntil(10_000) { backend.queued.isNotEmpty() }
        assertEquals("0730600000", backend.queued.single().getJSONObject("customer").getString("municipalityCode"))
    }

    @Test fun reopeningAnOlderTypedMunicipalityDraftRecoversTheCodeBeforeSubmission() {
        val form = municipalityForm().copy(municipalityCode = "City of Cebu", barangayCode = " apas ")
        val saved = CustomerDrafts.parse(CustomerDrafts().save(CustomerCapture.Draft(form, null, null)).json())
        val holder = CustomerDraftHolder().apply { replace(saved) }
        val backend = Backend(config, geography); show(backend, holder)
        val id = saved.saved.single().id
        waitTag("customer-draft-$id")
        rule.onNodeWithTag("customer-draft-$id").performClick()
        waitTag("customer-firstName")
        rule.waitUntil(10_000) { holder.draft?.form?.municipalityCode == "0730600000" }
        rule.runOnIdle {
            assertEquals(id, holder.customers.activeId)
            assertEquals("0730600003", holder.draft!!.form.barangayCode)
            assertEquals("Sample Store", holder.draft!!.form.registeredName)
        }
        rule.onNodeWithTag("census-save").performClick()
        rule.waitUntil(10_000) { backend.queued.isNotEmpty() }
        val customer = backend.queued.single().getJSONObject("customer")
        assertEquals("0730600000", customer.getString("municipalityCode"))
        assertEquals("0730600003", customer.getString("barangayCode"))
    }

    @Test fun missingMunicipalityListExplainsRecoveryAndKeepsTheSavedAnswer() {
        val geo = CustomerCapture.Geography(geography.regions, geography.provinces, emptyList(), emptyMap())
        val form = municipalityForm().copy(municipalityCode = "Sample saved town")
        val holder = CustomerDraftHolder().apply { keep(CustomerCapture.Draft(form, null, null)) }
        val backend = Backend(config, geo); show(backend, holder); waitTag("customer-firstName")
        rule.onNodeWithTag("customer-municipalityCode-help").performScrollTo()
            .assertTextContains("municipality list for this Province is not saved", substring = true)
        rule.onNodeWithTag("customer-municipalityCode").performScrollTo().performClick()
        rule.onNodeWithText("This list is not saved on this phone yet. Connect to the internet and reopen Add customer to download it. You can use Save as draft to keep your entries for later.").assertExists()
        rule.onNodeWithTag("customer-municipalityCode-manual").assertDoesNotExist()
        rule.onNodeWithText("Close").performClick()
        rule.runOnIdle { assertEquals("Sample saved town", holder.draft!!.form.municipalityCode) }
        rule.onNodeWithTag("customer-save-draft").assertExists()
        assertTrue(backend.queued.isEmpty())
    }

    private fun municipalityForm() = CustomerCapture.start(CustomerCapture.setup(config)).copy(
        registeredName = "Sample Store", firstName = "Sample", lastName = "Person", mobileNo = "09175550101",
        regionCode = "0700000000", provinceCode = "0702200000", municipalityCode = "0730600000", barangayCode = "0730600003",
        distributionChannelCode = "41", customerGroup1Code = "RSF", customerGroup2Code = "RSS", customerGroupCode = "74",
        typeOfBusiness = "Sole Proprietor", contactPerson = "Sample Person",
        details = mapOf("taxClassificationCode" to "1", "salesOfficeCode" to "100", "paymentTermsCode" to "0003",
            "pricingProcedureCode" to "2", "deliveringPlantCode" to "1000"))

    private fun completedProvinceForm() = CustomerCapture.start(CustomerCapture.setup(config)).copy(
        registeredName = "Sample Store", firstName = "Sample", lastName = "Person", mobileNo = "09175550101",
        regionCode = "0700000000", provinceCode = "0702200000", municipalityCode = "0730600000", barangayCode = "0730600003",
        street1 = "Sample Street", postalCode = "6000", distributionChannelCode = "41", customerGroup1Code = "RSF",
        customerGroup2Code = "RSS", customerGroupCode = "74", typeOfBusiness = "Sole Proprietor", contactPerson = "Sample Person",
        details = mapOf("taxClassificationCode" to "1", "salesOfficeCode" to "100", "paymentTermsCode" to "0003",
            "pricingProcedureCode" to "2", "deliveringPlantCode" to "1000"))

    @Test fun missingProvinceMarkClearsOnOneTapAndSubmissionQueuesTheOfficialCode() {
        val form = completedProvinceForm().copy(provinceCode = "")
        val holder = CustomerDraftHolder().apply { keep(CustomerCapture.Draft(form, null, null)) }
        val backend = Backend(config, geography); show(backend, holder); waitTag("customer-firstName")
        rule.onNodeWithTag("census-save").performClick()
        waitTag("customer-missing-provinceCode")
        assertTrue(backend.queued.isEmpty())
        rule.onNodeWithTag("customer-provinceCode-option-0702200000").performScrollTo().assertIsNotSelected()
            .performClick().assertIsSelected()
        rule.onNodeWithTag("customer-missing-provinceCode").assertDoesNotExist()
        rule.runOnIdle {
            assertEquals("0702200000", holder.draft!!.form.provinceCode)
            assertEquals("Sample Store", holder.draft!!.form.registeredName)
            assertEquals("", holder.draft!!.form.municipalityCode)
        }
        choose("customer-municipalityCode", "City of Cebu"); choose("customer-barangayCode", "Apas")
        rule.onNodeWithTag("census-save").performClick()
        rule.waitUntil(10_000) { backend.queued.isNotEmpty() }
        assertEquals("0702200000", backend.queued.single().getJSONObject("customer").getString("provinceCode"))
    }

    @Test fun aReopenedLegacyProvinceNameBecomesTheOfficialSelectionWhenGeographyLoads() {
        val cfg = JSONObject(config.toString()).apply { getJSONObject("customerMaster").put("provinceCodes", JSONArray()) }
        val base = CustomerCapture.Geography(geography.regions, geography.provinces, geography.municipalities, emptyMap())
        val requests = java.util.concurrent.CopyOnWriteArrayList<List<String>>()
        val form = completedProvinceForm().copy(provinceCode = "Cebu", municipalityCode = " city of cebu ",
            barangayCode = " apas ", postalCode = "0123")
        val restored = CustomerCapture.parseDraft(CustomerCapture.draftJson(CustomerCapture.Draft(form, null, null)))!!
        val holder = CustomerDraftHolder().apply { keep(restored) }
        val backend = Backend(cfg, base) { provinces ->
            requests += provinces
            if ("0702200000" in provinces) geography else base
        }
        show(backend, holder); waitTag("customer-firstName")
        rule.waitUntil(10_000) { holder.draft?.form?.provinceCode == "0702200000" && holder.draft?.form?.barangayCode == "0730600003" }
        assertTrue(requests.any { it == listOf("0702200000") })
        rule.onNodeWithTag("customer-provinceCode-option-0702200000").performScrollTo().assertIsSelected()
        rule.onNodeWithTag("customer-provinceCode-previous").assertDoesNotExist()
        rule.runOnIdle {
            assertEquals("0730600000", holder.draft!!.form.municipalityCode)
            assertEquals("0730600003", holder.draft!!.form.barangayCode)
            assertEquals("0123", holder.draft!!.form.postalCode)
        }
        rule.onNodeWithTag("census-save").performClick()
        rule.waitUntil(10_000) { backend.queued.isNotEmpty() }
        val customer = backend.queued.single().getJSONObject("customer")
        assertEquals("0702200000", customer.getString("provinceCode"))
        assertEquals("0730600003", customer.getString("barangayCode"))
        assertEquals("0123", customer.getString("postalCode"))
    }

    @Test fun mobileFieldsKeepLongPastesAndExplainDraftRecovery() {
        val backend = Backend(config, geography); show(backend); waitTag("customer-firstName")
        val pasted = "  +63 (917) 555 - 0101  "
        rule.onNodeWithTag("customer-mobileNo-help").performScrollTo().assertTextContains("If unknown, use Save as draft.", substring = true)
        rule.onNodeWithTag("customer-mobileNo").performScrollTo().performTextReplacement(pasted)
        rule.onNodeWithTag("customer-mobileNo").assertTextContains(pasted, substring = true)
        rule.onNodeWithTag("customer-sameAsCustomer").performScrollTo().performClick()
        rule.onNodeWithTag("customer-shipToMobileNo-help").performScrollTo().assertTextContains("parentheses are accepted", substring = true)
        rule.onNodeWithTag("customer-shipToMobileNo").performScrollTo().performTextReplacement(pasted)
        rule.onNodeWithTag("customer-shipToMobileNo").assertTextContains(pasted, substring = true)
        rule.onNodeWithTag("census-save").performClick()
        waitTag("customer-missing-registeredName")
        rule.onAllNodesWithTag("customer-missing-mobileNo").assertCountEquals(0)
        rule.onAllNodesWithTag("customer-missing-shipToMobileNo").assertCountEquals(0)
        assertTrue(backend.queued.isEmpty())
    }

    @Test fun customerMobileCanBeExplicitlyCopiedWhenOnlyDeliveryMobileWasEntered() =
        mobileCopyCorrectsTheMissingField("mobileNo")

    @Test fun separateDeliveryMobileCanBeExplicitlyCopiedWhenOnlyCustomerMobileWasEntered() =
        mobileCopyCorrectsTheMissingField("shipToMobileNo")

    private fun mobileCopyCorrectsTheMissingField(key: String) {
        val number = "  +63 (917) 555 - 0101  "
        val complete = CustomerCapture.start(CustomerCapture.setup(config)).copy(
            registeredName = "Sample Store", firstName = "Sample", lastName = "Person",
            regionCode = "0700000000", provinceCode = "0702200000", municipalityCode = "0730600000", barangayCode = "0730600003",
            street1 = "Sample Street", postalCode = "6000", distributionChannelCode = "41", customerGroup1Code = "RSF",
            customerGroup2Code = "RSS", customerGroupCode = "74", typeOfBusiness = "Sole Proprietor", contactPerson = "Sample Person",
            sameAsCustomer = false, shipToParty = "Sample delivery", shipToAddress = "Sample address",
            details = mapOf("taxClassificationCode" to "1", "salesOfficeCode" to "100", "paymentTermsCode" to "0003",
                "pricingProcedureCode" to "2", "deliveringPlantCode" to "1000"))
        val form = if (key == "mobileNo") complete.copy(shipToMobileNo = number) else complete.copy(mobileNo = number)
        val fix = JSONObject().put("latitude", 10.3312).put("longitude", 123.9056).put("accuracyMeters", 8.0)
            .put("fixTime", System.currentTimeMillis()).put("provider", "gps").put("mockSignal", false)
        val restored = CustomerCapture.parseDraft(CustomerCapture.draftJson(CustomerCapture.Draft(form, fix, null)))!!
        val holder = CustomerDraftHolder().apply { keep(restored) }
        val backend = Backend(config, geography); show(backend, holder); waitTag("customer-firstName")
        rule.runOnIdle { assertEquals(form, holder.draft!!.form) }
        rule.onNodeWithTag("census-save").performClick()
        waitTag("customer-missing-$key")
        rule.onNodeWithTag("customer-missing-$key").performScrollTo().assertTextContains(
            if (key == "mobileNo") CustomerCapture.CUSTOMER_MOBILE_REQUIRED else CustomerCapture.DELIVERY_MOBILE_REQUIRED)
        assertTrue(backend.queued.isEmpty())
        rule.onNodeWithTag("customer-$key-copy-source").performScrollTo()
            .assertTextContains("Copy only if both contacts use this number.", substring = true)
        rule.onNodeWithTag("customer-$key-copy").performScrollTo().performClick()
        rule.onNodeWithTag("customer-$key").assertTextContains(number, substring = true)
        rule.onNodeWithTag("customer-missing-$key").assertDoesNotExist()
        rule.onNodeWithTag("customer-$key-copy").assertDoesNotExist()
        rule.runOnIdle {
            assertEquals(number, holder.draft!!.form.mobileNo)
            assertEquals(number, holder.draft!!.form.shipToMobileNo)
        }
        rule.onNodeWithTag("census-save").performClick()
        rule.waitUntil(10_000) { backend.queued.isNotEmpty() }
        val payload = backend.queued.single(); val customer = payload.getJSONObject("customer")
        assertEquals(number.trim(), payload.getString("ownerPhone"))
        assertEquals(number.trim(), customer.getString("mobileNo"))
        assertEquals(number.trim(), customer.getJSONArray("shipTos").getJSONObject(0).getString("mobileNo"))
    }

    @Test fun copiedShipToMobileExplainsWhereToEnterTheMissingCustomerNumber() {
        val holder = CustomerDraftHolder().apply { keep(CustomerCapture.Draft(
            CustomerCapture.Form(mobileNo = "", shipToMobileNo = "09175550202"), null, null)) }
        val backend = Backend(config, geography); show(backend, holder); waitTag("customer-firstName")
        rule.onNodeWithTag("customer-shipToMobileNo").performScrollTo().assertIsNotEnabled()
        rule.onNodeWithTag("customer-shipToMobileNo-help").assertTextContains(
            "Copied from Mobile No. in Customer General Information.", substring = true)
        rule.onNodeWithTag("customer-mobileNo-copy").assertDoesNotExist()
        rule.onNodeWithTag("customer-shipToMobileNo-copy").assertDoesNotExist()
        rule.onNodeWithTag("census-save").performClick()
        waitTag("customer-missing-mobileNo")
        rule.onNodeWithTag("customer-missing-mobileNo").assertTextContains(CustomerCapture.CUSTOMER_MOBILE_REQUIRED)
        rule.onNodeWithTag("customer-missing-shipToMobileNo").assertDoesNotExist()
        assertTrue(backend.queued.isEmpty())
        rule.runOnIdle { assertEquals("", holder.draft!!.form.mobileNo) }
    }

    @Test fun missingTaxClassificationIsNamedAtSubmitAndCorrectedInTheSameSavedDraft() {
        val cfg = JSONObject(config.toString())
        cfg.getJSONObject("customerMaster").getJSONArray("lists")
            .put(ref("tax_classification", "0", "Tax Exempt"))
            .put(ref("tax_classification", "2", "Zero Rated"))
            .put(ref("tax_classification", "3", "Government Taxes"))
            .put(ref("tax_classification", "4", "Services"))
        val form = CustomerCapture.start(CustomerCapture.setup(cfg)).copy(
            registeredName = "Sample Store", firstName = "Sample", lastName = "Person", mobileNo = "09175550101",
            regionCode = "0700000000", provinceCode = "0702200000", municipalityCode = "0730600000", barangayCode = "0730600003",
            street1 = "Sample Street", postalCode = "6000", distributionChannelCode = "41", customerGroup1Code = "RSF",
            customerGroup2Code = "RSS", customerGroupCode = "74", typeOfBusiness = "Sole Proprietor", contactPerson = "Sample Person",
            details = mapOf("salesOfficeCode" to "100", "paymentTermsCode" to "0003", "pricingProcedureCode" to "2", "deliveringPlantCode" to "1000"))
        val fix = JSONObject().put("latitude", 10.3312).put("longitude", 123.9056).put("accuracyMeters", 8.0)
            .put("fixTime", System.currentTimeMillis()).put("provider", "gps").put("mockSignal", false)
        val holder = CustomerDraftHolder().apply { keep(CustomerCapture.Draft(form, fix, null)) }
        val backend = Backend(cfg, geography); show(backend, holder); waitTag("customer-firstName")
        // Submit from a focused text field, with the five-row tax list above the current viewport.
        rule.onNodeWithTag("customer-contactPerson").performScrollTo().performTextReplacement("Sample Person")
        rule.onNodeWithTag("census-save").performClick()
        waitTag("customer-missing-taxClassificationCode")
        rule.waitForIdle()
        rule.onNodeWithTag("census-save-note").assertTextContains(CustomerCapture.TAX_CLASSIFICATION_REQUIRED)
        rule.onNodeWithTag("customer-taxClassificationCode").assertIsDisplayed()
        rule.onNodeWithTag("customer-missing-taxClassificationCode").assertIsDisplayed()
        rule.onNodeWithTag("customer-taxClassificationCode-selected").assertTextContains("No tax classification selected.")
        assertTrue(backend.queued.isEmpty())
        rule.onNodeWithTag("customer-taxClassificationCode-option-0").performScrollTo().assertIsNotSelected().performClick().assertIsSelected()
        rule.onNodeWithTag("customer-taxClassificationCode-selected").assertTextContains("Selected: Tax Exempt (0)")
        rule.onNodeWithTag("customer-missing-taxClassificationCode").assertDoesNotExist()
        rule.onNodeWithTag("census-save-note").assertDoesNotExist()
        rule.onNodeWithTag("customer-save-draft").performClick()
        waitTag("customer-drafts-new")
        val id = holder.customers.saved.single().id
        rule.onNodeWithTag("customer-draft-$id").performScrollTo().performClick()
        rule.onNodeWithTag("customer-taxClassificationCode-option-0").performScrollTo().assertIsSelected()
        rule.runOnIdle {
            assertEquals(id, holder.customers.activeId)
            assertEquals("0", holder.draft!!.form.detail("taxClassificationCode"))
            assertEquals("Sample Store", holder.draft!!.form.registeredName)
        }
        rule.onNodeWithTag("census-save").performClick()
        rule.waitUntil(10_000) { backend.queued.isNotEmpty() }
        val payload = backend.queued.single()
        assertEquals(id, payload.getString("customerDraftId"))
        assertEquals("0", payload.getJSONObject("customer").getString("taxClassificationCode"))
        assertTrue(payload.getBoolean("submitForApproval"))
    }

    @Test fun missingPricingProcedureIsCorrectedByOneTapAndQueuesTheChosenCode() {
        val form = CustomerCapture.start(CustomerCapture.setup(config)).copy(
            registeredName = "Sample Store", firstName = "Sample", lastName = "Person", mobileNo = "09175550101",
            regionCode = "0700000000", provinceCode = "0702200000", municipalityCode = "0730600000", barangayCode = "0730600003",
            street1 = "Sample Street", postalCode = "6000", distributionChannelCode = "41", customerGroup1Code = "RSF",
            customerGroup2Code = "RSS", customerGroupCode = "74", typeOfBusiness = "Sole Proprietor", contactPerson = "Sample Person",
            details = mapOf("taxClassificationCode" to "1", "salesOfficeCode" to "100", "paymentTermsCode" to "0003", "deliveringPlantCode" to "1000"))
        val fix = JSONObject().put("latitude", 10.3312).put("longitude", 123.9056).put("accuracyMeters", 8.0)
            .put("fixTime", System.currentTimeMillis()).put("provider", "gps").put("mockSignal", false)
        val holder = CustomerDraftHolder().apply { keep(CustomerCapture.Draft(form, fix, null)) }
        val backend = Backend(config, geography); show(backend, holder); waitTag("customer-firstName")
        rule.onNodeWithTag("census-save").performClick()
        waitTag("customer-missing-pricingProcedureCode")
        rule.onNodeWithTag("customer-missing-pricingProcedureCode").assertTextContains("Customer Pricing Procedure is required.")
        assertTrue(backend.queued.isEmpty())
        rule.onNodeWithTag("customer-pricingProcedureCode-option-2").performScrollTo().assertIsNotSelected().performClick().assertIsSelected()
        rule.onNodeWithTag("customer-missing-pricingProcedureCode").assertDoesNotExist()
        rule.onNodeWithTag("customer-pricingProcedureCode-confirm").assertDoesNotExist()
        rule.runOnIdle { assertEquals("2", holder.draft!!.form.detail("pricingProcedureCode")) }
        rule.onNodeWithTag("census-save").performClick()
        rule.waitUntil(10_000) { backend.queued.isNotEmpty() }
        assertEquals("2", backend.queued.single().getJSONObject("customer").get("pricingProcedureCode"))
    }

    @Test fun groupPickersWaitForParentsAndSearchOfficialNamesOrCodes() {
        val backend = Backend(config, geography); show(backend); waitTag("customer-firstName")
        rule.onNodeWithTag("customer-customerGroup1Code").performScrollTo().assertIsNotEnabled()
        rule.onNodeWithTag("customer-customerGroup2Code").performScrollTo().assertIsNotEnabled()
        rule.onNodeWithTag("customer-customerGroup2Code").assertTextContains("Choose Customer Grp 1 first")
        rule.onAllNodesWithTag("customer-customerGroup2Code-manual").assertCountEquals(0)
        choose("customer-distributionChannelCode", "Route Sales (41)")
        rule.onNodeWithTag("customer-customerGroup1Code").performScrollTo().assertIsEnabled().performClick()
        waitTag("customer-customerGroup1Code-search")
        rule.onNodeWithTag("customer-customerGroup1Code-search").performTextInput("rsf")
        rule.onNodeWithText("RS Frozen (RSF)").performClick()
        rule.onNodeWithTag("customer-customerGroup2Code").performScrollTo().assertIsEnabled().performClick()
        waitTag("customer-customerGroup2Code-search")
        rule.onNodeWithTag("customer-customerGroup2Code-search").performTextInput("not a group")
        rule.onNodeWithTag("customer-customerGroup2Code-no-match").assertExists()
        rule.onNodeWithTag("customer-customerGroup2Code-use-typed").assertDoesNotExist()
        rule.onNodeWithTag("customer-customerGroup2Code-search").performTextReplacement("rss")
        rule.onNodeWithText("Sari-Sari Store (RSS)").performClick()
        rule.onNodeWithTag("customer-customerGroup2Code").assertTextContains("Sari-Sari Store (RSS)")
        // A name search returns the same official choice; blank remains available for drafts.
        rule.onNodeWithTag("customer-customerGroup2Code").performClick()
        rule.onNodeWithTag("customer-customerGroup2Code-search").performTextInput("sari")
        rule.onNodeWithText("Sari-Sari Store (RSS)").assertExists()
        rule.onNodeWithTag("customer-customerGroup2Code-blank").performClick()
        rule.onNodeWithTag("customer-customerGroup2Code").assertTextContains("Choose…")
        choose("customer-distributionChannelCode", "Services (50)")
        rule.onNodeWithTag("customer-na-customerGroup2Code").assertExists()
        assertTrue(backend.queued.isEmpty())
    }

    @Test fun deliveringPlantSearchNeedsConfirmationAndBlankIsClearlyDraftOnly() {
        val backend = Backend(config, geography); val holder = CustomerDraftHolder(); show(backend, holder)
        waitTag("customer-firstName")
        val tag = "customer-deliveringPlantCode"
        rule.onNodeWithTag("$tag-help").performScrollTo().assertTextContains("Search by name or number", substring = true)
        // A single option is visible without opening a dialog, but is never chosen automatically.
        rule.onNodeWithTag("$tag-selected").assertTextContains("No delivering plant selected.")
        rule.onNodeWithTag("$tag-option-1000").assertExists()
        rule.onNodeWithTag("$tag-clear-draft").assertDoesNotExist()
        rule.onNodeWithTag("$tag-search").performScrollTo().performTextInput("1000")
        rule.runOnIdle { assertEquals("", holder.draft!!.form.detail("deliveringPlantCode")) }
        rule.onNodeWithTag("$tag-option-1000").performScrollTo().performClick()
        rule.onNodeWithTag("$tag-selected").performScrollTo().assertTextContains("Selected: Cebu Production (1000)")
        rule.runOnIdle { assertEquals("1000", holder.draft!!.form.detail("deliveringPlantCode")) }
        // Searching later must never replace or clear the selected plant, even with no results.
        rule.onNodeWithTag("$tag-search").performScrollTo().performTextReplacement("Bacolod")
        rule.onNodeWithTag("$tag-no-match").performScrollTo().assertExists()
        rule.onNodeWithTag("$tag-use-typed").assertDoesNotExist()
        rule.onNodeWithTag("$tag-selected").performScrollTo().assertTextContains("Selected: Cebu Production (1000)")
        rule.runOnIdle { assertEquals("1000", holder.draft!!.form.detail("deliveringPlantCode")) }
        rule.onNodeWithTag("$tag-clear-draft").performScrollTo().assertTextContains("Clear for draft").performClick()
        rule.runOnIdle { assertEquals("", holder.draft!!.form.detail("deliveringPlantCode")) }
        rule.onNodeWithTag("census-save").performClick()
        waitTag("customer-missing-deliveringPlantCode")
        assertTrue(backend.queued.isEmpty())
        rule.onNodeWithTag("customer-save-draft").assertExists()
    }

    @Test fun missingPlantListOffersDraftRecoveryWithoutTypedOrAutomaticPlants() {
        val cfg = JSONObject(config.toString())
        val rows = cfg.getJSONObject("customerMaster").getJSONArray("lists")
        val kept = JSONArray()
        for (i in 0 until rows.length()) if (rows.getJSONObject(i).getString("list") != "delivering_plant") kept.put(rows.getJSONObject(i))
        cfg.getJSONObject("customerMaster").put("lists", kept)
        val holder = CustomerDraftHolder()
        val backend = Backend(cfg, geography); show(backend, holder); waitTag("customer-firstName")
        rule.onNodeWithTag("customer-deliveringPlantCode-help").performScrollTo()
            .assertTextContains("connect and refresh", substring = true)
        rule.onNodeWithTag("customer-deliveringPlantCode-selected").assertTextContains("No delivering plant selected.")
        rule.onNodeWithTag("customer-deliveringPlantCode-search").assertDoesNotExist()
        rule.onNodeWithTag("customer-deliveringPlantCode-manual").assertDoesNotExist()
        rule.runOnIdle { assertEquals("", holder.draft!!.form.detail("deliveringPlantCode")) }
        rule.onNodeWithTag("customer-save-draft").assertExists()
        assertTrue(backend.queued.isEmpty())
    }

    @Test fun plantSelectionSurvivesChannelChangesButNotSalesOrganizationChanges() {
        val holder = CustomerDraftHolder()
        val backend = Backend(config, geography); show(backend, holder); waitTag("customer-firstName")
        rule.onNodeWithTag("customer-deliveringPlantCode-option-1000").performScrollTo().performClick()
        choose("customer-distributionChannelCode", "Services (50)")
        rule.runOnIdle { assertEquals("1000", holder.draft!!.form.detail("deliveringPlantCode")) }
        choose("customer-salesOrgCode", "ARI (2000)")
        rule.onNodeWithTag("customer-deliveringPlantCode-help").performScrollTo()
        rule.onNodeWithTag("customer-deliveringPlantCode-option-1000").assertDoesNotExist()
        rule.onNodeWithTag("customer-deliveringPlantCode-selected").assertTextContains("No delivering plant selected.")
        rule.runOnIdle { assertEquals("", holder.draft!!.form.detail("deliveringPlantCode")) }
    }

    @Test fun paymentTermsSearchChoosesTheListedCodeInsteadOfTheTypedDescription() {
        val holder = CustomerDraftHolder()
        val backend = Backend(config, geography); show(backend, holder); waitTag("customer-firstName")
        rule.onNodeWithTag("customer-paymentTermsCode").performScrollTo().performClick()
        waitTag("customer-paymentTermsCode-search")
        rule.onNodeWithTag("customer-paymentTermsCode-search").performTextInput("not a payment term")
        rule.onNodeWithTag("customer-paymentTermsCode-no-match").assertExists()
        rule.onNodeWithTag("customer-paymentTermsCode-use-typed").assertDoesNotExist()
        rule.onNodeWithTag("customer-paymentTermsCode-manual").assertDoesNotExist()
        rule.runOnIdle { assertEquals("", holder.draft!!.form.detail("paymentTermsCode")) }
        rule.onNodeWithText("Cancel").performClick()
        rule.onNodeWithTag("customer-paymentTermsCode").performClick()
        rule.onNodeWithTag("customer-paymentTermsCode-search").performTextInput("7 days")
        rule.onNodeWithTag("customer-paymentTermsCode-required-help").assertTextContains("Submit for approval", substring = true)
        rule.onNodeWithTag("customer-paymentTermsCode-blank").assertTextContains("Leave blank for draft")
        rule.onNodeWithTag("customer-paymentTermsCode-confirm").assertTextContains("Use Due in 7 days (0003)")
        rule.runOnIdle { assertEquals("", holder.draft!!.form.detail("paymentTermsCode")) }
        rule.onNodeWithTag("customer-paymentTermsCode-confirm").performClick()
        rule.onNodeWithTag("customer-paymentTermsCode").assertTextContains("Due in 7 days (0003)")
        rule.runOnIdle { assertEquals("0003", holder.draft!!.form.detail("paymentTermsCode")) }
        // A later search is not a replacement until the person confirms a choice.
        rule.onNodeWithTag("customer-paymentTermsCode").performClick()
        rule.onNodeWithTag("customer-paymentTermsCode-search").performTextInput("cash")
        rule.onNodeWithText("Cancel").performClick()
        rule.runOnIdle { assertEquals("0003", holder.draft!!.form.detail("paymentTermsCode")) }
        rule.onNodeWithTag("customer-paymentTermsCode").performClick()
        rule.onNodeWithTag("customer-paymentTermsCode-blank").performClick()
        rule.runOnIdle { assertEquals("", holder.draft!!.form.detail("paymentTermsCode")) }
        rule.onNodeWithTag("census-save").performClick()
        waitTag("customer-missing-paymentTermsCode")
        rule.onNodeWithTag("customer-save-draft").assertExists()
        assertTrue(backend.queued.isEmpty())
    }

    @Test fun oldUnlistedPaymentTermsStayInTheDraftUntilAnOfficialOptionIsChosen() {
        val holder = CustomerDraftHolder().apply {
            keep(CustomerCapture.Draft(CustomerCapture.Form(details = mapOf("paymentTermsCode" to "7 days")), null, null))
        }
        val backend = Backend(config, geography); show(backend, holder); waitTag("customer-firstName")
        rule.onNodeWithTag("customer-paymentTermsCode-help").performScrollTo()
            .assertTextContains("The saved payment terms are not in the current list.", substring = true)
        rule.runOnIdle { assertEquals("7 days", holder.draft!!.form.detail("paymentTermsCode")) }
        rule.onNodeWithTag("customer-paymentTermsCode").performScrollTo().performClick()
        rule.onNodeWithTag("customer-paymentTermsCode-search").performTextInput("0003")
        rule.onNodeWithText("Due in 7 days (0003)").performClick()
        rule.runOnIdle { assertEquals("0003", holder.draft!!.form.detail("paymentTermsCode")) }
    }

    @Test fun missingPaymentTermsListExplainsHowToDownloadItWithoutOfferingMadeUpTerms() {
        val cfg = JSONObject(config.toString())
        val rows = cfg.getJSONObject("customerMaster").getJSONArray("lists")
        val kept = JSONArray()
        for (i in 0 until rows.length()) if (rows.getJSONObject(i).getString("list") != "payment_terms") kept.put(rows.getJSONObject(i))
        cfg.getJSONObject("customerMaster").put("lists", kept)
        val backend = Backend(cfg, geography); show(backend); waitTag("customer-firstName")
        rule.onNodeWithTag("customer-paymentTermsCode-help").performScrollTo()
            .assertTextContains("Payment terms are not saved on this phone yet.", substring = true)
        rule.onNodeWithTag("customer-paymentTermsCode").performScrollTo().performClick()
        rule.onNodeWithText("This list is not saved on this phone yet. Connect to the internet and reopen Add customer to download it. You can use Save as draft to keep your entries for later.").assertExists()
        rule.onNodeWithTag("customer-paymentTermsCode-manual").assertDoesNotExist()
        rule.onNodeWithText("Use value").assertDoesNotExist()
        rule.onNodeWithText("Close").performClick()
        rule.onNodeWithTag("customer-save-draft").assertExists()
        assertTrue(backend.queued.isEmpty())
    }

    @Test fun salesOfficeMissingMarkClearsAfterSelectionAndReturnsWhenOrganizationChanges() {
        val backend = Backend(config, geography); show(backend); waitTag("customer-firstName")
        rule.onNodeWithTag("census-save").performClick()
        waitTag("customer-missing-salesOfficeCode")
        rule.onNodeWithTag("customer-salesOfficeCode").performScrollTo().performClick()
        rule.onNodeWithTag("customer-salesOfficeCode-search").performTextInput("100")
        rule.onNodeWithTag("customer-salesOfficeCode-option").performClick()
        rule.onNodeWithTag("customer-missing-salesOfficeCode").assertDoesNotExist()
        choose("customer-salesOrgCode", "ARI (2000)")
        rule.onNodeWithTag("customer-missing-salesOfficeCode").assertExists()
        rule.onNodeWithTag("customer-salesOfficeCode-help").performScrollTo()
            .assertTextContains("No sales offices are saved for ARI (2000)", substring = true)
        assertTrue(backend.queued.isEmpty())
    }

    @Test fun completionMarkersAppearOnTextAndDropdownLabelsBeforeSubmitting() {
        val backend = Backend(config, geography); show(backend); waitTag("customer-firstName")
        rule.onNodeWithTag("customer-required-help").assertTextContains("* Required to complete the customer profile.", substring = true)
        for (key in listOf("registeredName", "firstName", "lastName", "mobileNo", "taxClassificationCode", "countryCode",
            "regionCode", "provinceCode", "municipalityCode", "barangayCode", "salesOrgCode", "salesOfficeCode",
            "distributionChannelCode", "customerGroupCode", "typeOfBusiness", "paymentTermsCode", "pricingProcedureCode",
            "deliveringPlantCode", "shipToParty", "shipToAddress", "contactPerson", "shipToMobileNo"))
            rule.onNodeWithTag("customer-$key").performScrollTo().assertTextContains("${CustomerCapture.label(key)} *")
        for (key in listOf("tradeName", "middleName", "email", "telNo", "tin", "houseNo", "street1", "street2", "floor",
            "roomStallNo", "postalCode", "creditLimit", "salesPartnerCode", "shipToEmail"))
            rule.onNodeWithTag("customer-$key").performScrollTo().assertTextContains(CustomerCapture.label(key))
        choose("customer-distributionChannelCode", "Route Sales (41)")
        for (key in listOf("customerGroup1Code", "customerGroup2Code"))
            rule.onNodeWithTag("customer-$key").performScrollTo().assertTextContains("${CustomerCapture.label(key)} *")
        choose("customer-distributionChannelCode", "Services (50)")
        for (key in listOf("customerGroup1Code", "customerGroup2Code")) rule.onNodeWithTag("customer-na-$key").assertExists()
        choose("customer-distributionChannelCode", "Distributive Trade (40)")
        for (field in CustomerMaster.CUSTOMER_FIELDS.filter { it.adp })
            rule.onNodeWithTag("customer-${field.key}").performScrollTo().assertTextContains("${field.label} *")
        rule.onNodeWithTag("customer-save-draft").assertExists()
        rule.onNodeWithTag("customer-save-incomplete").assertDoesNotExist()
        assertTrue(backend.queued.isEmpty())
    }

    @Test fun allFormerAdminControlsAndConditionalAdpAreVisible() {
        val backend = Backend(config, geography); show(backend); waitTag("customer-firstName")
        for (key in listOf("taxClassificationCode", "countryCode", "salesOfficeCode", "salesPartnerCode", "paymentTermsCode",
            "creditLimit", "pricingProcedureCode", "deliveringPlantCode", "shipToParty", "shipToAddress", "contactPerson", "shipToMobileNo", "shipToEmail"))
            rule.onNodeWithTag("customer-$key").performScrollTo().assertExists()
        assertTrue(rule.onAllNodesWithTag("customer-distributorCode").fetchSemanticsNodes().isEmpty())
        choose("customer-distributionChannelCode", "Distributive Trade (40)")
        for (field in CustomerMaster.CUSTOMER_FIELDS.filter { it.adp }) rule.onNodeWithTag("customer-${field.key}").performScrollTo().assertExists()
        choose("customer-distributionChannelCode", "Services (50)")
        assertTrue(rule.onAllNodesWithTag("customer-distributorCode").fetchSemanticsNodes().isEmpty())
    }

    @Test fun saveWithMissingFieldsMarksThemAndServicesHasNoGroups() {
        val backend = Backend(config, geography); show(backend)
        waitTag("customer-firstName")
        rule.onAllNodesWithTag("customer-customerName").assertCountEquals(0)
        rule.onNodeWithTag("census-save").performClick(); rule.waitForIdle()
        for (k in listOf("firstName", "lastName", "registeredName", "mobileNo", "regionCode", "coordinates", "distributionChannelCode", "contactPerson")) waitTag("customer-missing-$k", 3_000)
        rule.onNodeWithTag("customer-missing-firstName").assertTextContains("First Name is required.")
        rule.onNodeWithTag("customer-missing-lastName").assertTextContains("Last Name is required.")
        rule.onAllNodesWithTag("customer-missing-middleName").assertCountEquals(0)
        rule.onNodeWithTag("customer-missing-mobileNo").assertTextContains(CustomerCapture.CUSTOMER_MOBILE_REQUIRED)
        shot("06-missing-fields")
        choose("customer-distributionChannelCode", "Services (50)")
        waitTag("customer-na-customerGroup1Code"); waitTag("customer-na-customerGroup2Code")
        assertTrue(rule.onAllNodesWithTag("customer-missing-customerGroup1Code").fetchSemanticsNodes().isEmpty())
        shot("07-services-no-groups")
        assertTrue(backend.queued.isEmpty())
    }
}
