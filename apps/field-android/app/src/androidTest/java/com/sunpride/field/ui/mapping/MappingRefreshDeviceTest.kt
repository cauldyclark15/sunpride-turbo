package com.sunpride.field.ui.mapping

import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.room.Room
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.platform.app.InstrumentationRegistry
import com.sunpride.field.AppEnvironment
import com.sunpride.field.auth.EnrollmentState
import com.sunpride.field.census.CensusRules
import com.sunpride.field.device.DeviceSigner
import com.sunpride.field.device.KeyProtection
import com.sunpride.field.storage.FieldStore
import com.sunpride.field.storage.IntentRow
import com.sunpride.field.storage.OutboxRow
import com.sunpride.field.storage.RoomFieldStore
import com.sunpride.field.storage.StoreDatabase
import com.sunpride.field.storage.StoreScope
import com.sunpride.field.ui.AppMode
import com.sunpride.field.ui.AppModes
import com.sunpride.field.ui.FieldApp
import com.sunpride.field.ui.FieldBackend
import com.sunpride.field.ui.TodayData
import kotlinx.coroutines.runBlocking
import net.zetetic.database.sqlcipher.SupportOpenHelperFactory
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/** Real phone UI, controller and Room/SQLCipher reads; account/transport and timing are synthetic.
 * The isolated in-memory store does not touch any signed-in person's saved work or the beta app. */
class MappingRefreshDeviceTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private lateinit var db: StoreDatabase
    private lateinit var store: RoomFieldStore
    private val identity = StoreScope("sp404-sample-account", "sp404-sample-phone", "sp404-sample-scope")
    private val capture = "589ddba0-1399-4f25-ac7a-363597427d46"
    private val profile = "b0599748-37c9-4b4f-87f8-ebae2a8c6486"
    private val paused = CountDownLatch(1)
    private val resume = CountDownLatch(1)
    private val finished = CountDownLatch(1)

    @Before fun prepare() = runBlocking {
        System.loadLibrary("sqlcipher")
        db = Room.inMemoryDatabaseBuilder(rule.activity, StoreDatabase::class.java)
            .openHelperFactory(SupportOpenHelperFactory("sp404-synthetic-test-only".toByteArray())).build()
        store = RoomFieldStore(db, identity)
        // Seed a previously acknowledged capture, not a simulated result of a live submission.
        val payload = JSONObject().put("captureId", capture).put("name", "SP-0404 Sample Store")
            .put("customer", JSONObject().put("registeredName", "SP-0404 Sample Store").put("customerName", "Sample owner"))
        db.rows().insertIntent(IntentRow(identity.account, identity.deviceId, identity.fingerprint, capture, capture,
            CensusRules.KIND, JSONObject().put("payload", payload).toString(), 123L))
        db.rows().insertOutbox(OutboxRow(identity.account, identity.deviceId, identity.fingerprint, capture, 123L))
        store.recordAck(capture, profile, "[]", 123L)
    }

    @After fun close() {
        resume.countDown()
        if (::db.isInitialized) db.close()
    }

    private inner class Backend(private val failFollowUp: Boolean) : FieldBackend {
        private val reads = AtomicInteger()
        private val decisions = AtomicInteger()
        override val isSignedIn = true
        override fun loadSigner() = object : DeviceSigner {
            override val publicKeySpki = byteArrayOf(1, 2, 3)
            override val protection = KeyProtection.SOFTWARE
            override fun signDer(message: ByteArray): ByteArray = error("No network signing in this fixture")
        }
        override fun signIn(email: String, password: String) = Unit
        override fun signOut() = Unit
        override fun refreshEnrollment(signer: DeviceSigner) = EnrollmentState.Ready(identity.deviceId)
        override fun today(deviceId: String, signer: DeviceSigner, sync: Boolean) = TodayData(lastSynced = 123L, stale = false)
        override fun appModes() = AppModes(AppMode.MAPPING)
        override fun refreshCustomerDecisions(): Boolean {
            if (decisions.incrementAndGet() != 1) return false
            runBlocking { MappingSaves.decisions(store, { true }) { JSONObject().put("customers", JSONArray()) } }
            return true
        }
        override fun mappingSaves(): List<MappingSave> {
            val request = reads.incrementAndGet()
            try {
                return runBlocking {
                    val delayed = object : FieldStore by store {
                        override suspend fun history(): List<Pair<IntentRow, OutboxRow>> {
                            val rows = store.history()
                            if (request == 2) {
                                paused.countDown()
                                check(resume.await(10, TimeUnit.SECONDS)) { "Fixture read was not released" }
                                if (failFollowUp) throw java.io.IOException("Synthetic read failure")
                            }
                            return rows
                        }
                    }
                    MappingSaves.load(delayed, { request == reads.get() })
                }
            } finally { if (request == 2) finished.countDown() }
        }
    }

    private fun openCustomersWhileApprovalReadWaits(failFollowUp: Boolean) {
        val before = runBlocking { store.history() }
        val backend = Backend(failFollowUp)
        rule.setContent { FieldApp(AppEnvironment("http://127.0.0.1:5010"), dark = false, backend = backend) }
        assertTrue("Approval follow-up must be paused after reading real Room history", paused.await(10, TimeUnit.SECONDS))
        rule.onNodeWithTag("nav-stores").performClick()
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("customer-folder-waiting").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("customer-folder-waiting").assertTextContains("1 customer").performClick()
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("customer-waiting").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithText("SP-0404 Sample Store").assertExists()
        resume.countDown()
        assertTrue("The retired background read must finish", finished.await(10, TimeUnit.SECONDS))
        rule.waitForIdle()
        rule.onNodeWithText("SP-0404 Sample Store").assertExists()
        rule.onNodeWithTag("customer-count").assertTextContains("1 customer")
        assertEquals(before, runBlocking { store.history() })
        assertEquals(profile, runBlocking { store.ack(capture) }!!.entityId)
        val image = InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot()
        assertNotNull(image)
        File(rule.activity.filesDir, if (failFollowUp) "sp404-read-failure.png" else "sp404-overlap.png").outputStream().use {
            check(image.compress(Bitmap.CompressFormat.PNG, 100, it))
        }
        image.recycle()
    }

    @Test fun overlappingCustomerRefreshCancelsTheOldReadWithoutClosingTheScreen() {
        openCustomersWhileApprovalReadWaits(failFollowUp = false)
    }

    @Test fun failedApprovalFollowUpKeepsTheCustomerListOpenAndSavedWorkUnchanged() {
        openCustomersWhileApprovalReadWaits(failFollowUp = true)
    }
}
