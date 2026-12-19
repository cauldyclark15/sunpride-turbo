package com.sunpride.field.ui.truckstock

import android.content.Context
import android.content.ContextWrapper
import android.content.SharedPreferences
import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.*
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import com.sunpride.field.AppEnvironment
import com.sunpride.field.BuildConfig
import com.sunpride.field.auth.EnrollmentState
import com.sunpride.field.auth.KeystoreSessionVault
import com.sunpride.field.device.KeystoreDeviceKey
import com.sunpride.field.storage.EncryptedFieldDatabase
import com.sunpride.field.ui.*
import kotlinx.coroutines.*
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import java.io.File
import java.util.UUID

/** Opt-in USB proof against the actual lane API: no scripted auth, downloads or upload responses.
 * The office/selling stages run in truckweek-journey.test.js; these touch-drawn counts join that same week.
 * Storage names are isolated so another DEV user's cache, keys and work remain untouched. */
class WeeklyAuditLiveDeviceTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private fun hideKeyboard() {
        rule.waitUntil(10_000) { rule.activity.hasWindowFocus() }
        rule.runOnUiThread {
            androidx.core.view.WindowCompat.getInsetsController(rule.activity.window, rule.activity.window.decorView)
                .hide(androidx.core.view.WindowInsetsCompat.Type.ime())
        }
        rule.waitForIdle()
    }

    private fun rawShot(name: String) {
        val bitmap = checkNotNull(InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot())
        File(rule.activity.getExternalFilesDir(null), "sp376-$name.png").outputStream().use {
            bitmap.compress(Bitmap.CompressFormat.PNG, 100, it)
        }
        bitmap.recycle()
    }

    private fun shot(name: String) { hideKeyboard(); rawShot(name) }

    private fun draw() = rule.onNodeWithTag("audit-signature").performScrollTo().performTouchInput {
        swipe(Offset(width * .15f, height * .65f), Offset(width * .8f, height * .3f), 500)
    }

    @Test fun authenticatedCountReachesTheSameWeeklySettlement() = runBlocking {
        val base = InstrumentationRegistry.getInstrumentation().targetContext
        val input = File(base.filesDir, "sp376-device.json")
        assumeTrue("SP-0376 opt-in USB proof file absent", input.exists())
        val config = JSONObject(input.readText())
        input.delete()
        check(BuildConfig.DEBUG && BuildConfig.FLAVOR == "dev")
        check(config.getString("origin") == "http://127.0.0.1:5030")
        val role = config.getString("role")
        rule.runOnUiThread {
            rule.activity.window.addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
        check(role in setOf("seller", "checker"))
        // Keep background jobs in an in-memory test scheduler; foreground transport below stays real.
        // A proof must not wake the previously signed-in DEV account's production worker.
        androidx.work.testing.WorkManagerTestInitHelper.initializeTestWorkManager(base,
            androidx.work.Configuration.Builder().setMinimumLoggingLevel(android.util.Log.ERROR).build())
        val prefix = "sp376-$role-${UUID.randomUUID()}"
        val isolated = object : ContextWrapper(base) {
            override fun getApplicationContext(): Context = this
            override fun getSharedPreferences(name: String, mode: Int): SharedPreferences =
                base.getSharedPreferences("$prefix-$name", mode)
            override fun getDatabasePath(name: String): File = base.getDatabasePath("$prefix-$name")
            override fun databaseList(): Array<String> = emptyArray()
            override fun getFilesDir(): File = File(base.filesDir, prefix).apply { mkdirs() }
            override fun getNoBackupFilesDir(): File = File(base.noBackupFilesDir, prefix).apply { mkdirs() }
        }
        val shared = EncryptedFieldDatabase::class.java.getDeclaredField("shared").apply { isAccessible = true }
        val original = shared.get(EncryptedFieldDatabase)
        val db = EncryptedFieldDatabase.open(isolated)
        shared.set(EncryptedFieldDatabase, db)
        val work = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
        try {
            val signer = KeystoreDeviceKey.loadOrCreate(isolated, "$prefix-device")
            val backend = LiveFieldBackend(AppEnvironment(config.getString("origin")),
                KeystoreSessionVault(isolated, "$prefix-session", "$prefix-session-key"), isolated) { signer }
            backend.signIn(config.getString("email"), config.getString("password"))
            val ready = backend.refreshEnrollment(signer)
            assertTrue("The actual server must bind this phone", ready is EnrollmentState.Ready)
            val deviceId = (ready as EnrollmentState.Ready).deviceId
            backend.today(deviceId, signer, true)
            val downloaded = checkNotNull(backend.domainForms("truckweek", true)) { "No authorized weekly form downloaded" }
            if (role == "seller") assertEquals(config.getString("weekId"), downloaded.getJSONObject("week").getString("id"))
            else assertEquals(config.getString("weekId"), downloaded.getJSONArray("checks").getJSONObject(0).getString("weekId"))
            val controller = FieldController(backend, work)
            rule.setContent {
                MaterialTheme(colorScheme = SunprideTokens.lightColors, shapes = SunprideTokens.shapes,
                    typography = SunprideTokens.typography) {
                    LaunchedEffect(Unit) { controller.refresh() }
                    Surface(Modifier.fillMaxSize()) {
                        Box(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding()) { TruckStockScreen(controller) }
                    }
                }
            }
            rule.waitUntil(60_000) {
                rule.onAllNodesWithText(if (role == "checker") "Checker count" else "SAMPLE weekly stock").fetchSemanticsNodes().isNotEmpty()
            }
            val kind: String
            if (role == "seller") {
                kind = TruckStock.OP
                rule.onNodeWithTag("truck-count-${config.getString("productCode")}").performScrollTo().performTextInput("30")
                hideKeyboard()
                rule.onNodeWithTag("truck-stock-save").performScrollTo().performClick()
                rule.onAllNodesWithText("Sign in the box").assertCountEquals(2)
                assertTrue(backend.visitStates().none { it.first.kind == kind })
                draw()
                shot("seller-signature")
                rule.onNodeWithTag("truck-stock-save").performScrollTo().performClick()
                rule.waitUntil(60_000) { rule.onAllNodesWithTag("truck-stock-saved").fetchSemanticsNodes().isNotEmpty() }
            } else {
                kind = CheckerCount.OP
                rule.onNodeWithText("SAMPLE seller · Awaiting checker").performScrollTo().performClick()
                for ((label, value) in listOf("Unsold" to "25", "Damaged" to "3", "Expired" to "2",
                    "Customer pickups" to "4", "Empties" to "6", "Left on van" to "0")) {
                    rule.onNode(hasSetTextAction() and hasText(label)).performScrollTo().performTextInput(value)
                }
                hideKeyboard()
                rule.onNodeWithTag("checker-save").performScrollTo().performClick()
                rule.onNodeWithTag("checker-message").assertTextEquals("Sign in the box")
                assertTrue(backend.visitStates().none { it.first.kind == kind })
                draw()
                shot("checker-signature")
                rule.onNodeWithTag("checker-save").performScrollTo().performClick()
                rule.waitUntil(60_000) { backend.visitStates().any { it.first.kind == kind } }
            }
            val queued = backend.visitStates().single { it.first.kind == kind }.first
            val payload = JSONObject(queued.serializedOperation).getJSONObject("payload")
            assertEquals(config.getString("weekId"), payload.getString("weekId"))
            assertTrue(payload.getJSONObject("signature").getJSONArray("strokes").getJSONArray(0).length() > 2)
            backend.today(deviceId, signer, true)
            assertEquals("done", backend.visitStates().single { it.first.requestId == queued.requestId }.second)
            backend.today(deviceId, signer, true)
            assertEquals(queued.serializedOperation, backend.visitStates().single { it.first.requestId == queued.requestId }.first.serializedOperation)
            File(rule.activity.getExternalFilesDir(null), "sp376-$role-result.json").writeText(JSONObject()
                .put("weekId", config.getString("weekId")).put("requestId", queued.requestId).put("kind", kind)
                .put("state", "done").put("signaturePoints", payload.getJSONObject("signature").getJSONArray("strokes").getJSONArray(0).length()).toString())
            shot("$role-sent")
        } catch (e: Throwable) {
            runCatching { rawShot("$role-failed") }
            throw e
        } finally {
            work.cancel()
            shared.set(EncryptedFieldDatabase, original)
            db.close()
        }
    }
}
