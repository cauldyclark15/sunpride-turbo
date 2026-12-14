package com.sunpride.field.census

import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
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

/** SP-0314: fake storage/setup boundaries; physical execution is separate from compilation. */
class RegisteredNameScreenTest {
    @get:Rule val rule = createAndroidComposeRule<androidx.activity.ComponentActivity>()
    private class Backend : FieldBackend {
        @Volatile var disk: String? = null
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
        override suspend fun fix(): JSONObject = error("No location needed for these name checks")
    }
    private fun waitTag(tag: String) = rule.waitUntil(10_000) { rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty() }

    @Test fun searchedTextNeedsConfirmationAndNeverBecomesThePersonsName() {
        val backend = Backend()
        val generation = mutableStateOf(0)
        rule.setContent {
            key(generation.value) {
                MaterialTheme { CensusScreen(backend, noLocation, {}, initialName = "Sample Store Inc.") }
            }
        }
        waitTag("customer-use-searched-name")
        rule.onNodeWithTag("customer-registeredName-help").assertTextContains("not the person's name", substring = true)
        rule.onNodeWithTag("customer-registeredName-search").assertTextContains("Sample Store Inc.", substring = true)
        assertEquals("", rule.onNodeWithTag("customer-registeredName").fetchSemanticsNode().config[
            androidx.compose.ui.semantics.SemanticsProperties.EditableText].text)
        assertEquals("", rule.onNodeWithTag("customer-firstName").fetchSemanticsNode().config[
            androidx.compose.ui.semantics.SemanticsProperties.EditableText].text)
        rule.onNodeWithTag("customer-use-searched-name").performScrollTo().performClick()
        rule.onNodeWithTag("customer-registeredName").assertTextContains("Sample Store Inc.")
        rule.onNodeWithTag("customer-use-searched-name").assertDoesNotExist()
        rule.onNodeWithTag("customer-firstName").performScrollTo().performTextInput("Ana")
        rule.onNodeWithTag("customer-save-draft").performClick()
        waitTag("customer-drafts-new")
        val entry = CustomerDrafts.parse(backend.disk).saved.single()
        assertEquals("Sample Store Inc.", entry.draft.form.registeredName)
        assertEquals("Ana", entry.draft.form.firstName)
        assertEquals("", entry.draft.form.customerName)
        rule.runOnIdle { generation.value++ }
        waitTag("customer-drafts-new")
        rule.onNodeWithTag("customer-draft-${entry.id}").performScrollTo().performClick()
        rule.onNodeWithTag("customer-registeredName").performScrollTo().assertTextContains("Sample Store Inc.")
        rule.onNodeWithTag("customer-use-searched-name").assertDoesNotExist()
    }

    @Test fun untouchedHeldFormOffersSearchButStartingAnotherCustomerClearsIt() {
        val backend = Backend()
        val holder = CustomerDraftHolder().apply {
            replace(CustomerDrafts(active = CustomerCapture.Draft(CustomerCapture.Form(), null, null)))
        }
        rule.setContent {
            MaterialTheme { CensusScreen(backend, noLocation, {}, initialName = "Sample Store", draftHolder = holder) }
        }
        waitTag("customer-use-searched-name")
        rule.onNodeWithTag("customer-save-draft").performClick()
        waitTag("customer-drafts-new")
        rule.onNodeWithTag("customer-drafts-new").performClick()
        waitTag("customer-save-draft")
        rule.onNodeWithTag("customer-use-searched-name").assertDoesNotExist()
        assertEquals("", CustomerDrafts.parse(backend.disk).saved.single().draft.form.registeredName)
    }

    @Test fun restoredDraftDoesNotInheritSearchTextOrReplaceAnyName() {
        val backend = Backend()
        backend.disk = CustomerDrafts(active = CustomerCapture.Draft(CustomerCapture.Form(firstName = "Ana"), null, null)).json()
        rule.setContent { MaterialTheme { CensusScreen(backend, noLocation, {}, initialName = "Unrelated search") } }
        waitTag("customer-save-draft")
        rule.onNodeWithTag("customer-use-searched-name").assertDoesNotExist()
        rule.onNodeWithTag("customer-firstName").performScrollTo().assertTextContains("Ana")
        rule.onNodeWithTag("customer-save-draft").performClick()
        waitTag("customer-drafts-new")
        val saved = CustomerDrafts.parse(backend.disk).saved.single().draft.form
        assertEquals("", saved.registeredName)
        assertEquals("", saved.customerName)
        assertEquals("Ana", saved.firstName)
    }

    @Test fun conflictingDraftDetailsCannotRejectOrReplaceTheVisibleName() {
        val backend = Backend()
        // Deliberately conflicting serialized copies, not a claim about a real person's draft.
        val draft = JSONObject(CustomerCapture.draftJson(CustomerCapture.Draft(
            CustomerCapture.Form(registeredName = "Visible Store", firstName = "Ana"), null, null)))
        draft.getJSONObject("details").put("registeredName", "")
        backend.disk = draft.toString()
        val generation = mutableStateOf(0)
        rule.setContent {
            key(generation.value) { MaterialTheme { CensusScreen(backend, noLocation, {}) } }
        }
        waitTag("customer-save-draft")
        rule.onNodeWithTag("customer-registeredName").performScrollTo().assertTextContains("Visible Store")
        rule.onNodeWithTag("census-save").performClick()
        waitTag("customer-missing-lastName")
        rule.onNodeWithTag("customer-missing-registeredName").assertDoesNotExist()
        rule.onNodeWithTag("customer-registeredName").performScrollTo().performTextReplacement("Peña & Sons #7")
        rule.onNodeWithTag("customer-save-draft").performClick()
        waitTag("customer-drafts-new")
        val saved = CustomerDrafts.parse(backend.disk).saved.single()
        assertEquals("Peña & Sons #7", saved.draft.form.registeredName)
        rule.runOnIdle { generation.value++ }
        waitTag("customer-drafts-new")
        rule.onNodeWithTag("customer-draft-${saved.id}").performScrollTo().performClick()
        rule.onNodeWithTag("customer-registeredName").performScrollTo().assertTextContains("Peña & Sons #7")
        rule.onNodeWithTag("customer-registeredName").performTextReplacement("")
        rule.onNodeWithTag("census-save").performClick()
        waitTag("customer-missing-registeredName")
    }

    @Test fun missingNameExplainsHowToContinueAndDisappearsWhenFilled() {
        val backend = Backend()
        rule.setContent { MaterialTheme { CensusScreen(backend, noLocation, {}) } }
        waitTag("customer-save-draft")
        rule.onNodeWithTag("census-save").performClick()
        waitTag("customer-missing-registeredName")
        rule.onNodeWithTag("customer-missing-registeredName").assertTextContains(CustomerCapture.REGISTERED_NAME_REQUIRED)
        rule.onNodeWithTag("customer-registeredName").performScrollTo().performTextInput("Peña & Sons #7")
        rule.onNodeWithTag("customer-missing-registeredName").assertDoesNotExist()
        rule.onNodeWithTag("customer-save-draft").performClick()
        waitTag("customer-drafts-new")
        assertEquals("Peña & Sons #7", CustomerDrafts.parse(backend.disk).saved.single().draft.form.registeredName)
    }
}
