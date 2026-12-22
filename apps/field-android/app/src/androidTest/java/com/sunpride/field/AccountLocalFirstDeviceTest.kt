package com.sunpride.field

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import com.sunpride.field.auth.EnrollmentState
import com.sunpride.field.auth.InMemorySessionVault
import com.sunpride.field.auth.KeystoreSessionVault
import com.sunpride.field.device.DeviceSigner
import com.sunpride.field.device.KeystoreDeviceKey
import com.sunpride.field.ui.*
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** Physical UI + real encrypted display storage; the delayed account reply and identity are scripted sample data. */
class AccountLocalFirstDeviceTest {
    @get:Rule val rule = createAndroidComposeRule<androidx.activity.ComponentActivity>()

    @Test fun savedNameAndNavigationDoNotWaitForAccountReply() {
        val context = rule.activity.applicationContext
        val release = CountDownLatch(1)
        val entered = CountDownLatch(1)
        val session = InMemorySessionVault().apply { saveSession("sps_sp405_sample_only") }
        val saved = KeystoreSessionVault(context, "sp405_sample_account", "sp405-sample-account-key")
        val answer = JSONObject().put("profile", JSONObject().put("active", true)
            .put("name", "Sample Ana Cruz").put("email", "sample@example.test").put("role", "sales"))
        val first = AccountProfileRepository(session, saved) { answer }.load()
        val repo = AccountProfileRepository(session, saved) {
            entered.countDown()
            check(release.await(30, TimeUnit.SECONDS)) { "Sample check not released" }
            answer
        }
        val backend = object : FieldBackend {
            override val isSignedIn get() = true
            override val cachedDeviceId get() = "sample-phone"
            override fun loadSigner(): DeviceSigner = KeystoreDeviceKey.loadOrCreate(context, "sp405-sample-device")
            override fun signIn(email: String, password: String) = Unit
            override fun signOut() = session.wipe()
            override fun refreshEnrollment(signer: DeviceSigner) = EnrollmentState.Ready("sample-phone")
            override fun cachedAccountProfile() = repo.cached()
            override fun accountProfile() = repo.load()
            override fun today(deviceId: String, signer: DeviceSigner, sync: Boolean) = TodayData(customers =
                listOf(com.sunpride.field.ui.customers.CustomerRecord("sample-store", "Sample saved store")))
        }
        try {
            assertNotNull(first)
            rule.setContent { FieldApp(AppEnvironment("http://127.0.0.1:5020"), dark = false, backend = backend) }
            rule.waitUntil(10_000) { rule.onAllNodesWithTag("customers-open").fetchSemanticsNodes().isNotEmpty() }
            val started = android.os.SystemClock.elapsedRealtime()
            rule.onNodeWithTag("account-open").performClick()
            rule.waitUntil(10_000) { rule.onAllNodesWithText("Sample Ana Cruz").fetchSemanticsNodes().isNotEmpty() }
            val elapsed = android.os.SystemClock.elapsedRealtime() - started
            assertTrue(entered.await(5, TimeUnit.SECONDS))
            assertEquals("The online check must still be unanswered", 1L, release.count)
            rule.onNodeWithText("Sample Ana Cruz").assertIsDisplayed()
            rule.onNodeWithText("sample@example.test").assertIsDisplayed()
            rule.onNodeWithTag("account-loading").assertIsDisplayed()
            InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot()?.let { image ->
                File(context.getExternalFilesDir(null), "sp405-account-waiting.png").outputStream().use {
                    image.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it)
                }
                image.recycle()
            }
            rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }
            rule.onNodeWithTag("customers-open").assertIsDisplayed().assertIsEnabled()
            assertEquals(1L, release.count)
            File(context.getExternalFilesDir(null), "sp405-account.json").writeText(JSONObject()
                .put("sampleOnly", true).put("device", android.os.Build.MODEL).put("accountVisibleMs", elapsed)
                .put("nameVisibleWhileCheckPending", true).put("canLeaveWhileCheckPending", true).toString(2))
        } finally {
            release.countDown()
            saved.wipe()
            KeystoreDeviceKey.delete("sp405-sample-device")
        }
    }
}
