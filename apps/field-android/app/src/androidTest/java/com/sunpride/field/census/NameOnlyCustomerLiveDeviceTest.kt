package com.sunpride.field.census

import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.material3.MaterialTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import com.sunpride.field.AppEnvironment
import com.sunpride.field.BuildConfig
import com.sunpride.field.auth.EnrollmentState
import com.sunpride.field.auth.SessionVaults
import com.sunpride.field.device.KeystoreDeviceKey
import com.sunpride.field.ui.LiveFieldBackend
import com.sunpride.field.ui.SunprideTokens
import com.sunpride.field.ui.diagnosticvisit.AndroidVisitLocation
import kotlinx.coroutines.*
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import java.io.File
import java.net.InetSocketAddress
import java.net.Socket

/** Opt-in USB proof against this issue's isolated running service, with invented accounts only.
 * No fake transport, storage, signing, location or approval. Host removes the connection during entry.
 * The production provider returns no cached customer fix; the live app is untouched. */
class NameOnlyCustomerLiveDeviceTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val context get() = rule.activity.applicationContext
    private fun gate(name: String, facts: JSONObject = JSONObject()) {
        File(context.filesDir, "sp384-$name-ready.json").writeText(facts.toString())
        val go = File(context.filesDir, "sp384-$name-go")
        runBlocking { withTimeout(240_000) { while (!go.exists()) delay(100) } }
        go.delete()
    }
    private fun shot(name: String) {
        rule.waitForIdle()
        val bitmap = checkNotNull(InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot())
        File(rule.activity.getExternalFilesDir(null), "sp384-$name.png").outputStream().use {
            bitmap.compress(Bitmap.CompressFormat.PNG, 100, it)
        }
        bitmap.recycle()
    }
    @Test fun nameOnlyCustomerSavesOfflineSendsAndReceivesWebsiteApproval() {
        val input = File(context.filesDir, "sp384-proof.json")
        assumeTrue("Opt-in local sample account absent", input.exists())
        check(BuildConfig.DEBUG && BuildConfig.APPLICATION_ID == "com.sunpride.field.dev")
        check(InstrumentationRegistry.getArguments().getString("sp384UsbProof") == "SP-0384")
        val f = JSONObject(input.readText()); input.delete()
        check(f.getString("origin") == "http://127.0.0.1:5040")
        val backend = LiveFieldBackend(AppEnvironment(f.getString("origin")), SessionVaults.app(context), context) {
            KeystoreDeviceKey.loadOrCreate(context)
        }
        backend.signIn(f.getString("email"), f.getString("password"))
        val ready = backend.refreshEnrollment(backend.loadSigner()) as EnrollmentState.Ready
        backend.today(ready.deviceId, backend.loadSigner(), true)
        checkNotNull(backend.censusConfig())
        val location = AndroidVisitLocation(context)
        assertNull(location.cachedCustomerFix())
        rule.setContent { MaterialTheme(colorScheme = SunprideTokens.lightColors) {
            Box(Modifier.statusBarsPadding()) { CensusScreen(backend, location, {}) }
        } }
        rule.waitUntil(60_000) { rule.onAllNodesWithTag("customer-firstName").fetchSemanticsNodes().isNotEmpty() }
        gate("offline")
        assertTrue(runCatching { Socket().use { it.connect(InetSocketAddress("127.0.0.1", 5040), 1000) } }.isFailure)
        for ((key, value) in listOf("registeredName" to f.getString("name"), "firstName" to "Sample", "lastName" to "Owner")) {
            rule.onNodeWithTag("customer-$key").performScrollTo().performTextReplacement(value)
        }
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        rule.onNodeWithTag("customer-registeredName").performScrollTo()
        shot("phone-names-only")
        rule.onNodeWithTag("census-save").assertIsDisplayed().performClick()
        rule.waitUntil(60_000) { rule.onAllNodesWithTag("census-saved-dialog").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("census-saved-notice").assertTextEquals(SAVED_OFFLINE)
        shot("phone-offline-saved")
        val saved = backend.censusSaved().single { it.name == f.getString("name") }
        assertEquals("pending", saved.state)
        assertTrue(saved.locationMissing)
        val capture = checkNotNull(saved.captureId)
        gate("send", JSONObject().put("captureId", capture))
        backend.today(ready.deviceId, backend.loadSigner(), true)
        assertEquals("done", backend.censusSaved().single { it.captureId == capture }.state)
        gate("approve", JSONObject().put("captureId", capture))
        backend.today(ready.deviceId, backend.loadSigner(), true)
        val approved = backend.censusSaved().single { it.captureId == capture }
        assertEquals(true, approved.decision?.accepted)
        assertTrue(approved.locationMissing)
        File(rule.activity.getExternalFilesDir(null), "sp384-result.json").writeText(JSONObject()
            .put("captureId", capture).put("savedOffline", true).put("sent", true).put("approved", true)
            .put("locationMissing", approved.locationMissing).toString())
    }
}
