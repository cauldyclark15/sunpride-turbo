package com.sunpride.field.census

import android.graphics.Bitmap
import androidx.activity.enableEdgeToEdge
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.test.espresso.Espresso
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
import java.io.ByteArrayOutputStream
import java.io.File

/** SP-0406: real Compose screen on a USB phone; storage, network and location are test boundaries. */
class CustomerDiscardScreenTest {
    @get:Rule val rule = createAndroidComposeRule<androidx.activity.ComponentActivity>()
    @org.junit.Before fun allowDraftReminder() {
        if (android.os.Build.VERSION.SDK_INT >= 33) {
            val instrumentation = InstrumentationRegistry.getInstrumentation()
            instrumentation.uiAutomation.grantRuntimePermission(instrumentation.targetContext.packageName,
                android.Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    private class Backend(book: CustomerDrafts) : FieldBackend {
        @Volatile var disk = book.json()
        @Volatile var failWrites = false
        val queued = mutableListOf<JSONObject>()
        override val isSignedIn = true
        override fun loadSigner(): DeviceSigner = error("unused")
        override fun signIn(email: String, password: String) = Unit
        override fun signOut() = Unit
        override fun refreshEnrollment(signer: DeviceSigner) = EnrollmentState.SignedOut
        override fun censusConfig() = JSONObject().put("customerMaster", JSONObject().put("salesOrgCode", "1000")
            .put("lists", JSONArray().put(JSONObject().put("list", "sales_organization").put("code", "1000").put("name", "SFI"))))
        override fun customerDraft() = disk
        override fun checkpointCustomerDraft(json: String?) { check(!failWrites); disk = json }
        override fun queueCensus(payload: JSONObject) { queued += payload }
    }
    private val noLocation = object : VisitLocation {
        override val requiresPermission = false
        override suspend fun fix(): JSONObject = error("Discard must not request a location")
    }
    private fun draft(name: String): CustomerCapture.Draft {
        val bitmap = Bitmap.createBitmap(8, 8, Bitmap.Config.ARGB_8888)
        val photo = ByteArrayOutputStream().also { bitmap.compress(Bitmap.CompressFormat.JPEG, 90, it) }.toByteArray()
        bitmap.recycle()
        return CustomerCapture.Draft(CustomerCapture.Form(registeredName = name, salesOrgCode = "1000", mobileNo = "0917"),
            JSONObject().put("latitude", 10.3).put("longitude", 123.9).put("accuracyMeters", 12)
                .put("fixTime", System.currentTimeMillis()).put("provider", "fused").put("mockSignal", false), photo)
    }
    private fun waitTag(tag: String) = rule.waitUntil(10_000) { rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty() }
    private fun show(backend: Backend): androidx.compose.runtime.MutableState<Int> {
        val generation = mutableStateOf(0)
        rule.runOnUiThread { rule.activity.enableEdgeToEdge() }
        rule.setContent { key(generation.value) { MaterialTheme(colorScheme = SunprideTokens.lightColors) {
            CensusScreen(backend, noLocation, {})
        } } }
        waitTag("census-discard")
        return generation
    }
    private fun screenshot(name: String) {
        rule.waitForIdle()
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val bitmap = checkNotNull(instrumentation.uiAutomation.takeScreenshot())
        val directory = File(instrumentation.targetContext.filesDir, "sp-406-shots").apply { mkdirs() }
        File(directory, "$name.png").outputStream().use { assertTrue(bitmap.compress(Bitmap.CompressFormat.PNG, 100, it)) }
        bitmap.recycle()
    }
    private fun assertDraft(expected: CustomerCapture.Draft, actual: CustomerCapture.Draft?) {
        assertNotNull(actual)
        assertEquals(expected.form, actual!!.form)
        assertEquals(expected.fix.toString(), actual.fix.toString())
        assertArrayEquals(expected.photo, actual.photo)
    }
    private fun openDiscard() {
        rule.onNodeWithTag("census-discard").assertIsDisplayed().performClick()
        waitTag("customer-discard-dialog")
        listOf("keep", "save", "confirm").forEach {
            rule.onNodeWithTag("customer-discard-$it").assertIsDisplayed()
        }
    }

    @Test fun keepEditingAndBackDismissWithoutLosingDetailsAndReopenFromThePhoneCopy() {
        val original = draft("SAMPLE KEPT CUSTOMER")
        val backend = Backend(CustomerDrafts().keep(original))
        val generation = show(backend)
        openDiscard()
        screenshot("01-discard-choice")
        assertDraft(original, CustomerDrafts.parse(backend.disk).active)
        rule.onNodeWithTag("customer-discard-keep").performClick()
        rule.onNodeWithTag("customer-discard-dialog").assertDoesNotExist()
        rule.onNodeWithTag("customer-registeredName").assertTextContains(original.form.registeredName)
        openDiscard()
        Espresso.pressBack()
        rule.onNodeWithTag("customer-discard-dialog").assertDoesNotExist()
        rule.runOnIdle { generation.value++ }
        waitTag("census-discard")
        rule.onNodeWithTag("customer-registeredName").assertTextContains(original.form.registeredName)
        assertDraft(original, CustomerDrafts.parse(backend.disk).active)
        assertTrue(backend.queued.isEmpty())
        screenshot("02-kept-after-reopen")
    }

    @Test fun saveInsteadOfDiscardKeepsIncompleteDetailsWithoutSubmittingOrChangingOtherDrafts() {
        val other = draft("OTHER SAMPLE CUSTOMER")
        val original = draft("SAMPLE SAVE FOR LATER") // first name missing and phone only partly typed
        val book = CustomerDrafts().save(other).keep(original)
        val backend = Backend(book)
        show(backend)
        openDiscard()
        rule.onNodeWithTag("customer-discard-save").performClick()
        waitTag("customer-drafts-new")
        val saved = CustomerDrafts.parse(backend.disk)
        assertEquals(2, saved.saved.size)
        assertDraft(other, saved.saved.single { it.id == book.saved.single().id }.draft)
        val entry = saved.saved.single { it.id != book.saved.single().id }
        assertDraft(original, entry.draft)
        assertTrue(backend.queued.isEmpty())
        screenshot("03-saved-instead-of-discarded")
        rule.onNodeWithTag("customer-draft-${entry.id}").performClick()
        waitTag("census-discard")
        rule.onNodeWithTag("customer-registeredName").assertTextContains(original.form.registeredName)
    }

    @Test fun confirmedDiscardRemovesOnlyTheOpenedDraftAndNeverRestoresItOnReopen() {
        val first = CustomerDrafts().save(draft("SAMPLE TO DISCARD"))
        val id = first.saved.single().id
        val book = first.save(draft("SAMPLE TO KEEP")).open(id)
        val backend = Backend(book)
        val generation = show(backend)
        openDiscard()
        assertEquals(2, CustomerDrafts.parse(backend.disk).saved.size)
        rule.onNodeWithTag("customer-discard-confirm").performClick()
        waitTag("census-message")
        rule.waitUntil(10_000) { CustomerDrafts.parse(backend.disk).saved.size == 1 }
        rule.onNodeWithTag("census-message").assertTextContains(DRAFT_DISCARDED)
        assertEquals("", rule.onNodeWithTag("customer-registeredName").fetchSemanticsNode()
            .config[androidx.compose.ui.semantics.SemanticsProperties.EditableText].text)
        rule.onNodeWithTag("census-discard").assertDoesNotExist()
        val retained = CustomerDrafts.parse(backend.disk)
        assertNull(retained.activeId)
        assertEquals(book.saved.filterNot { it.id == id }.map { it.id }, retained.saved.map { it.id })
        assertDraft(book.saved.single { it.id != id }.draft, retained.saved.single().draft)
        screenshot("04-discarded-only-selected")
        rule.runOnIdle { generation.value++ }
        waitTag("customer-drafts-new")
        rule.onNodeWithTag("customer-draft-$id").assertDoesNotExist()
        assertEquals(1, CustomerDrafts.parse(backend.disk).saved.size)
        assertTrue(backend.queued.isEmpty())
    }

    @Test fun failedDiscardKeepsAllDetailsAndOffersAnHonestRetry() {
        val original = draft("SAMPLE NOT LOST")
        val backend = Backend(CustomerDrafts().keep(original))
        show(backend)
        openDiscard()
        backend.failWrites = true
        rule.onNodeWithTag("customer-discard-confirm").performClick()
        waitTag("census-save-note")
        rule.onNodeWithTag("census-save-note").assertTextContains("Draft not discarded. Your details are still here. Try again.")
        rule.onNodeWithTag("customer-registeredName").assertTextContains(original.form.registeredName)
        assertDraft(original, CustomerDrafts.parse(backend.disk).active)
        assertTrue(backend.queued.isEmpty())
        screenshot("05-failed-discard-keeps-details")
        backend.failWrites = false
        openDiscard()
        rule.onNodeWithTag("customer-discard-confirm").performClick()
        rule.waitUntil(10_000) { backend.disk == null }
        rule.onNodeWithTag("census-message").assertTextContains(DRAFT_DISCARDED)
        rule.onNodeWithTag("census-discard").assertDoesNotExist()
    }
}
