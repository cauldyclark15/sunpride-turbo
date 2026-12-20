package com.sunpride.field

import android.graphics.Bitmap
import android.view.accessibility.AccessibilityNodeInfo
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import com.sunpride.field.auth.EnrollmentState
import com.sunpride.field.auth.KeystoreSessionVault
import com.sunpride.field.device.KeystoreDeviceKey
import com.sunpride.field.device.RequestSigner
import com.sunpride.field.ui.*
import com.sunpride.field.ui.diagnosticvisit.VisitLocation
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import java.io.File

/** Opt-in real USB control + auth + HTTP + SQLCipher proof, with marked sample accounts only.
 * GPS has an explicit no-fix provider. The receipt is a real camera photo of the test surroundings,
 * not proof of a real cash deposit. Host barriers decide the same request in the office authority. */
class PhoneWorkflowCompletionTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val ctx get() = rule.activity.applicationContext
    private val args get() = InstrumentationRegistry.getArguments()
    private val runId get() = checkNotNull(args.getString("proofRun"))
    private val alias = "sp385-completion-${java.util.UUID.randomUUID()}"
    private var index = 0
    private var completed = false
    private fun file(name: String) = File(ctx.filesDir, "sp385-completion-$name")
    private fun waitFor(check: () -> Boolean) = rule.waitUntil(90_000, check)
    private fun waitTag(name: String) = waitFor { rule.onAllNodesWithTag(name).fetchSemanticsNodes().isNotEmpty() }
    private fun tap(name: String) { waitTag(name); runCatching { rule.onNodeWithTag(name).performScrollTo() }; rule.onNodeWithTag(name).assertIsDisplayed().performClick(); rule.waitForIdle() }
    private fun type(name: String, value: String) { waitTag(name); rule.onNodeWithTag(name).performScrollTo().performTextReplacement(value); androidx.test.espresso.Espresso.closeSoftKeyboard() }
    private fun shot(name: String) {
        rule.waitForIdle(); Thread.sleep(350)
        var image: Bitmap? = null
        repeat(4) { if (image == null) { image = InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot(); if (image == null) Thread.sleep(250) } }
        val dir = File(ctx.getExternalFilesDir(null), "sp385-completion/$runId").apply { mkdirs() }
        file("screens-dir").writeText("sp385-completion/$runId")
        File(dir, "${(++index).toString().padStart(2, '0')}-$name.png").outputStream().use { checkNotNull(image).compress(Bitmap.CompressFormat.PNG, 100, it) }
        image?.recycle()
    }
    private fun barrier(name: String) {
        file("$name-ready").writeText(runId)
        runBlocking { kotlinx.coroutines.withTimeout(120_000) { while (!file(name).exists() || file(name).readText() != runId) kotlinx.coroutines.delay(100) } }
    }
    private fun allowCameraIfAsked() {
        Thread.sleep(750)
        val root = InstrumentationRegistry.getInstrumentation().uiAutomation.rootInActiveWindow ?: return
        for (id in listOf("com.android.permissioncontroller:id/permission_allow_foreground_only_button", "com.android.permissioncontroller:id/permission_allow_button", "com.google.android.permissioncontroller:id/permission_allow_foreground_only_button"))
            root.findAccessibilityNodeInfosByViewId(id).firstOrNull()?.performAction(AccessibilityNodeInfo.ACTION_CLICK)
    }
    @After fun close() { if (!completed) runCatching { shot("failure") }; KeystoreDeviceKey.delete(alias) }

    @Test fun finishRemainingForms() {
        val input = file("proof.json")
        assumeTrue("SP-0385 opt-in SAMPLE fixture absent", input.exists())
        check(BuildConfig.DEBUG && BuildConfig.APPLICATION_ID == "com.sunpride.field.dev")
        val f = JSONObject(input.readText()); input.delete()
        val environment = AppEnvironment(f.getString("origin")); check(environment.apiOrigin == "http://127.0.0.1:5010")
        val key = KeystoreDeviceKey.loadOrCreate(ctx, alias)
        file("key.json").writeText(JSONObject().put("publicKey", key.publicKeyBase64).put("keyId", RequestSigner.bodyDigest(key.publicKeySpki)).toString())
        barrier("registered")
        val backend = LiveFieldBackend(environment, KeystoreSessionVault(ctx, "$alias-session", "$alias-vault"), ctx) { key }
        val noFix = object : VisitLocation { override val requiresPermission = false; override suspend fun fix(): JSONObject? = null }
        rule.setContent { FieldApp(environment, false, backend = backend, visitLocation = noFix) }
        waitTag("email"); type("email", f.getString("email")); type("password", f.getString("password")); tap("sign-in")
        val checker = args.getString("workflow") == "checker"
        if (!checker) { waitTag("switch-mode-mapping"); tap("switch-mode-mapping"); tap("nav-home"); shot("mapping-home") }
        else waitTag("nav-more")
        val device = (backend.refreshEnrollment(key) as EnrollmentState.Ready).deviceId
        fun send() { backend.today(device, key, true) }
        if (checker) {
            tap("nav-more"); tap("truckstock-open"); waitTag("checker-load-tab"); tap("checker-load-tab"); shot("checker-loads")
            tap("checker-load-${f.getString("loadWeekId")}"); type("checker-loaded-${f.getString("product")}", "8"); shot("checker-actual-load")
            tap("checker-load-save"); waitTag("checker-load-message"); shot("checker-load-saved"); send()
            barrier("loaded")
            tap("checker-count-tab"); tap("checker-week-${f.getString("weekId")}")
            for ((field, value) in listOf("unsoldBase" to "17", "damagedBase" to "0", "expiredBase" to "0", "customerReturnsBase" to "0", "empties" to "0", "remainingBase" to "0"))
                type("checker-${f.getString("product")}-$field", value)
            rule.onNodeWithTag("audit-signature").performScrollTo().performTouchInput { swipe(androidx.compose.ui.geometry.Offset(width*.1f,height*.7f), androidx.compose.ui.geometry.Offset(width*.8f,height*.3f),500) }
            shot("checker-signature"); tap("checker-save"); waitTag("checker-message"); send(); shot("checker-count-saved")
        } else {
            if (args.getString("resumeStock") != "true") {
            tap("nav-more"); tap("census-open")
            waitFor { rule.onAllNodesWithTag("customer-firstName").fetchSemanticsNodes().isNotEmpty() || rule.onAllNodesWithTag("customer-drafts-new").fetchSemanticsNodes().isNotEmpty() }
            if (rule.onAllNodesWithTag("customer-drafts-new").fetchSemanticsNodes().isNotEmpty()) tap("customer-drafts-new")
            type("customer-registeredName", "Sample ${f.getString("customerSuffix")}")
            type("customer-firstName", "Sample"); type("customer-lastName", f.getString("customerSuffix")); shot("customer-name-only")
            tap("census-save"); waitTag("census-saved-ok"); shot("customer-saved"); tap("census-saved-ok"); send()
            tap("nav-more"); tap("remit-open"); type("remit-amount", "2.00"); tap("remit-channel-gcash"); type("remit-reference", "SAMPLE-$runId")
            tap("remit-camera"); allowCameraIfAsked(); waitTag("remit-shutter"); Thread.sleep(1500); shot("receipt-camera"); tap("remit-shutter")
            waitFor { rule.onAllNodesWithText("Retake photo").fetchSemanticsNodes().isNotEmpty() }; shot("remittance-photo")
            tap("remit-save"); waitTag("remit-saved"); shot("remittance-saved"); send()
            tap("account-back"); tap("truckstock-open"); waitTag("stock-request-new")
            tapText("Truck count"); type("truck-count-${f.getString("productCode")}", "17")
            rule.onNodeWithTag("audit-signature").performScrollTo().performTouchInput { swipe(androidx.compose.ui.geometry.Offset(width*.1f,height*.7f), androidx.compose.ui.geometry.Offset(width*.8f,height*.3f),500) }
            shot("salesman-week-count"); tap("truck-stock-save"); waitTag("truck-stock-saved"); send()
            tapText("Back to stock requests")
            } else { tap("nav-more"); tap("truckstock-open"); waitTag("stock-request-new") }
            tap("stock-request-new")
            // There can be other marked sample trucks in the lane; choose this fixture's explicitly.
            val vehicles = backend.domainForms("truckweek", false)!!.getJSONArray("vehicles")
            val truck = (0 until vehicles.length()).map(vehicles::getJSONObject).single { it.getString("id") == f.getString("vehicle") }
            rule.onNodeWithText(truck.getString("name")).performScrollTo().performClick()
            type("request-qty-${f.getString("productCode")}", "10"); shot("stock-request"); tap("stock-request-submit"); waitTag("stock-request-message"); send()
            barrier("rejected")
            tapText("Refresh"); waitFor { rule.onAllNodesWithText("Rejected").fetchSemanticsNodes().isNotEmpty() }; shot("request-rejected")
            val requests = backend.domainForms("truckweek", false)!!.getJSONArray("requests")
            val request = (0 until requests.length()).map(requests::getJSONObject).single { it.getString("status") == "rejected" }
            file("request-id").writeText(request.getString("id"))
            tap("stock-request-${request.getString("id")}"); type("request-qty-${f.getString("productCode")}", "8"); tap("stock-request-submit"); waitTag("stock-request-message"); send()
            barrier("approved")
            tapText("Refresh"); waitFor { rule.onAllNodesWithText("Approved").fetchSemanticsNodes().isNotEmpty() }; shot("request-approved")
        }
        file("result.json").writeText(JSONObject().put("runId",runId).put("workflow", if(checker) "checker" else "salesman").put("screenshots",index).toString())
        completed = true
    }
    private fun tapText(text: String) { val node = rule.onNodeWithText(text, useUnmergedTree = false); runCatching { node.performScrollTo() }; node.assertIsDisplayed().performClick(); rule.waitForIdle() }
}
