package com.sunpride.field.ui.truckstock

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.*
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.core.view.WindowCompat
import androidx.room.Room
import androidx.test.platform.app.InstrumentationRegistry
import com.sunpride.field.auth.EnrollmentState
import com.sunpride.field.device.*
import com.sunpride.field.storage.*
import com.sunpride.field.sync.DomainOutbox
import com.sunpride.field.ui.*
import kotlinx.coroutines.*
import net.zetetic.database.sqlcipher.SupportOpenHelperFactory
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.net.Socket
import java.security.KeyPairGenerator
import java.security.spec.ECGenParameterSpec
import java.util.UUID

/** Scripted sample download/auth; actual UI, touch signatures, controller and SQLCipher outbox.
 * This is not a live account, a complete route or a successful upload claim. */
class WeeklyAuditScreenTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private fun shot(name: String) {
        if (InstrumentationRegistry.getArguments().getString("sp376Shots") != "true") return
        rule.waitForIdle()
        val bitmap = checkNotNull(InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot())
        val bytes = ByteArrayOutputStream().use { out ->
            bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, out)
            out.toByteArray()
        }
        bitmap.recycle()
        Socket("10.0.2.2", 5044).use { socket ->
            socket.getOutputStream().write("PNG $name ${bytes.size}\n".toByteArray())
            socket.getOutputStream().write(bytes)
        }
    }

    private fun drawSignature() {
        rule.onNodeWithTag("audit-signature").performScrollTo().performTouchInput {
            swipe(Offset(width * .15f, height * .65f), Offset(width * .8f, height * .3f), 500)
        }
    }

    private fun sample(checker: Boolean): JSONObject {
        val line = JSONObject().put("productId", "sample-product").put("name", "SAMPLE weekly stock")
            .put("code", "SAMPLE-STOCK").put("uom", "PC").put("requestedBase", 100)
            .put("servedBase", 100).put("soldBase", 70).put("countedBase", JSONObject.NULL)
        val data = JSONObject().put("authorizationExpiresAt", Long.MAX_VALUE).put("localOperations", JSONArray())
            .put("canCheck", checker).put("reasons", JSONArray())
            .put("week", JSONObject().put("id", "sample-week").put("weekStart", "2026-12-14")
                .put("status", "open").put("lines", JSONArray().put(line)))
        if (checker) {
            val basis = JSONObject().put("weekId", "sample-week").put("seller", "SAMPLE salesman")
                .put("weekStart", "2026-12-14").put("lines", JSONArray().put(JSONObject(line.toString())
                    .put("loadedBase", 100).put("returnedBase", 30).put("salesmanBase", 30)))
            data.put("checks", JSONArray().put(JSONObject().put("weekId", "sample-week").put("locked", false)
                .put("status", "Awaiting checker").put("basisHash", "sample-source-fingerprint").put("basis", basis)))
        }
        return data
    }

    private suspend fun withStore(checker: Boolean, body: suspend (RoomFieldStore, JSONObject) -> Unit) {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val dbName = "sp376-audit-${UUID.randomUUID()}.db"
        val key = ByteArray(32).also { java.security.SecureRandom().nextBytes(it) }
        System.loadLibrary("sqlcipher")
        fun open() = Room.databaseBuilder(context, StoreDatabase::class.java, dbName)
            .openHelperFactory(SupportOpenHelperFactory(key.copyOf())).build()
        var db = open()
        val partition = StoreScope("sample|sp376", "sample-sp376-device", "sample-sp376-scope")
        var store = RoomFieldStore(db, partition)
        store.swap(store.stage(ScopedSnapshot("{\"id\":\"sample\"}", null, emptyList(), emptyList(), emptyList(), emptyList())),
            "sample-cursor", Long.MAX_VALUE, Long.MAX_VALUE)
        val data = sample(checker)
        val pair = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()
        val signer = JcaDeviceSigner(pair.private, pair.public, KeyProtection.SOFTWARE)
        val drafts = mutableMapOf<String, String>()
        val backend = object : FieldBackend {
            override val isSignedIn = true
            override fun loadSigner() = signer
            override fun signIn(email: String, password: String) = Unit
            override fun signOut() = Unit
            override fun refreshEnrollment(signer: DeviceSigner) = EnrollmentState.Ready(partition.deviceId)
            override fun sapMasterLifetime() = "sample-sp376-lifetime"
            override fun domainForms(kind: String, refresh: Boolean) = JSONObject(data.toString())
            override fun formDraft(key: String) = drafts[key]
            override fun saveFormDraft(key: String, json: String?) { if (json == null) drafts.remove(key) else drafts[key] = json }
            override fun today(deviceId: String, signer: DeviceSigner, sync: Boolean) = TodayData(stale = true)
            override fun queueDomain(kind: String, payload: JSONObject, aggregate: String, dependencies: List<String>): String {
                val row = DomainOutbox.intent(partition, kind, payload, aggregate, dependencies)
                runBlocking { store.enqueueDomain(row, System.currentTimeMillis()) { true } }
                return row.requestId
            }
        }
        val work = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
        val controller = FieldController(backend, work)
        try {
            rule.runOnUiThread {
                WindowCompat.getInsetsController(rule.activity.window, rule.activity.window.decorView).isAppearanceLightStatusBars = true
            }
            rule.setContent { MaterialTheme(colorScheme = SunprideTokens.lightColors,
                shapes = SunprideTokens.shapes, typography = SunprideTokens.typography) {
                LaunchedEffect(Unit) { controller.refresh() }
                Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                    Box(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding()) {
                        if (checker) StockRequestScreen(controller) else TruckStockScreen(controller)
                    }
                }
            } }
            rule.waitUntil(10_000) { controller.state is EnrollmentState.Ready &&
                rule.onAllNodesWithText(if (checker) "Checker count" else "SAMPLE weekly stock").fetchSemanticsNodes().isNotEmpty() }
            body(store, data)
            val pending = store.pending().single().first
            val payload = JSONObject(pending.serializedOperation).getJSONObject("payload")
            val strokes = payload.getJSONObject("signature").getJSONArray("strokes")
            assertTrue(strokes.getJSONArray(0).length() >= 2)
            for (i in 0 until strokes.length()) for (j in 0 until strokes.getJSONArray(i).length()) {
                val point = strokes.getJSONArray(i).getJSONArray(j)
                assertTrue(point.getInt(0) in 0..10000 && point.getInt(1) in 0..10000)
            }
            db.close(); db = open(); store = RoomFieldStore(db, partition)
            assertEquals(pending.serializedOperation, store.pending().single().first.serializedOperation)
        } finally {
            work.cancel(); db.close(); context.deleteDatabase(dbName); key.fill(0)
        }
    }

    @Test fun salesmanSignsAndRetainsHisSeparateCount() = runBlocking {
        withStore(false) { store, data ->
            rule.onNodeWithTag("truck-count-SAMPLE-STOCK").performScrollTo().performTextInput("30")
            androidx.test.espresso.Espresso.closeSoftKeyboard()
            rule.onNodeWithTag("truck-stock-save").assertIsDisplayed().performClick()
            rule.onAllNodesWithText("Sign in the box").assertCountEquals(1)
            assertTrue(store.pending().isEmpty())
            drawSignature()
            rule.onAllNodesWithText("Sign in the box").assertCountEquals(0)
            rule.onNodeWithTag("truck-stock-save").assertIsDisplayed()
            rule.onNodeWithTag("audit-signature").assertIsDisplayed()
            shot("emulator-salesman-signature")
            rule.onNodeWithTag("truck-stock-save").performClick()
            rule.waitUntil(10_000) { rule.onAllNodesWithTag("truck-stock-saved").fetchSemanticsNodes().isNotEmpty() }
            val row = store.pending().single().first
            assertEquals("truckweek.capture", row.kind)
            assertEquals(30, JSONObject(row.serializedOperation).getJSONObject("payload").getJSONArray("lines").getJSONObject(0).getInt("countedBase"))
            // A refreshed next week must not silently reuse the preceding week's signature.
            rule.runOnIdle { data.getJSONObject("week").put("id", "sample-next-week").put("weekStart", "2026-12-21") }
            rule.onNodeWithText("Refresh").performScrollTo().performClick()
            rule.waitUntil(10_000) { rule.onAllNodesWithText(StockRequests.weekLabel("2026-12-21"), substring = true).fetchSemanticsNodes().isNotEmpty() }
            rule.onNodeWithTag("truck-stock-save").assertIsDisplayed().performClick()
            rule.onAllNodesWithText("Sign in the box").assertCountEquals(1)
            assertEquals(row.serializedOperation, store.pending().single().first.serializedOperation)
        }
        Unit
    }

    @Test fun checkerSplitsSignsAndRetainsAnIndependentCount() = runBlocking {
        withStore(true) { store, _ ->
            rule.onNodeWithText("SAMPLE salesman · Awaiting checker").performClick()
            for ((label, value) in listOf("Unsold" to "25", "Damaged" to "3", "Expired" to "2",
                "Customer pickups" to "4", "Empties" to "6", "Left on van" to "0")) {
                rule.onNode(hasSetTextAction() and hasText(label)).performScrollTo().performTextInput(value)
            }
            androidx.test.espresso.Espresso.closeSoftKeyboard()
            rule.onNodeWithTag("checker-save").assertIsDisplayed().performClick()
            rule.onNodeWithTag("checker-message").assertTextEquals("Sign in the box")
            assertTrue(store.pending().isEmpty())
            drawSignature()
            rule.onAllNodesWithTag("checker-message").assertCountEquals(0)
            rule.onNodeWithTag("checker-save").assertIsDisplayed()
            rule.onNodeWithTag("audit-signature").assertIsDisplayed()
            shot("emulator-checker-signature")
            rule.onNodeWithTag("checker-save").performClick()
            rule.waitUntil(10_000) { rule.onAllNodesWithTag("checker-message").fetchSemanticsNodes()
                .any { it.config.getOrElse(androidx.compose.ui.semantics.SemanticsProperties.Text) { emptyList() }.any { text -> text.text == "Count saved" } } }
            rule.onNodeWithTag("checker-message").performScrollTo().assertTextEquals("Count saved")
            shot("emulator-checker-saved")
            val row = store.pending().single().first
            assertEquals("truckweek.check", row.kind)
            val payload = JSONObject(row.serializedOperation).getJSONObject("payload")
            assertEquals("sample-source-fingerprint", payload.getString("basisHash"))
            val line = payload.getJSONArray("lines").getJSONObject(0)
            for ((field, expected) in listOf("unsoldBase" to 25, "damagedBase" to 3, "expiredBase" to 2,
                "customerReturnsBase" to 4, "empties" to 6, "remainingBase" to 0)) assertEquals(expected, line.getInt(field))
            assertFalse(line.has("countedBase"))
        }
        Unit
    }
}
