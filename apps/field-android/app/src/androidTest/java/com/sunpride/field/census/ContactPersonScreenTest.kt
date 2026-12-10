package com.sunpride.field.census

import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextReplacement
import com.sunpride.field.auth.EnrollmentState
import com.sunpride.field.device.DeviceSigner
import com.sunpride.field.ui.FieldBackend
import com.sunpride.field.ui.diagnosticvisit.VisitLocation
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

/** SP-0328: fake storage/setup boundaries; compilation does not prove physical execution. */
class ContactPersonScreenTest {
    @get:Rule val rule = createAndroidComposeRule<androidx.activity.ComponentActivity>()
    private class Backend(form: CustomerCapture.Form) : FieldBackend {
        @Volatile var disk: String? = CustomerDrafts(active = CustomerCapture.Draft(form, null, null)).json()
        override val isSignedIn = true
        override fun loadSigner(): DeviceSigner = error("unused")
        override fun signIn(email: String, password: String) = Unit
        override fun signOut() = Unit
        override fun refreshEnrollment(signer: DeviceSigner) = EnrollmentState.SignedOut
        override fun censusConfig() = JSONObject().put("customerMaster", JSONObject().put("salesOrgCode", "1000")
            .put("lists", JSONArray().put(JSONObject().put("list", "sales_organization").put("code", "1000").put("name", "SFI"))))
        override fun customerDraft() = disk
        override fun saveCustomerDraft(json: String?) { disk = json }
        override fun queueCensus(payload: JSONObject) = error("An unfinished profile must not be submitted")
    }
    private val noLocation = object : VisitLocation {
        override val requiresPermission = false
        override suspend fun fix(): JSONObject = error("No location needed for these contact checks")
    }
    private fun waitTag(tag: String) = rule.waitUntil(10_000) { rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty() }
    private fun contact() = rule.onNodeWithTag("customer-contactPerson")
    private fun contactText() = contact().fetchSemanticsNode().config[SemanticsProperties.EditableText].text

    @Test fun contactCopyRequiresConfirmationThenStaysEditableAndSurvivesDraftReopen() {
        val backend = Backend(CustomerCapture.Form(registeredName = "Sample Store", firstName = "María", lastName = "Cruz"))
        val generation = mutableStateOf(0)
        rule.setContent {
            key(generation.value) { MaterialTheme { CensusScreen(backend, noLocation, {}) } }
        }
        waitTag("customer-save-draft")
        rule.onNodeWithTag("customer-contactPerson-help").performScrollTo().assertTextContains(CustomerCapture.CONTACT_PERSON_HELP)
        rule.onNodeWithTag("customer-contactPerson-suggestion").assertTextContains("María Cruz")
        assertEquals("", contactText())
        rule.onNodeWithTag("census-save").performClick()
        waitTag("customer-missing-contactPerson")
        rule.onNodeWithTag("customer-missing-contactPerson").performScrollTo().assertTextContains(CustomerCapture.CONTACT_PERSON_REQUIRED)
        rule.onNodeWithTag("customer-use-customer-name-as-contact").performScrollTo().performClick()
        contact().assertTextContains("María Cruz")
        rule.onNodeWithTag("customer-missing-contactPerson").assertDoesNotExist()
        rule.onNodeWithTag("customer-use-customer-name-as-contact").assertDoesNotExist()
        rule.onNodeWithTag("customer-firstName").performScrollTo().performTextReplacement("Changed")
        contact().performScrollTo().assertTextContains("María Cruz")
        contact().performTextReplacement("Another delivery contact")
        rule.onNodeWithTag("customer-sameAsCustomer").performScrollTo().performClick()
        contact().assertTextContains("Another delivery contact")
        rule.onNodeWithTag("customer-sameAsCustomer").performClick()
        contact().assertTextContains("Another delivery contact")
        rule.onNodeWithTag("customer-use-customer-name-as-contact").assertDoesNotExist()
        rule.onNodeWithTag("customer-save-draft").performClick()
        waitTag("customer-drafts-new")
        val saved = CustomerDrafts.parse(backend.disk).saved.single()
        assertEquals("Another Delivery Contact", CustomerCapture.normalizeText("contactPerson", saved.draft.form.contactPerson))
        rule.runOnIdle { generation.value++ }
        waitTag("customer-drafts-new")
        rule.onNodeWithTag("customer-draft-${saved.id}").performScrollTo().performClick()
        contact().performScrollTo().assertTextContains(saved.draft.form.contactPerson)
        rule.onNodeWithTag("customer-use-customer-name-as-contact").assertDoesNotExist()
    }

    @Test fun anUnknownContactCanStayBlankInADraftWithoutUsingTheStoreName() {
        val backend = Backend(CustomerCapture.Form(registeredName = "Sample Store"))
        rule.setContent { MaterialTheme { CensusScreen(backend, noLocation, {}) } }
        waitTag("customer-save-draft")
        contact().performScrollTo()
        assertEquals("", contactText())
        rule.onNodeWithTag("customer-use-customer-name-as-contact").assertDoesNotExist()
        rule.onNodeWithTag("customer-contactPerson-help").assertTextContains("Save as draft", substring = true)
        rule.onNodeWithTag("customer-save-draft").performClick()
        waitTag("customer-drafts-new")
        val saved = CustomerDrafts.parse(backend.disk).saved.single()
        assertEquals("", saved.draft.form.contactPerson)
        rule.onNodeWithTag("customer-draft-${saved.id}").performScrollTo().performClick()
        contact().performScrollTo()
        assertEquals("", contactText())
    }
}
