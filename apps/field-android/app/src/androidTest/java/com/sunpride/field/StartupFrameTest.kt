package com.sunpride.field

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import com.sunpride.field.auth.EnrollmentState
import com.sunpride.field.device.DeviceSigner
import com.sunpride.field.device.KeystoreDeviceKey
import com.sunpride.field.ui.*
import com.sunpride.field.ui.customers.CustomerRecord
import org.junit.After
import org.junit.Rule
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** Synthetic state-order regression on USB hardware, not an additional production speed claim. */
class StartupFrameTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val loading = CountDownLatch(1)
    private val release = CountDownLatch(1)
    private val alias = "sp389-startup-frame-test"
    @After fun cleanup() { release.countDown(); KeystoreDeviceKey.delete(alias) }

    @Test fun existingEncryptedDatabaseWarmupKeepsTheSharedConnection() = kotlinx.coroutines.runBlocking {
        val context = androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().targetContext
        org.junit.Assume.assumeTrue(java.io.File(context.filesDir, "sp387-prepared.json").isFile)
        val backend = FieldPhoneSupport.backend(context)
        org.junit.Assert.assertTrue(backend.isSignedIn && backend.cachedDeviceId != null)
        val database = com.sunpride.field.storage.EncryptedFieldDatabase.shared(context)
        FieldPhoneSupport.warmLocalStore(context).join()
        org.junit.Assert.assertSame(database, com.sunpride.field.storage.EncryptedFieldDatabase.shared(context))
        org.junit.Assert.assertTrue(database.isOpen)
    }

    @Test fun homeIsComposedOnlyAfterItsSavedCustomersAreReady() {
        val backend = object : FieldBackend {
            override val isSignedIn = true
            override val cachedDeviceId = "sample-phone"
            override fun loadSigner(): DeviceSigner = KeystoreDeviceKey.loadOrCreate(rule.activity, alias)
            override fun signIn(email: String, password: String) = Unit
            override fun signOut() = Unit
            override fun refreshEnrollment(signer: DeviceSigner) = EnrollmentState.Ready("sample-phone")
            override fun today(deviceId: String, signer: DeviceSigner, sync: Boolean): TodayData {
                if (!sync) { loading.countDown(); check(release.await(10, TimeUnit.SECONDS)) }
                return TodayData(customers = listOf(CustomerRecord("sample-store", "Sample startup store")))
            }
        }
        rule.setContent { FieldApp(AppEnvironment("http://127.0.0.1:5000"), false, backend = backend) }
        check(loading.await(10, TimeUnit.SECONDS))
        rule.onNodeWithTag("session-restoring").assertIsDisplayed()
        rule.onAllNodesWithTag("nav-today").assertCountEquals(0)
        rule.onAllNodesWithTag("customers-open").assertCountEquals(0)
        release.countDown()
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("customers-open").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("customers-open").assertIsEnabled()
        rule.onNodeWithTag("nav-today").assertIsDisplayed()
        rule.onAllNodesWithTag("session-restoring").assertCountEquals(0)
    }
}
