package com.sunpride.field.ui.truckstock

import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import com.sunpride.field.auth.EnrollmentState
import com.sunpride.field.device.*
import com.sunpride.field.ui.*
import kotlinx.coroutines.*
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.junit.runners.Parameterized
import java.io.File
import java.security.KeyPairGenerator
import java.security.spec.ECGenParameterSpec

/** Actual Compose on a locked USB phone; invented downloads, not live service evidence.
 * Run the same scenarios with -e usabilityPhase before|after to retain honest comparisons. */
@RunWith(Parameterized::class)
class PhoneUsabilityTest(private val screen: String) {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val phase get() = InstrumentationRegistry.getArguments().getString("usabilityPhase") ?: "after"
    private val queued = mutableListOf<Pair<String, JSONObject>>()
    private val drafts = mutableMapOf<String, String>()
    private fun sample(): JSONObject {
        val product = JSONObject().put("id", "sample-product").put("productId", "sample-product")
            .put("name", "Sample corned beef").put("code", "SAMPLE-BEEF").put("uom", "PC")
            .put("requestedBase", 100).put("servedBase", 100).put("soldBase", 70)
            .put("countedBase", JSONObject.NULL).put("loadedBase", 100).put("returnedBase", 30).put("salesmanBase", 30)
        val checker = screen.startsWith("checker")
        val week = JSONObject().put("id", "sample-week").put("weekId", "sample-week")
            .put("weekStart", "2026-12-14").put("seller", "Sample Ana Cruz").put("status", "open")
            .put("lines", JSONArray().put(product))
        val request = JSONObject().put("id", "sample-request").put("revision", 1).put("number", "SR-SAMPLE-0001")
            .put("status", "rejected").put("weekStart", "2026-12-14").put("vehicleId", "sample-truck")
            .put("unread", true).put("rejectionReason", "Please reduce the corned beef to 12.")
            .put("lines", JSONArray().put(JSONObject(product.toString()).put("approvedBase", JSONObject.NULL)))
        return JSONObject().put("authorizationExpiresAt", Long.MAX_VALUE).put("localOperations", JSONArray())
            .put("canCheck", checker).put("week", week).put("reasons", JSONArray())
            .put("products", JSONArray().put(product))
            .put("vehicles", JSONArray().put(JSONObject().put("id", "sample-truck").put("name", "Sample truck")))
            .put("requests", if (screen == "request-new") JSONArray() else JSONArray().put(request))
            .put("loadings", if (screen == "checker-load") JSONArray().put(JSONObject().put("id", "sample-load")
                .put("seller", "Sample Ana Cruz").put("weekStart", "2026-12-14").put("status", "approved")
                .put("lines", JSONArray().put(JSONObject(product.toString()).put("approvedBase", 100).put("loadedBase", JSONObject.NULL)))) else JSONArray())
            .put("checks", if (screen == "checker-empty") JSONArray() else JSONArray().put(JSONObject()
                .put("weekId", "sample-week").put("locked", false).put("status", "Awaiting checker")
                .put("basisHash", "sample-source").put("basis", week)))
    }
    private fun shot(name: String) {
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        rule.waitForIdle(); Thread.sleep(400)
        var bitmap: Bitmap? = null
        repeat(4) { if (bitmap == null) { bitmap = InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot(); if (bitmap == null) Thread.sleep(250) } }
        val dir = File(InstrumentationRegistry.getInstrumentation().targetContext.filesDir, "sp385-$phase").apply { mkdirs() }
        File(dir, "$name.png").outputStream().use { checkNotNull(bitmap).compress(Bitmap.CompressFormat.PNG, 100, it) }
        bitmap?.recycle()
        File(dir, "$name.txt").writeText(rule.onRoot(useUnmergedTree = true).printToString())
    }
    private fun waitTag(tag: String) = rule.waitUntil(20_000) { rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty() }
    private fun tap(tag: String) {
        waitTag(tag)
        rule.waitUntil(10_000) { rule.onAllNodes(hasTestTag(tag) and isEnabled()).fetchSemanticsNodes().isNotEmpty() }
        runCatching { rule.onNodeWithTag(tag).performScrollTo() }
        rule.onNodeWithTag(tag).assertIsDisplayed().performClick()
    }
    private fun type(tag: String, value: String) { waitTag(tag); rule.onNodeWithTag(tag).performScrollTo().performTextReplacement(value) }
    private fun signature() = rule.onNodeWithTag("audit-signature").performScrollTo().performTouchInput {
        swipe(Offset(width * .15f, height * .65f), Offset(width * .8f, height * .3f), 500)
    }

    @Test fun walkAndCapture() {
        check(com.sunpride.field.BuildConfig.APPLICATION_ID == "com.sunpride.field.dev")
        val pair = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()
        val signer = JcaDeviceSigner(pair.private, pair.public, KeyProtection.SOFTWARE)
        val data = sample()
        val backend = object : FieldBackend {
            override val isSignedIn = true
            override fun loadSigner() = signer
            override fun signIn(email: String, password: String) = Unit
            override fun signOut() = Unit
            override fun refreshEnrollment(signer: DeviceSigner) = EnrollmentState.Ready("sample-phone")
            override fun sapMasterLifetime() = "sample-sp385"
            override fun today(deviceId: String, signer: DeviceSigner, sync: Boolean) = TodayData()
            override fun domainForms(kind: String, refresh: Boolean): JSONObject? = if (screen == "request-unavailable") null else JSONObject(data.toString())
            override fun formDraft(key: String) = drafts[key]
            override fun saveFormDraft(key: String, json: String?) { if (json == null) drafts.remove(key) else drafts[key] = json }
            override fun queueDomain(kind: String, payload: JSONObject, aggregate: String, dependencies: List<String>): String {
                queued += kind to JSONObject(payload.toString())
                data.getJSONArray("localOperations").put(JSONObject().put("kind", kind).put("aggregateId", aggregate).put("state", "pending").put("payload", payload))
                return "sample-operation"
            }
        }
        val work = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
        val c = FieldController(backend, work)
        try {
            rule.setContent {
                MaterialTheme(colorScheme = SunprideTokens.lightColors, typography = SunprideTokens.typography, shapes = SunprideTokens.shapes) {
                    Scaffold(topBar = { FieldHeader("Sunpride Field") }) { padding ->
                        val m = Modifier.padding(padding).consumeWindowInsets(padding)
                        LaunchedEffect(Unit) { c.refresh() }
                        when {
                            screen == "remit" -> RemitCashScreen(c, m)
                            screen == "truck-count" -> TruckStockScreen(c, m)
                            else -> StockRequestScreen(c, m)
                        }
                    }
                }
            }
            rule.waitUntil(20_000) { c.state is EnrollmentState.Ready }
            if (screen.startsWith("request")) {
                if (screen != "request-unavailable") waitTag("stock-request-new")
                when (screen) {
                    "request-new" -> {
                        tap("stock-request-new"); waitTag("request-qty-SAMPLE-BEEF"); shot(screen)
                        if (phase == "after") {
                            rule.onNodeWithTag("stock-request-submit").assertIsDisplayed().assertHeightIsAtLeast(androidx.compose.ui.unit.Dp(52f))
                            rule.onNodeWithTag("stock-request-week").assertTextContains("Week of", substring = true)
                            // One truck is already chosen, not an invented financial default.
                            type("request-qty-SAMPLE-BEEF", "12")
                            androidx.test.espresso.Espresso.closeSoftKeyboard()
                            tap("form-save-draft")
                            rule.waitUntil(10_000) { drafts.isNotEmpty() }
                            assertEquals("sample-truck", JSONObject(drafts.values.single()).getString("vehicleId"))
                            assertEquals("12", JSONObject(drafts.values.single()).getJSONObject("quantities").getString("sample-product"))
                        }
                    }
                    "request-rejected" -> {
                        tap("stock-request-sample-request"); waitTag("stock-request-reason"); shot(screen)
                    }
                    else -> shot(screen)
                }
            } else if (screen == "checker-load") {
                tap("checker-load-sample-load"); waitTag("checker-loaded-sample-product"); shot(screen)
                rule.onNodeWithTag("checker-load-save").assertIsDisplayed().assertHeightIsAtLeast(androidx.compose.ui.unit.Dp(52f))
                type("checker-loaded-sample-product", "98"); androidx.test.espresso.Espresso.closeSoftKeyboard()
                tap("checker-load-save"); rule.waitUntil(10_000) { queued.isNotEmpty() }
                assertEquals(CheckerLoading.OP, queued.single().first)
                assertEquals(98L, queued.single().second.getJSONArray("lines").getJSONObject(0).getLong("loadedBase"))
                shot("checker-load-saved")
                tap("checker-load-sample-load")
                rule.onNodeWithTag("checker-load-save").assertDoesNotExist()
                rule.onNodeWithText("This load is saved on the phone. Send work, then refresh to continue.").assertExists()
                assertEquals(1, queued.size)
                shot("checker-load-waiting")
            } else if (screen.startsWith("checker")) {
                rule.waitUntil(10_000) { rule.onAllNodesWithText("Checker count").fetchSemanticsNodes().isNotEmpty() }
                if (screen == "checker-count") {
                    rule.onNodeWithText("Sample Ana Cruz · Awaiting checker").performClick()
                    rule.onNode(hasSetTextAction() and hasText("Unsold")).performScrollTo().performTextReplacement("25")
                    shot(screen)
                    if (phase == "after") {
                        rule.onNodeWithTag("checker-save").assertIsDisplayed().assertHeightIsAtLeast(androidx.compose.ui.unit.Dp(52f))
                        // All quantities remain deliberate physical counts, including zero.
                        for ((label, value) in listOf("Damaged" to "3", "Expired" to "2", "Customer pickups" to "4", "Empties" to "6", "Left on van" to "0"))
                            rule.onNode(hasSetTextAction() and hasText(label)).performScrollTo().performTextReplacement(value)
                        signature(); shot("checker-signature"); tap("checker-save")
                        rule.waitUntil(10_000) { queued.isNotEmpty() }
                        assertEquals(CheckerCount.OP, queued.single().first)
                        val payload = queued.single().second
                        assertEquals(25, payload.getJSONArray("lines").getJSONObject(0).getInt("unsoldBase"))
                        assertTrue(payload.getJSONObject("signature").getJSONArray("strokes").length() > 0)
                    }
                } else shot(screen)
            } else if (screen == "truck-count") {
                waitTag("truck-count-SAMPLE-BEEF"); shot(screen)
                if (phase == "after") {
                    rule.onNodeWithTag("truck-stock-save").assertIsDisplayed().assertHeightIsAtLeast(androidx.compose.ui.unit.Dp(52f))
                    type("truck-count-SAMPLE-BEEF", "30"); signature(); shot("truck-signature"); tap("truck-stock-save")
                    rule.waitUntil(10_000) { queued.isNotEmpty() }
                    assertEquals(TruckStock.OP, queued.single().first)
                    assertEquals(30, queued.single().second.getJSONArray("lines").getJSONObject(0).getInt("countedBase"))
                }
            } else {
                waitTag("remit-amount"); shot(screen)
                if (phase == "after") rule.onNodeWithTag("remit-save").assertIsDisplayed().assertHeightIsAtLeast(androidx.compose.ui.unit.Dp(52f))
            }
        } finally { work.cancel() }
    }
    companion object {
        @JvmStatic @Parameterized.Parameters(name = "{0}") fun screens() = listOf(
            "request-list", "request-new", "request-rejected", "request-unavailable", "truck-count", "checker-list", "checker-count", "checker-load", "checker-empty", "remit")
    }
}
