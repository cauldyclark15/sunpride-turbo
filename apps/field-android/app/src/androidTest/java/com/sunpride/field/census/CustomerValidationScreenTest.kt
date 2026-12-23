package com.sunpride.field.census

import android.graphics.Bitmap
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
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

/** SP-0431 physical UI regression: real production form, sample lists and an in-memory queue.
 * No network, account, actual customer, camera or GPS permission is used. Not an upload proof. */
class CustomerValidationScreenTest {
    @get:Rule val rule = createAndroidComposeRule<androidx.activity.ComponentActivity>()
    private val extraKey = "cf_" + "a".repeat(32)
    private val config = JSONObject().put("customerMaster", JSONObject().put("salesOrgCode", "1000")
        .put("lists", JSONArray()
            .put(JSONObject().put("list", "sales_organization").put("code", "1000").put("name", "Sample organization"))
            .put(JSONObject().put("list", "country").put("code", "PH").put("name", "Philippines"))
            .put(JSONObject().put("list", "tax_classification").put("code", "1").put("name", "Sample tax choice")))
        .put("enrollmentForm", JSONObject().put("fields", JSONArray().put(JSONObject().put("key", extraKey)
            .put("label", "Sample extra number").put("kind", "number")))))
    private class Backend(private val config: JSONObject) : FieldBackend {
        val queued = java.util.concurrent.CopyOnWriteArrayList<JSONObject>()
        @Volatile private var draft: String? = null
        override val isSignedIn = true
        override fun loadSigner(): DeviceSigner = error("No network in this UI test")
        override fun signIn(email: String, password: String) = Unit
        override fun signOut() = Unit
        override fun refreshEnrollment(signer: DeviceSigner) = EnrollmentState.SignedOut
        override fun censusConfig() = config
        override fun customerDraft() = draft
        override fun saveCustomerDraft(json: String?) { draft = json }
        override fun queueCensus(payload: JSONObject) { CensusRules.validate(payload); queued += payload }
    }
    private val noLocation = object : VisitLocation {
        override val requiresPermission = false
        override suspend fun fix(): JSONObject = error("Location is optional; never requested by submission")
    }
    private val named = CustomerCapture.Form(registeredName = "Sample Store", firstName = "Ana", lastName = "Sample")
    private fun waitTag(tag: String) = rule.waitUntil(15_000) { rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty() }
    private fun show(form: CustomerCapture.Form): Backend {
        val backend = Backend(config)
        val holder = CustomerDraftHolder().apply { keep(CustomerCapture.Draft(form, null, null)) }
        rule.setContent { MaterialTheme(colorScheme = SunprideTokens.lightColors) {
            Surface(Modifier.fillMaxSize().statusBarsPadding()) { CensusScreen(backend, noLocation, {}, draftHolder = holder) }
        } }
        waitTag("customer-firstName")
        rule.waitUntil(15_000) { runCatching { rule.onNodeWithTag("census-save").assertIsEnabled() }.isSuccess }
        return backend
    }
    private fun replace(key: String, value: String) {
        rule.onNodeWithTag("customer-$key").performScrollTo().performTextReplacement(value)
        rule.waitForIdle()
    }
    private fun shot(name: String) {
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        rule.waitForIdle(); Thread.sleep(500)
        val bitmap = checkNotNull(InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot())
        val folder = File(rule.activity.filesDir, "sp431-proof").apply { mkdirs() }
        File(folder, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
        bitmap.recycle()
    }

    @Test fun nameMessagesClearWhileTypingAndTheVeryNextSubmitSucceeds() {
        val backend = show(named.copy(firstName = "", lastName = ""))
        rule.onNodeWithTag("census-save").performClick()
        waitTag("customer-missing-firstName")
        rule.onNodeWithTag("customer-missing-firstName").assertTextContains("First Name is required.")
        rule.onNodeWithTag("customer-missing-lastName").assertTextContains("Last Name is required.")
        rule.onNodeWithTag("census-save-note").assertTextContains("2 fields", substring = true)
        rule.onNodeWithText("Customer Name missing. Fill it, then retry.").assertDoesNotExist()
        assertTrue(backend.queued.isEmpty())
        rule.onNodeWithTag("customer-firstName").performScrollTo(); shot("01-name-missing")
        replace("firstName", "Ana")
        rule.onNodeWithTag("customer-missing-firstName").assertDoesNotExist()
        rule.onNodeWithTag("customer-missing-lastName").assertExists()
        rule.onNodeWithTag("census-save-note").assertTextContains("Last Name is required.")
        replace("lastName", " ")
        rule.onNodeWithTag("customer-missing-lastName").assertExists()
        replace("lastName", "Sample")
        rule.onNodeWithTag("customer-missing-lastName").assertDoesNotExist()
        rule.onNodeWithTag("census-save-note").assertDoesNotExist()
        rule.onNodeWithTag("census-save").assertIsEnabled()
        rule.onNodeWithTag("customer-firstName").performScrollTo(); shot("02-names-corrected")
        rule.onNodeWithTag("census-save").performClick()
        waitTag("census-saved-dialog")
        assertEquals(1, backend.queued.size)
        val customer = backend.queued.single().getJSONObject("customer")
        assertEquals("Ana Sample", customer.getString("customerName"))
        assertTrue(backend.queued.single().getBoolean("submitForApproval"))
        shot("03-customer-saved")
    }

    @Test fun invalidEmailAndItsBottomMessageStayUntilValidThenClearBeforeResubmission() {
        val backend = show(named.copy(email = "unfinished@"))
        rule.onNodeWithTag("census-save").performClick()
        waitTag("customer-missing-email")
        rule.onNodeWithTag("census-save-note").assertTextContains("Invalid email", substring = true)
        rule.onNodeWithTag("customer-email").performScrollTo(); shot("04-email-invalid")
        replace("email", "still invalid")
        rule.onNodeWithTag("customer-missing-email").assertExists()
        rule.onNodeWithTag("census-save-note").assertTextContains("Invalid email", substring = true)
        replace("middleName", "Sample")
        rule.onNodeWithTag("customer-missing-email").assertExists()
        replace("email", "sample@example.com")
        rule.onNodeWithTag("customer-missing-email").assertDoesNotExist()
        rule.onNodeWithTag("census-save-note").assertDoesNotExist()
        rule.onNodeWithTag("customer-email").performScrollTo(); shot("05-email-corrected")
        rule.onNodeWithTag("census-save").performClick()
        waitTag("census-saved-dialog")
        assertEquals("sample@example.com", backend.queued.single().getJSONObject("customer").getString("email"))
    }

    @Test fun correctionAlsoClearsTheTopAndBottomExplanationFromARefusedSave() {
        // Older drafts can exceed today's visible contact limit. Exercise the actual payload check.
        val backend = show(named.copy(contactPerson = "x".repeat(CustomerCapture.CONTACT_PERSON_MAX + 1)))
        rule.onNodeWithTag("census-save").performClick()
        waitTag("census-save-note")
        rule.onNodeWithTag("census-save-note").assertTextContains("Shorten the contact name.")
        rule.onNodeWithTag("census-message").assertTextContains("Shorten the contact name.")
        assertTrue(backend.queued.isEmpty())
        replace("contactPerson", "Ana Sample")
        rule.onNodeWithTag("census-save-note").assertDoesNotExist()
        rule.onNodeWithText("Shorten the contact name.").assertDoesNotExist()
        rule.onNodeWithTag("census-save").performClick()
        waitTag("census-saved-dialog")
        assertEquals("Ana Sample", backend.queued.single().getString("ownerName"))
    }

    @Test fun pickerCopiedDeliveryAndAdditionalAnswerMessagesFollowTheirCurrentValues() {
        val backend = show(named.copy(sameAsCustomer = false, shipToEmail = "unfinished@",
            details = mapOf("taxClassificationCode" to "old"), customFields = mapOf(extraKey to "not a number")))
        rule.onNodeWithTag("census-save").performClick()
        waitTag("customer-missing-taxClassificationCode")
        rule.onNodeWithTag("customer-missing-shipToEmail").assertExists()
        rule.onNodeWithTag("customer-taxClassificationCode-option-1").performScrollTo().performClick()
        rule.onNodeWithTag("customer-missing-taxClassificationCode").assertDoesNotExist()
        rule.onNodeWithTag("customer-missing-shipToEmail").assertExists()
        rule.onNodeWithTag("customer-sameAsCustomer").performScrollTo().performClick()
        rule.onNodeWithTag("customer-missing-shipToEmail").assertDoesNotExist()
        rule.onNodeWithTag("census-save-note").assertTextContains("Sample extra number", substring = true)
        replace("customFields.$extraKey", "0")
        rule.onNodeWithTag("census-save-note").assertDoesNotExist()
        rule.onNodeWithTag("census-save").performClick()
        waitTag("census-saved-dialog")
        assertEquals(1, backend.queued.size)
        assertEquals("0", backend.queued.single().getJSONObject("customer").getJSONObject("customFields").getString(extraKey))
    }
}
