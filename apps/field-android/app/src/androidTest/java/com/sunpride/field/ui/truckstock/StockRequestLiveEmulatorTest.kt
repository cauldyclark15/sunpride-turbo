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
 * Never used by a physical-device suite: requires the emulator and a private lane file. */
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
    @Test fun offlineRequestRejectionRevisionApprovalAndNotificationAfterOneSync() {
        val input=File(context.filesDir,"sp373-proof.json")
        assumeTrue("Opt-in lane file absent",input.exists())
        check(BuildConfig.DEBUG && android.os.Build.HARDWARE=="ranchu") { "Emulator only" }
        val f=JSONObject(input.readText()); input.delete()
        val environment=AppEnvironment(f.getString("origin"))
        check(environment.apiOrigin=="http://127.0.0.1:5000")
        val backend=LiveFieldBackend(environment,SessionVaults.app(context),context) { KeystoreDeviceKey.loadOrCreate(context) }
        backend.signIn(f.getString("email"),f.getString("password"))
        val enrollment=backend.refreshEnrollment(backend.loadSigner()) as EnrollmentState.Ready
        backend.today(enrollment.deviceId,backend.loadSigner(),true)
        checkNotNull(backend.domainForms("truckweek",true))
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
            assertTrue(runCatching { Socket().use { it.connect(InetSocketAddress("127.0.0.1",5000),1000) } }.isFailure)
            rule.onNodeWithTag("stock-request-new").performScrollTo().performClick()
            rule.onNodeWithText("SAMPLE Van 1").performScrollTo().performClick()
            rule.onNodeWithTag("request-qty-SAMPLE-STOCK").performScrollTo().performTextInput("12")
            androidx.test.espresso.Espresso.closeSoftKeyboard()
            rule.onNodeWithTag("stock-request-submit").performScrollTo().performClick()
            waitTag("stock-request-pending")
            rule.onNodeWithTag("stock-request-pending").assertTextEquals("1 waiting to send")
            val queued=StockRequests.objects(checkNotNull(backend.domainForms("truckweek",false)).optJSONArray("localOperations")).last { it.getString("kind")==StockRequests.OP }
            val id=queued.getString("aggregateId")
            assertEquals("pending",queued.getString("state"))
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
            assertTrue(approved.getBoolean("unread"))
            assertTrue(notification().notification.extras.getString("android.title")!!.contains("approved"))
            rule.runOnIdle { redraw++ }
            waitTag("stock-request-badge");shot("approved-badge")
            File(rule.activity.getExternalFilesDir(null),"sp373-result.json").writeText(JSONObject().put("id",id).put("approved",approved).put("notification",true).put("singleSyncAfterEachDecision",true).toString())
            notification().notification.contentIntent.send()
            gate("opened",JSONObject().put("id",id))
        } finally { scope.cancel() }
    }
}
