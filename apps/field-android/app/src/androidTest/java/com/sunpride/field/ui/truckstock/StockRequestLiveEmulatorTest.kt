package com.sunpride.field.ui.truckstock

import android.app.NotificationManager
import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import com.sunpride.field.AppEnvironment
import com.sunpride.field.BuildConfig
import com.sunpride.field.auth.EnrollmentState
import com.sunpride.field.auth.SessionVaults
import com.sunpride.field.device.KeystoreDeviceKey
import com.sunpride.field.storage.EncryptedFieldDatabase
import com.sunpride.field.storage.StoreScope
import com.sunpride.field.ui.FieldController
import com.sunpride.field.ui.LiveFieldBackend
import kotlinx.coroutines.*
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import java.io.File
import java.net.InetSocketAddress
import java.net.Socket

/** Opt-in, sample-only proof. The host drives the two real CDM website decisions.
 * Historical class name retained. USB runs require the SP-0373 argument and private lane file;
 * launch only through the shared phone lock, against the DEV app and local lane origin. */
class StockRequestLiveEmulatorTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val context get() = rule.activity.applicationContext
    private fun gate(name: String, facts: JSONObject = JSONObject()) {
        File(context.filesDir,"sp373-$name-ready.json").writeText(facts.toString())
        val go=File(context.filesDir,"sp373-$name-go")
        runBlocking { withTimeout(180_000) { while(!go.exists()) delay(100) } }
        go.delete()
    }
    private fun waitTag(tag:String) = rule.waitUntil(60_000) { rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty() }
    private fun shot(name:String) {
        rule.waitForIdle()
        val bitmap=checkNotNull(InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot())
        File(rule.activity.getExternalFilesDir(null),"sp373-$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG,100,it) }
        bitmap.recycle()
    }
    private fun allowNotifications() {
        if (android.os.Build.VERSION.SDK_INT < 33) return
        val automation = InstrumentationRegistry.getInstrumentation().uiAutomation
        automation.serviceInfo = automation.serviceInfo.apply {
            flags = flags or android.accessibilityservice.AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS
        }
        rule.waitUntil(30_000) {
            if (androidx.core.content.ContextCompat.checkSelfPermission(context, android.Manifest.permission.POST_NOTIFICATIONS) == android.content.pm.PackageManager.PERMISSION_GRANTED) true
            else {
                automation.rootInActiveWindow?.findAccessibilityNodeInfosByViewId("com.android.permissioncontroller:id/permission_allow_button")
                    ?.firstOrNull()?.performAction(android.view.accessibility.AccessibilityNodeInfo.ACTION_CLICK)
                false
            }
        }
    }
    private fun activeText(): String {
        fun text(node: android.view.accessibility.AccessibilityNodeInfo): String = buildString {
            append(node.text?.toString().orEmpty()); append(' '); append(node.contentDescription?.toString().orEmpty()); append('\n')
            for (i in 0 until node.childCount) node.getChild(i)?.let { append(text(it)) }
        }
        return InstrumentationRegistry.getInstrumentation().uiAutomation.rootInActiveWindow?.let(::text).orEmpty()
    }
    /** Age only the invented DEV partition/cache, never the phone clock or the live beta app. */
    private fun ageSampleStockCache(device: String, prefix: String) = runBlocking {
        val index=context.getSharedPreferences("field_v2_cache_index",android.content.Context.MODE_PRIVATE)
        val partition=StoreScope(checkNotNull(index.getString("$prefix.subject",null)),device,
            checkNotNull(index.getString("$prefix.scope",null)))
        val db=EncryptedFieldDatabase.open(context)
        try {
            val store=com.sunpride.field.storage.RoomFieldStore(db,partition,closesDatabase=false)
            val old=java.time.Instant.parse("2000-01-03T00:00:00Z").toEpochMilli()
            val meta=checkNotNull(db.rows().partition(partition.account,device,partition.fingerprint))
            db.rows().putPartition(meta.copy(leaseExpiresAt=old,cacheExpiresAt=old))
            val row=checkNotNull(store.localCache("local.field.truckweek",StockRequests.CACHE_KEY))
            val envelope=JSONObject(checkNotNull(row.json))
            val snapshot=JSONObject(envelope.getString("data")).put("expiresAt",old)
            snapshot.getJSONObject("data").put("weekStart","2000-01-03").put("serviceDate","2000-01-03")
            envelope.put("data",snapshot.toString())
            store.putLocalCache("local.field.truckweek",StockRequests.CACHE_KEY,envelope.toString(),old,StockRequests.CACHE_KEY)
            assertFalse(store.isLeaseValid(System.currentTimeMillis()))
        } finally { db.close() }
    }
    @Test fun offlineRequestRejectionRevisionApprovalAndNotificationAfterOneSync() {
        val input=File(context.filesDir,"sp373-proof.json")
        assumeTrue("Opt-in lane file absent",input.exists())
        check(BuildConfig.DEBUG && BuildConfig.APPLICATION_ID == "com.sunpride.field.dev") { "DEV debug only" }
        val f=JSONObject(input.readText()); input.delete()
        val usbProof = InstrumentationRegistry.getArguments().getString("sp373UsbProof") == "SP-0373" && f.optBoolean("usbProof")
        check(android.os.Build.HARDWARE == "ranchu" || usbProof) { "Explicit SP-0373 USB proof required" }
        val environment=AppEnvironment(f.getString("origin"))
        check(environment.apiOrigin=="http://127.0.0.1:5030")
        val backend=LiveFieldBackend(environment,SessionVaults.app(context),context) { KeystoreDeviceKey.loadOrCreate(context) }
        backend.signIn(f.getString("email"),f.getString("password"))
        val enrollment=backend.refreshEnrollment(backend.loadSigner()) as EnrollmentState.Ready
        backend.today(enrollment.deviceId,backend.loadSigner(),true)
        checkNotNull(backend.domainForms("truckweek",true)) { "Stock request form unavailable after sample setup" }
        val scope=CoroutineScope(SupervisorJob()+Dispatchers.Main.immediate)
        val controller=FieldController(backend,scope)
        runBlocking { controller.start().join() }
        assertTrue(controller.state is EnrollmentState.Ready)
        var redraw by mutableStateOf(0)
        rule.setContent { MaterialTheme { Surface(Modifier.fillMaxSize()) { key(redraw) { StockRequestScreen(controller) } } } }
        waitTag("stock-request-new")
        try {
            gate("offline")
            // Removing a reverse alone does not close pooled sockets. The host stops its API too.
            assertTrue(runCatching { Socket().use { it.connect(InetSocketAddress("127.0.0.1",5030),1000) } }.isFailure)
            ageSampleStockCache(enrollment.deviceId,checkNotNull(backend.sapMasterLifetime()).substringBefore('|'))
            // Exercise the real production read body with another backend and no fresh download.
            val reopened=LiveFieldBackend(environment,SessionVaults.app(context),context) { KeystoreDeviceKey.loadOrCreate(context) }
            val retained=checkNotNull(reopened.domainForms("truckweek",false))
            assertEquals("2000-01-03",retained.getString("weekStart"))
            assertTrue(retained.getLong("authorizationExpiresAt")<System.currentTimeMillis())
            rule.runOnIdle { redraw++ }
            waitTag("stock-request-new")
            rule.onNodeWithTag("stock-request-new").performScrollTo().performClick()
            rule.onNodeWithText("SAMPLE Van 1").performScrollTo().performClick()
            rule.onNode(hasSetTextAction() and hasText("Week starting Monday")).assertTextContains(StockRequests.weekStart())
            rule.onNodeWithTag("request-qty-SAMPLE-STOCK").performScrollTo().performTextInput("12")
            rule.onNodeWithTag("request-pullout-SAMPLE-STOCK").performScrollTo().performTextInput("3")
            rule.onNodeWithTag("request-notes").performScrollTo().performTextInput("SAMPLE remaining stock")
            androidx.test.espresso.Espresso.closeSoftKeyboard()
            shot("two-part-form")
            rule.onNodeWithTag("stock-request-submit").performScrollTo().performClick()
            allowNotifications()
            waitTag("stock-request-pending")
            rule.onNodeWithTag("stock-request-pending").assertTextEquals("1 waiting to send")
            val queued=StockRequests.objects(checkNotNull(backend.domainForms("truckweek",false)).optJSONArray("localOperations")).last { it.getString("kind")==StockRequests.OP }
            val id=queued.getString("aggregateId")
            assertEquals("pending",queued.getString("state"))
            assertEquals(3,queued.getJSONObject("payload").getJSONArray("pullout").getJSONObject(0).getInt("quantityBase"))
            assertEquals("SAMPLE remaining stock",queued.getJSONObject("payload").getString("notes"))
            shot("offline-pending")
            gate("submit",JSONObject().put("id",id))
            backend.today(enrollment.deviceId,backend.loadSigner(),true)
            fun request()=StockRequests.objects(checkNotNull(backend.domainForms("truckweek",false)).getJSONArray("requests")).single { it.getString("id")==id }
            assertEquals("submitted",request().getString("status"))
            gate("reject",JSONObject().put("id",id))
            backend.today(enrollment.deviceId,backend.loadSigner(),true)
            assertEquals("rejected",request().getString("status"))
            assertTrue(request().getBoolean("unread"))
            val manager=context.getSystemService(NotificationManager::class.java)
            fun notification()=manager.activeNotifications.single { it.tag==id && it.id==373 }
            assertTrue(notification().notification.extras.getString("android.title")!!.contains("rejected"))
            rule.runOnIdle { redraw++ }
            waitTag("stock-request-badge");shot("rejected-badge")
            rule.onNodeWithTag("stock-request-$id").performScrollTo().performClick()
            waitTag("stock-request-reason")
            rule.onNodeWithTag("request-qty-SAMPLE-STOCK").performScrollTo().performTextReplacement("10")
            rule.onNodeWithTag("request-pullout-SAMPLE-STOCK").performScrollTo().assertTextContains("3").performTextReplacement("2")
            androidx.test.espresso.Espresso.closeSoftKeyboard()
            rule.onNodeWithTag("stock-request-submit").performScrollTo().performClick()
            rule.waitUntil(60_000) { !controller.busy }
            backend.today(enrollment.deviceId,backend.loadSigner(),true)
            assertEquals("submitted",request().getString("status"))
            gate("approve",JSONObject().put("id",id))
            backend.today(enrollment.deviceId,backend.loadSigner(),true)
            val approved=request()
            assertEquals("approved",approved.getString("status"))
            assertEquals(10,approved.getJSONArray("lines").getJSONObject(0).getInt("requestedBase"))
            assertEquals(8,approved.getJSONArray("lines").getJSONObject(0).getInt("approvedBase"))
            assertEquals(2,approved.getJSONArray("pullout").getJSONObject(0).getInt("quantityBase"))
            assertEquals("SAMPLE remaining stock",approved.getString("notes"))
            assertTrue(approved.getBoolean("unread"))
            assertTrue(notification().notification.extras.getString("android.title")!!.contains("approved"))
            rule.runOnIdle { redraw++ }
            waitTag("stock-request-badge");shot("approved-badge")
            File(rule.activity.getExternalFilesDir(null),"sp373-result.json").writeText(JSONObject().put("id",id).put("approved",approved).put("notification",true).put("singleSyncAfterEachDecision",true).put("sampleCacheAgedTo","2000-01-03").put("offlineReadThroughReopenedBackend",true).toString())
            notification().notification.contentIntent.send()
            var openedText = ""
            try {
                rule.waitUntil(60_000) {
                    openedText = activeText()
                    openedText.contains(approved.getString("number")) && openedText.contains("Requested 10 · Approved 8 · Served 0 · Counted —") && openedText.contains("Remaining stock to pull out")
                }
            } finally {
                shot("notification-open-observed")
                File(rule.activity.getExternalFilesDir(null),"sp373-open-observed.json").writeText(JSONObject().put("id",id).put("text",openedText).toString())
            }
            shot("notification-opened")
            File(rule.activity.getExternalFilesDir(null),"sp373-opened-detail.json").writeText(JSONObject().put("id",id).put("text",openedText).put("notificationOpened",true).toString())
            gate("opened",JSONObject().put("id",id))
        } finally { scope.cancel() }
    }
    @Test fun existingRequestDeepLinkShowsTheRequestedDocument() {
        val input=File(context.filesDir,"sp373-open-proof.json")
        assumeTrue("Opt-in existing-request lane file absent",input.exists())
        check(BuildConfig.DEBUG && BuildConfig.APPLICATION_ID == "com.sunpride.field.dev")
        check(InstrumentationRegistry.getArguments().getString("sp373UsbProof") == "SP-0373")
        val f=JSONObject(input.readText());input.delete()
        val environment=AppEnvironment(f.getString("origin"))
        check(environment.apiOrigin=="http://127.0.0.1:5030")
        val backend=LiveFieldBackend(environment,SessionVaults.app(context),context) {KeystoreDeviceKey.loadOrCreate(context)}
        backend.signIn(f.getString("email"),f.getString("password"))
        val ready=backend.refreshEnrollment(backend.loadSigner()) as EnrollmentState.Ready
        backend.today(ready.deviceId,backend.loadSigner(),true)
        val request=StockRequests.objects(checkNotNull(backend.domainForms("truckweek",true)).getJSONArray("requests")).single{it.getString("id")==f.getString("id")}
        rule.activity.startActivity(android.content.Intent(context,com.sunpride.field.MainActivity::class.java)
            .putExtra(StockRequestNotifications.OPEN,request.getString("id")))
        var observed=""
        try {
            rule.waitUntil(30_000) {
                observed=activeText()
                observed.contains(request.getString("number")) && observed.contains("Requested 10 · Approved 8 · Served 0 · Counted —")
            }
        } finally {
            shot("focused-deep-link")
            File(rule.activity.getExternalFilesDir(null),"sp373-focused-deep-link.json").writeText(JSONObject().put("id",request.getString("id")).put("text",observed).toString())
        }
    }
}
