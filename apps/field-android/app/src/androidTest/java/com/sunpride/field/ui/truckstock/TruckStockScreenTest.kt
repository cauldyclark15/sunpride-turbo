package com.sunpride.field.ui.truckstock

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.*
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.core.view.WindowCompat
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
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

/** Scripted downloaded sample, real screen/controller and encrypted count outbox; no live account. */
class TruckStockScreenTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private fun shot(name: String) {
        if (InstrumentationRegistry.getArguments().getString("sp374Shots") != "true") return
        rule.waitForIdle()
        val bitmap = checkNotNull(InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot())
        val bytes = ByteArrayOutputStream().use { out ->
            bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, out)
            out.toByteArray()
        }
        bitmap.recycle()
        Socket("10.0.2.2", 5003).use { socket ->
            socket.getOutputStream().write("PNG $name ${bytes.size}\n".toByteArray())
            socket.getOutputStream().write(bytes)
        }
    }

    @Test fun leftoverCountSavesAllConditionsInTheEncryptedOutbox() = runBlocking {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val dbName = "sp374-count-${UUID.randomUUID()}.db"
        val key = ByteArray(32).also { java.security.SecureRandom().nextBytes(it) }
        System.loadLibrary("sqlcipher")
        fun open() = Room.databaseBuilder(context, StoreDatabase::class.java, dbName)
            .openHelperFactory(SupportOpenHelperFactory(key.copyOf())).build()
        var db = open()
        val partition = StoreScope("sample|sp374", "sample-sp374-device", "sample-sp374-scope")
        var store = RoomFieldStore(db, partition)
        store.swap(store.stage(ScopedSnapshot("{\"id\":\"sample\"}", null, emptyList(), emptyList(), emptyList(), emptyList())),
            "sample-cursor", Long.MAX_VALUE, Long.MAX_VALUE)
        val sample = JSONObject().put("authorizationExpiresAt", Long.MAX_VALUE).put("localOperations", JSONArray())
            .put("week", JSONObject().put("id", "sample-week").put("weekStart", "2026-12-14").put("status", "open")
                .put("lines", JSONArray().put(JSONObject().put("productId", "sample-product").put("name", "SAMPLE corned beef")
                    .put("code", "SAMPLE-BEEF").put("uom", "PC").put("requestedBase", 100).put("servedBase", 80)
                    .put("carriedBase", 30).put("soldBase", 80).put("countedBase", JSONObject.NULL)
                    .put("reasonId", JSONObject.NULL).put("note", JSONObject.NULL))))
            .put("reasons", JSONArray())
        val pair = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()
        val signer = JcaDeviceSigner(pair.private, pair.public, KeyProtection.SOFTWARE)
        val backend = object : FieldBackend {
            override val isSignedIn = true
            override fun loadSigner() = signer
            override fun signIn(email: String, password: String) = Unit
            override fun signOut() = Unit
            override fun refreshEnrollment(signer: DeviceSigner) = EnrollmentState.Ready(partition.deviceId)
            override fun sapMasterLifetime() = "sample-sp374-lifetime"
            override fun domainForms(kind: String, refresh: Boolean) = JSONObject(sample.toString())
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
                    Box(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding()) { TruckStockScreen(controller) }
                }
            } }
            rule.waitUntil(10_000) { controller.state is EnrollmentState.Ready &&
                rule.onAllNodesWithTag("truck-count-SAMPLE-BEEF").fetchSemanticsNodes().isNotEmpty() }
            rule.onNodeWithTag("truck-count-SAMPLE-BEEF").performScrollTo().performTextInput("30")
            for ((kind, value) in listOf("damaged" to "5", "expired" to "3", "customerReturns" to "2")) {
                rule.onNodeWithTag("truck-$kind-SAMPLE-BEEF").performScrollTo().performTextInput(value)
            }
            androidx.test.espresso.Espresso.closeSoftKeyboard()
            rule.onNodeWithText("Unsold · 20").performScrollTo().assertIsDisplayed()
            rule.onNodeWithText("Carried 30", substring = true).assertIsDisplayed()
            rule.onNodeWithText("Balanced").assertIsDisplayed()
            shot("emulator-leftover-count")
            rule.onNodeWithTag("truck-stock-save").performScrollTo().assertIsEnabled().performClick()
            rule.waitUntil(10_000) { rule.onAllNodesWithTag("truck-stock-saved").fetchSemanticsNodes().isNotEmpty() }
            rule.onNodeWithTag("truck-stock-saved").performScrollTo().assertIsDisplayed()
            rule.onNodeWithTag("truck-stock-save").performScrollTo().assertIsDisplayed()
            rule.onNodeWithTag("truck-stock-saved").assertIsDisplayed()
            shot("emulator-count-saved")
            val pending = store.pending().single().first
            assertEquals("truckweek.capture", pending.kind)
            val payload = JSONObject(pending.serializedOperation).getJSONObject("payload")
            val line = payload.getJSONArray("lines").getJSONObject(0)
            assertEquals(30L, line.getLong("countedBase"))
            val remaining = line.getJSONObject("remainingStock")
            assertEquals(20L, remaining.getLong("unsold"))
            assertEquals(5L, remaining.getLong("damaged"))
            assertEquals(3L, remaining.getLong("expired"))
            assertEquals(2L, remaining.getLong("customerReturns"))
            db.close(); db = open(); store = RoomFieldStore(db, partition)
            assertEquals(pending.serializedOperation, store.pending().single().first.serializedOperation)
        } finally {
            work.cancel(); db.close(); context.deleteDatabase(dbName); key.fill(0)
        }
        Unit
    }
}
