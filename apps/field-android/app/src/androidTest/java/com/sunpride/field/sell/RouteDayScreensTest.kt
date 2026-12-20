package com.sunpride.field.sell

import android.graphics.Bitmap
import androidx.compose.runtime.*
import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import androidx.work.WorkManager
import com.sunpride.field.device.DeviceSigner
import com.sunpride.field.device.KeystoreDeviceKey
import com.sunpride.field.sell.auth.SellAccess
import com.sunpride.field.sell.ui.*
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Rule
import org.junit.Test
import java.io.File

/** Rendering proof only: the explicit practice company, not a lane API day. */
class RouteDayScreensTest {
    @get:Rule val rule = createAndroidComposeRule<androidx.activity.ComponentActivity>()
    private val context get() = InstrumentationRegistry.getInstrumentation().targetContext
    private var host: SellHost? = null
    private var before by mutableStateOf(true)
    private var start by mutableStateOf(false)
    private var access = object : SellAccess {
        override val siteUrl = "https://practice.invalid"
        override val ready = true
        override val isSignedIn = true
        override fun sessionKey() = "sp380-render-proof"
        override fun accessToken(refresh: Boolean): String = error("Practice data is not a live proof")
        override fun invalidateAccessToken() {}
        override fun deviceId() = "stub-van-device"
        override fun signer(): DeviceSigner = KeystoreDeviceKey.loadOrCreate(context,"sp380-render-proof")
        override fun deviceKeyId(): String? = null
    }
    private fun shot(name: String) {
        rule.waitForIdle()
        Thread.sleep(350)
        val image = checkNotNull(InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot())
        val dir = File(context.getExternalFilesDir(null),"sp380-render").also { it.mkdirs() }
        File(dir,"$name.png").outputStream().use { image.compress(Bitmap.CompressFormat.PNG,100,it) }
        image.recycle()
    }
    @After fun close() { host?.close(); KeystoreDeviceKey.delete("sp380-render-proof") }
    @Test fun beforeAndAfterLabelsAndSkipChecks() {
        WorkManager.getInstance(context).cancelUniqueWork("field-sell-sync-stub").result.get()
        val h = SellHost.create(context,access,stub = true,printer = com.sunpride.field.sell.printing.FakeReceiptPrinter())
        host = h
        rule.setContent {
            MaterialTheme(colorScheme=SunprideTokens.lightColors,typography=SunprideTokens.typography) {
                SellRuntime(h)
                when { start && before -> LegacyStartTripScreen(h.controller)
                    start -> StartTripScreen(h.controller)
                    before -> LegacyHomeScreen(h.controller)
                    else -> HomeScreen(h.controller) }
            }
        }
        val c=h.controller
        rule.waitUntil(30_000) { c.initialized && !c.busy && c.trip != null && c.policy != null && c.products.isNotEmpty() }
        shot("01-before-home")
        rule.runOnUiThread { before=false }
        shot("02-after-home")
        // The practice load is counted through the same repository transaction.
        runBlocking { c.repository.confirmLoad(c.load!!.lines.map { com.sunpride.field.sell.data.LoadActual(it.lineNumber,it.expectedBase) }); c.repository.syncNow() }
        rule.waitUntil(20_000) { c.trip?.status == "loaded" }
        rule.runOnUiThread { start=true; before=true }
        shot("03-before-start")
        rule.runOnUiThread { before=false }
        rule.onNodeWithTag("confirm-truck").performClick()
        rule.onNodeWithTag("skip-No-meter").performScrollTo().performClick()
        rule.onNodeWithTag("start-trip").assertIsEnabled()
        shot("04-after-start-skip")
        rule.onNodeWithTag("start-trip").performClick()
        rule.waitUntil(20_000) { c.trip?.startPending == true && !c.busy }
        runBlocking { c.repository.syncNow() }
        rule.waitUntil(20_000) { c.trip?.status == "active" }
        rule.runOnUiThread { start=false }
        rule.onNodeWithTag("new-sale").assertIsDisplayed()
        shot("05-after-active")
    }
}
