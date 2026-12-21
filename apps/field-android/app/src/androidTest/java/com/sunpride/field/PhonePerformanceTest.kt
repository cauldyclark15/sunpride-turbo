package com.sunpride.field

import android.os.SystemClock
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import com.sunpride.field.device.KeystoreDeviceKey
import com.sunpride.field.device.RequestSigner
import com.sunpride.field.sell.data.VanRepository
import org.json.JSONObject
import org.junit.Rule
import org.junit.Test
import org.junit.Assume.assumeTrue
import java.io.File
import kotlinx.coroutines.runBlocking

/** Opt-in SP-0387 USB DEV proof: real MainActivity, Keystore, HTTP and encrypted work.
 * Sample people/stores only. Network and process controls belong to the phone.sh host runner. */
class PhonePerformanceTest {
    @get:Rule val rule = createAndroidComposeRule<MainActivity>()
    private val context get() = rule.activity.applicationContext
    private val args get() = InstrumentationRegistry.getArguments()
    private fun file(name: String) = File(context.filesDir, "sp387-$name")
    private fun waitTag(tag: String) = rule.waitUntil(90_000) { rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty() }
    private fun tap(tag: String) {
        // Search can leave the IME open; the real app deliberately hides navigation then.
        if (tag.startsWith("nav-") || tag.startsWith("sell-tab-")) rule.runOnUiThread {
            rule.activity.currentFocus?.clearFocus()
            (context.getSystemService(android.content.Context.INPUT_METHOD_SERVICE) as android.view.inputmethod.InputMethodManager)
                .hideSoftInputFromWindow(rule.activity.window.decorView.windowToken, 0)
        }
        waitTag(tag); rule.onNodeWithTag(tag).performClick()
    }
    @org.junit.After fun captureScreen() {
        if (!file("proof.json").exists()) return
        runCatching {
            InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot()?.let { image ->
                file("screen.png").outputStream().use { image.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }
                image.recycle()
            }
        }
    }

    @Test fun prepare() {
        assumeTrue("SP-0387 proof not requested", args.getString("sp387Proof") == "yes" && file("proof.json").exists())
        check(BuildConfig.DEBUG && BuildConfig.APPLICATION_ID == "com.sunpride.field.dev" && BuildConfig.SUNPRIDE_API_ORIGIN == "http://127.0.0.1:5000")
        val f = JSONObject(file("proof.json").readText())
        val key = KeystoreDeviceKey.loadOrCreate(context)
        file("key.json").writeText(JSONObject().put("publicKey", key.publicKeyBase64).put("keyId", RequestSigner.bodyDigest(key.publicKeySpki)).toString())
        file("register-ready").writeText("ready")
        runBlocking { kotlinx.coroutines.withTimeout(120_000) { while (!file("registered").exists()) kotlinx.coroutines.delay(100) } }
        file("registered").delete(); file("register-ready").delete()
        val backend = FieldPhoneSupport.backend(context)
        backend.signIn(f.getString("email"), f.getString("password"))
        val ready = backend.refreshEnrollment(key) as com.sunpride.field.auth.EnrollmentState.Ready
        val data = backend.today(ready.deviceId, key, true)
        check(data.customers.size == 5) { "Five sample customers were not downloaded" }
        val seller = VanRepository.forWorker(context, backend.sellAccess(), false)
        try { runBlocking { seller.restoreSession(); seller.syncNow() } } finally { seller.close() }
        file("prepared.json").writeText(JSONObject().put("customers", data.customers.size).put("signedIn", backend.isSignedIn).toString())
    }

    @Test fun tabs() {
        assumeTrue("SP-0387 proof not requested", args.getString("sp387Proof") == "yes" && file("prepared.json").exists())
        val results = JSONObject()
        fun measure(name: String, action: () -> Unit, usable: () -> Boolean) {
            val started = SystemClock.elapsedRealtime()
            action()
            rule.waitUntil(90_000, usable)
            val ms = SystemClock.elapsedRealtime() - started
            results.put(name, ms)
            file("timings-${args.getString("label", "run")}.json").writeText(results.toString())
        }
        fun present(tag: String) = rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty()
        waitTag("nav-today")
        measure("Home", { tap("nav-today") }) { present("customers-open") && rule.onNodeWithTag("customers-open").isEnabled() }
        measure("Customers", { tap("customers-open") }) { present("customer-folders") }
        measure("Customer list", { tap("customer-folder-approved") }) { present("customer-result") }
        val one = rule.onAllNodesWithTag("customer-result")[0]
        measure("Store details", { one.performClick() }) { present("customer-header-edit") || present("customer-back") }
        measure("Store visit", { rule.onNodeWithTag("customer-visit").performScrollTo().performClick() }) { present("visit-back") && present("diagnostic-checkin") }
        tap("visit-back")
        tap("nav-today")
        measure("More", { tap("nav-more") }) { present("census-open") }
        tap("nav-today")
        measure("Sell", { tap("nav-sell") }) {
            (present("new-sale") && rule.onNodeWithTag("new-sale").isEnabled()) ||
                (present("start-day") && rule.onNodeWithTag("start-day").isEnabled())
        }
        // The selling tab has its own navigation; no network is needed for its lists or details.
        measure("Sell customers", { tap("sell-tab-sell") }) { present("customer-search") }
        measure("Sell store", { rule.onNodeWithText("Sample performance store 1").performClick() }) { present("start-sale") }
        measure("Stock", { tap("sell-tab-stock") }) { present("open-products") }
        measure("Receipts", { tap("sell-tab-receipts") }) { present("receipts-search") || rule.onAllNodesWithText("No receipts yet").fetchSemanticsNodes().isNotEmpty() }
        measure("Sell more", { tap("sell-tab-more") }) { present("open-sync") }
        results.put("signedIn", FieldPhoneSupport.backend(context).isSignedIn)
        file("timings-${args.getString("label", "run")}.json").writeText(results.toString())
    }
    @Test fun photoMemory() {
        assumeTrue("SP-0387 proof not requested", args.getString("sp387Proof") == "yes" && file("photo.jpg").exists())
        waitTag("nav-today"); rule.waitForIdle()
        val bytes = file("photo.jpg").readBytes()
        val before = android.os.Debug.getPss()
        val nativeBefore = android.os.Debug.getNativeHeapAllocatedSize()
        val peak = java.util.concurrent.atomic.AtomicLong(before)
        val nativePeak = java.util.concurrent.atomic.AtomicLong(nativeBefore)
        val done = java.util.concurrent.atomic.AtomicBoolean(false)
        val sampled = java.util.concurrent.CountDownLatch(1)
        val monitor = Thread {
            while (!done.get()) {
                nativePeak.accumulateAndGet(android.os.Debug.getNativeHeapAllocatedSize(), ::maxOf)
                peak.accumulateAndGet(android.os.Debug.getPss(), ::maxOf)
                sampled.countDown()
                Thread.sleep(5)
            }
        }.apply { isDaemon = true; start() }
        if (!sampled.await(5, java.util.concurrent.TimeUnit.SECONDS)) {
            done.set(true); monitor.join(5_000); error("Memory monitor did not start")
        }
        val started = SystemClock.elapsedRealtime()
        val result = try { com.sunpride.field.ui.receiptJpeg(bytes) }
            finally { done.set(true); monitor.join(5_000) }
        check(!monitor.isAlive)
        file("photo-${args.getString("label", "run")}.json").writeText(JSONObject()
            .put("elapsedMs", SystemClock.elapsedRealtime() - started)
            .put("beforePssKb", before).put("afterPssKb", android.os.Debug.getPss())
            .put("peakPssKb", peak.get()).put("nativeBeforeBytes", nativeBefore).put("nativePeakBytes", nativePeak.get())
            .put("encodedBytes", result.size).toString())
    }

    private fun SemanticsNodeInteraction.isEnabled(): Boolean = runCatching { assertIsEnabled(); true }.getOrDefault(false)
}
