package com.sunpride.field.census

import androidx.activity.ComponentActivity
import androidx.compose.runtime.*
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import com.sunpride.field.AppEnvironment
import com.sunpride.field.FieldFeatures
import com.sunpride.field.auth.AuthFailure
import com.sunpride.field.auth.EnrollmentState
import com.sunpride.field.device.DeviceSigner
import com.sunpride.field.device.KeyProtection
import com.sunpride.field.ui.FieldApp
import com.sunpride.field.ui.FieldBackend
import com.sunpride.field.ui.TodayData
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

/** SP-0350: scripted connection/auth boundaries only; not a live-phone reproduction. */
class CustomerRefreshUiTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private class Backend : FieldBackend {
        var epoch by mutableLongStateOf(1L)
        @Volatile var disk: String? = null
        override val authorizationEpoch get() = epoch
        override val customerDraftOwner get() = "same-session/account/device/scope"
        override val isSignedIn = true
        override val cachedDeviceId = "device"
        override fun loadSigner() = object : DeviceSigner {
            override val publicKeySpki = byteArrayOf(1, 2, 3)
            override val protection = KeyProtection.SOFTWARE
            override fun signDer(message: ByteArray): ByteArray = error("No signing in this fixture")
        }
        override fun signIn(email: String, password: String) = Unit
        override fun signOut() = Unit
        override fun refreshEnrollment(signer: DeviceSigner): EnrollmentState = throw AuthFailure(AuthFailure.Kind.OFFLINE)
        override fun today(deviceId: String, signer: DeviceSigner, sync: Boolean) = TodayData(stale = true)
        override fun customerDraft() = disk
        override fun saveCustomerDraft(json: String?) { disk = json }
    }

    @Test fun offlineRefreshAndCompositionRecreationKeepTheOpenFormAndDraft() {
        val backend = Backend()
        val session = CustomerDraftSession()
        val restoration = androidx.compose.ui.test.junit4.StateRestorationTester(rule)
        restoration.setContent {
            FieldApp(AppEnvironment("http://127.0.0.1:5000"), dark = true, backend = backend,
                features = FieldFeatures.ALL, customerDraftSession = session)
        }
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("today-add-store").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("today-add-store").performClick()
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("customer-firstName").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("customer-firstName").performScrollTo().performTextInput("Ana")
        rule.runOnIdle { backend.epoch++ } // projection authorization can retire during a background refresh
        rule.onNodeWithTag("customer-firstName").assertTextContains("Ana")
        rule.onNodeWithTag("customer-save-draft").assertIsDisplayed()
        rule.runOnIdle {
            assertEquals("Ana", session.forOwner(backend.customerDraftOwner).draft!!.form.firstName)
        }
        restoration.emulateSavedInstanceStateRestore() // Activity-style saved state, same ViewModel-owned latest draft
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("customer-firstName").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("customer-firstName").performScrollTo().assertTextContains("Ana")
        rule.onNodeWithTag("customer-save-draft").performClick()
        rule.waitUntil(10_000) { CustomerDrafts.parse(backend.disk).saved.isNotEmpty() }
        assertEquals("Ana", CustomerDrafts.parse(backend.disk).saved.single().draft.form.firstName)
        rule.onNodeWithTag("email").assertDoesNotExist()
    }
}
