package com.sunpride.field.census

import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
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

/** SP-0244: fake boundaries only; no camera, location permission, network or phone mutation is needed.
 * Use title-cased sample names to isolate retention from the existing on-blur formatting policy (SP-0182). */
class CustomerDraftScreenTest {
    @get:Rule val rule = createAndroidComposeRule<androidx.activity.ComponentActivity>()
    private class Backend : FieldBackend {
        @Volatile var disk: String? = null
        @Volatile var failWrites = false
        @Volatile var refreshHeld = false
        val queued = mutableListOf<JSONObject>()
        override val isSignedIn = true
        override fun loadSigner(): DeviceSigner = error("unused")
        override fun signIn(email: String, password: String) = Unit
        override fun signOut() = Unit
        override fun refreshEnrollment(signer: DeviceSigner) = EnrollmentState.SignedOut
        override fun censusConfig() = JSONObject().put("customerMaster", JSONObject().put("salesOrgCode", "1000")
            .put("lists", JSONArray().put(JSONObject().put("list", "sales_organization").put("code", "1000").put("name", "SFI"))))
        override fun customerDraft() = disk
        override fun saveCustomerDraft(json: String?) { check(!failWrites && !refreshHeld); disk = json }
        override fun checkpointCustomerDraft(json: String?) { check(!failWrites); disk = json }
        override fun queueCensus(payload: JSONObject) { queued += payload }
    }
    private val noLocation = object : VisitLocation {
        override val requiresPermission = false
        override suspend fun fix(): JSONObject = error("Drafts must not request a location")
    }
    private fun waitTag(tag: String) = rule.waitUntil(10_000) { rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty() }

    @Test fun severalIncompleteDraftsReopenAfterScreenAndHolderRecreationAndFinalSaveStillChecksFields() {
        val backend = Backend()
        val generation = mutableStateOf(0)
        rule.setContent {
            androidx.compose.runtime.key(generation.value) {
                MaterialTheme(colorScheme = SunprideTokens.lightColors) { CensusScreen(backend, noLocation, {}) }
            }
        }
        waitTag("customer-save-draft")
        rule.onAllNodesWithText("Save as draft").assertCountEquals(1)
        rule.onNodeWithTag("customer-save-draft-top").assertDoesNotExist()
        rule.onNodeWithTag("customer-save-draft").assertIsDisplayed()
        rule.onNodeWithTag("customer-firstName").performScrollTo().performTextInput("First Customer")
        rule.onNodeWithTag("census-camera").performScrollTo()
        rule.onAllNodesWithText("Save as draft").assertCountEquals(1)
        rule.onNodeWithTag("customer-save-draft").assertIsDisplayed().performClick()
        waitTag("customer-drafts-new")
        rule.onAllNodesWithText("Save as draft").assertCountEquals(0)
        rule.onNodeWithTag("customer-drafts-new").performClick()
        rule.onNodeWithTag("customer-firstName").performScrollTo().performTextInput("Second Customer")
        rule.onNodeWithTag("customer-save-draft").performClick()
        waitTag("customer-drafts-new")
        rule.runOnIdle { generation.value++ }
        waitTag("customer-drafts-new")
        rule.onNodeWithTag("customer-draft-${CustomerDrafts.parse(backend.disk).saved.first().id}").performScrollTo().performClick()
        rule.onAllNodesWithText("Save as draft").assertCountEquals(1)
        rule.onNodeWithTag("customer-save-draft").assertIsDisplayed()
        rule.onNodeWithTag("customer-firstName").assertTextContains("First Customer")
        rule.onNodeWithTag("census-save").performClick()
        waitTag("customer-missing-registeredName")
        rule.onNodeWithTag("customer-missing-coordinates").assertDoesNotExist() // SP-0243: location never blocks final Save.
        rule.onNodeWithTag("customer-missing-photo").assertDoesNotExist() // SP-0256: Store Photo is optional.
        assertTrue(backend.queued.isEmpty())
        rule.onNodeWithTag("customer-save-draft").performClick()
        waitTag("customer-drafts-new")
        assertEquals(2, CustomerDrafts.parse(backend.disk).saved.size)
    }

    @Test fun automaticRetentionUsesTheCheckpointDuringARefreshHoldAndReopensWithoutSubmitting() {
        val backend = Backend().apply { refreshHeld = true }
        val generation = mutableStateOf(0)
        rule.setContent {
            androidx.compose.runtime.key(generation.value) { MaterialTheme { CensusScreen(backend, noLocation, {}) } }
        }
        waitTag("customer-save-draft")
        rule.onNodeWithTag("customer-firstName").performScrollTo().performTextInput("Kept Sample")
        rule.waitUntil(10_000) { CustomerDrafts.parse(backend.disk).active?.form?.firstName == "Kept Sample" }
        rule.runOnIdle { generation.value++ }
        waitTag("customer-save-draft")
        rule.onNodeWithTag("customer-firstName").performScrollTo().assertTextContains("Kept Sample")
        assertTrue(backend.queued.isEmpty())
        assertTrue(backend.refreshHeld)
        rule.onNodeWithTag("customer-save-draft").performClick()
        waitTag("customer-drafts-new")
        assertEquals("Kept Sample", CustomerDrafts.parse(backend.disk).saved.single().draft.form.firstName)
        assertTrue(backend.refreshHeld)
        assertTrue(backend.queued.isEmpty())
    }

    @Test fun parallelPreloadBetweenCompositionAndOpeningNeverReplacesTheSavedFormWithEmptyInputs() {
        val backend = Backend()
        val holder = CustomerDraftHolder()
        val draft = CustomerCapture.Draft(CustomerCapture.Form(firstName = "Preloaded Customer", email = "unfinished@", salesOrgCode = "1000"), null, null)
        var preloaded = false
        rule.setContent { MaterialTheme {
            CensusScreen(backend, noLocation, {}, draftHolder = holder)
            androidx.compose.runtime.SideEffect {
                if (!preloaded) { preloaded = true; holder.keep(draft) }
            }
        } }
        waitTag("customer-firstName")
        // The field can exist before the asynchronous holder hydration has rendered.
        try {
            rule.waitUntil(10_000) {
                runCatching { rule.onNodeWithTag("customer-firstName").assertTextContains("Preloaded Customer") }.isSuccess
            }
        } catch (e: androidx.compose.ui.test.ComposeTimeoutException) {
            throw AssertionError("Preload not visible: loaded=${holder.loaded}, holderFirst=${holder.draft?.form?.firstName}, diskFirst=${CustomerDrafts.parse(backend.disk).active?.form?.firstName}", e)
        }
        rule.onNodeWithTag("customer-firstName").performScrollTo().assertTextContains("Preloaded Customer")
        rule.runOnIdle { assertEquals(draft.form, holder.draft!!.form) }
    }

    @Test fun failedDraftWriteKeepsTheFormVisibleForRetry() {
        val backend = Backend()
        rule.setContent { MaterialTheme { CensusScreen(backend, noLocation, {}) } }
        waitTag("customer-save-draft")
        rule.onNodeWithTag("customer-firstName").performScrollTo().performTextInput("Not Lost")
        backend.failWrites = true
        rule.onNodeWithTag("customer-save-draft").performClick()
        waitTag("census-save-note")
        rule.onNodeWithTag("customer-firstName").performScrollTo().assertTextContains("Not Lost")
        assertTrue(backend.queued.isEmpty())
        backend.failWrites = false
        rule.onNodeWithTag("customer-save-draft").performClick()
        waitTag("customer-drafts-new")
        assertEquals("Not Lost", CustomerDrafts.parse(backend.disk).saved.single().draft.form.firstName)
    }
}
