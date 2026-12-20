package com.sunpride.field

import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import com.sunpride.field.auth.KeystoreSessionVault
import com.sunpride.field.device.KeystoreDeviceKey
import com.sunpride.field.device.RequestSigner
import com.sunpride.field.sell.SellHost
import com.sunpride.field.sell.ui.Page
import com.sunpride.field.ui.*
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import java.io.File

/** Opt-in SAMPLE walkthrough on a USB DEV phone with real auth, HTTP, encrypted stores and readback.
 * The absent GPS fix and physical printer are explicit injected boundaries, not live integration claims. */
class PhoneUsabilityLiveTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val context get() = rule.activity.applicationContext
    private var host: SellHost? = null
    private val alias = "sp385-live-${java.util.UUID.randomUUID()}"
    private val runId get() = InstrumentationRegistry.getArguments().getString("proofRun") ?: alias
    private var index = 0
    private fun file(name: String) = File(context.filesDir, "sp385-live-$name")
    private fun waitFor(check: () -> Boolean) = rule.waitUntil(90_000, check)
    private fun tag(name: String) = rule.onNodeWithTag(name)
    private fun waitTag(name: String) = waitFor { rule.onAllNodesWithTag(name).fetchSemanticsNodes().isNotEmpty() }
    private fun tap(name: String) { waitTag(name); runCatching { tag(name).performScrollTo() }; tag(name).assertIsDisplayed().performClick(); rule.waitForIdle() }
    private fun type(name: String, value: String) { waitTag(name); tag(name).performScrollTo().performTextReplacement(value); androidx.test.espresso.Espresso.closeSoftKeyboard() }
    private fun shot(name: String) {
        rule.waitForIdle(); Thread.sleep(350)
        var bitmap: Bitmap? = null
        repeat(4) { if (bitmap == null) { bitmap = InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot(); if (bitmap == null) Thread.sleep(250) } }
        val dir = File(context.getExternalFilesDir(null), "sp385-live/$alias").apply { mkdirs() }
        file("screens-dir").writeText("sp385-live/$alias")
        File(dir, "${(++index).toString().padStart(2, '0')}-$name.png").outputStream().use { checkNotNull(bitmap).compress(Bitmap.CompressFormat.PNG, 100, it) }
        bitmap?.recycle()
    }
    private fun barrier(name: String) {
        file("$name-ready").writeText(runId)
        runBlocking { kotlinx.coroutines.withTimeout(120_000) { while (!file(name).exists() || file(name).readText() != runId) kotlinx.coroutines.delay(100) } }
        file(name).delete(); file("$name-ready").delete()
    }
    @After fun close() {
        if (host != null && !file("result.json").exists()) runCatching { shot("failure") }
        host?.close(); KeystoreDeviceKey.delete(alias)
    }

    @Test fun salesmanDayAndEveryEnabledMode() {
        val input = file("proof.json")
        assumeTrue("SP-0385 opt-in SAMPLE lane file absent", input.exists())
        check(BuildConfig.DEBUG && BuildConfig.APPLICATION_ID == "com.sunpride.field.dev")
        val f = JSONObject(input.readText()); input.delete()
        val environment = AppEnvironment(f.getString("origin")); check(environment.apiOrigin == "http://127.0.0.1:5010")
        val key = KeystoreDeviceKey.loadOrCreate(context, alias)
        file("key.json").writeText(JSONObject().put("publicKey", key.publicKeyBase64).put("keyId", RequestSigner.bodyDigest(key.publicKeySpki)).toString())
        barrier("registered")
        val vault = KeystoreSessionVault(context, "$alias-session", "$alias-session-key")
        val backend = LiveFieldBackend(environment, vault, context) { key }
        rule.setContent { FieldApp(environment, false, backend = backend, sellHostFactory = { ctx, access ->
            SellHost.create(ctx, access, printer = com.sunpride.field.sell.printing.NoPrinter(), callLocationSource = { null }).also { host = it }
        }) }
        waitTag("email"); shot("sign-in")
        tag("email").performTextReplacement(f.getString("email")); tag("email").performImeAction()
        tag("password").assertIsFocused().performTextReplacement(f.getString("password")); tag("password").performImeAction()
        waitTag("switch-mode-selling"); tap("switch-mode-selling")
        if (InstrumentationRegistry.getArguments().getString("modeHomesOnly") == "true") {
            tap("nav-today"); shot("selling-today")
            tap("nav-more"); tap("more-switch-mode"); tap("switch-mode-mapping"); tap("nav-home"); shot("mapping-home")
            tap("nav-more"); tap("more-switch-mode"); tap("switch-mode-visits"); tap("nav-today"); shot("visits-today")
            file("result.json").writeText(JSONObject().put("modeHomesOnly", true).put("screenshots", index)
                .put("modes", "selling,mapping,visits").toString())
            return
        }
        waitTag("nav-sell"); tap("nav-sell")
        waitFor { host?.controller?.let { it.initialized && !it.busy } == true }
        // Surface a real refresh refusal, rather than hiding it behind an empty-list timeout.
        if (host!!.controller.products.isEmpty()) runBlocking { host!!.repository.syncNow() }
        waitFor { host?.controller?.let { it.trip != null && it.products.isNotEmpty() } == true }
        val c = checkNotNull(host).controller
        check(c.trip?.route == null && c.customers.size == 2)
        shot("today-loaded-no-plan")
        tap("start-day"); tap("confirm-truck"); tap("skip-No-meter"); shot("start-day")
        tap("start-trip"); waitFor { c.trip?.startPending == true || c.trip?.status == "active" }
        tap("new-sale"); shot("choose-any-store")
        rule.onNodeWithText("Sample Z store").performScrollTo().performClick()
        waitFor { c.callFlow != null }; tap("callflow-start"); waitFor { c.currentCall != null && !c.busy }; shot("visit")
        fun sale(method: String) {
            tap("start-sale"); waitFor { c.retailLoaded }
            val product = c.products.single()
            tag("grid-add-${product.code}").performClick(); tag("grid-${product.code}-plus").performClick()
            shot("$method-products"); tap("checkout")
            if (method == "cash") tap("pay-exact") else { tap("pay-gcash"); type("payment-reference", "SAMPLE385-${System.currentTimeMillis()}") }
            shot("$method-payment"); tap("complete-sale"); waitFor { c.page == Page.SALE_DONE && !c.busy && !c.printing }
            check(c.lastReceipt?.totalMinor == 200L); shot("$method-receipt")
            tap("fiscal-preview"); tag("fiscal-preview-text").assertTextContains("Sample packs", substring = true)
            shot("$method-receipt-detail"); tap("close-fiscal-preview")
        }
        sale("cash")
        val receipt = checkNotNull(c.lastReceipt)
        tap("sale-done"); waitFor { c.returnFacts != null }; tap("return-sale-${receipt.receiptNumber}")
        tap("return-add-product"); tap("return-pick-0"); type("return-quantity", "1")
        tap("return-reason-wrong_item"); tap("return-disposition-resellable"); shot("return")
        tap("return-line-add"); tap("save-return"); waitFor { c.page == Page.RETURN_DONE && !c.busy }; shot("return-saved")
        tap("return-done"); waitFor { c.page == Page.CUSTOMERS && !c.busy }
        tap("add-walk-in"); type("walk-in-name", "Sample new store"); type("new-store-address", "Sample Cebu street"); type("new-store-contact", "Sample buyer"); shot("add-store")
        tap("save-walk-in"); waitFor { c.page == Page.CUSTOMER && c.callFlow != null && !c.busy }
        tap("callflow-start"); waitFor { c.currentCall?.optString("outletId") == c.selectedCustomer?.outletId && !c.busy }
        sale("gcash"); tap("new-sale"); waitFor { c.page == Page.CUSTOMERS && !c.busy }
        rule.onNodeWithText("Sample A store").performScrollTo().performClick(); waitFor { c.callFlow != null }
        tap("callflow-start"); waitFor { c.currentCall?.optString("outletId") == c.selectedCustomer?.outletId && !c.busy }
        tap("callflow-no-sale"); tap("callflow-zero-closed"); shot("no-sale")
        tap("callflow-close"); waitFor { c.page == Page.CUSTOMERS && !c.busy }
        tap("sell-tab-today"); tap("open-close-trip"); waitFor { c.closeSummary != null }; shot("end-day")
        tap("close-go-cash"); waitFor { c.cashSummary != null }; type("pieces-100", "2"); shot("cash-count")
        tap("save-cash"); waitFor { c.cashCounted && !c.busy }; shot("cash-saved")
        tap("save-cash"); tap("open-close-trip"); tap("close-go-stock"); waitFor { c.stockSummary != null }
        val product = c.products.single(); type("stock-count-${product.productId}-available", "17"); type("stock-count-${product.productId}-damaged", "0")
        shot("stock-count"); tap("save-stock"); waitFor { c.stockCounted && !c.busy }; shot("stock-saved")
        tap("save-stock"); tap("open-close-trip"); waitFor { c.closeSummary != null }
        if (rule.onAllNodesWithTag("close-reviewed").fetchSemanticsNodes().isNotEmpty()) tap("close-reviewed")
        tap("close-trip"); waitFor { c.tripClosed && !c.busy }; shot("day-ended")
        tap("close-trip"); tap("sell-tab-more"); tap("sync-now")
        waitFor { c.trip?.status == "closed" && c.sync.queued == 0 && c.sync.sending == 0 }
        check(c.sync.review == 0); shot("all-sent")
        // Returning from Selling retains the ordinary Field navigation and only office-enabled modes.
        tap("nav-more"); tap("more-switch-mode"); tap("switch-mode-mapping")
        shot("mapping-home"); tap("nav-more"); tap("census-open")
        waitTag("customer-firstName"); shot("full-add-customer")
        rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }; rule.waitForIdle()
        tap("nav-more"); tap("more-switch-mode"); tap("switch-mode-visits"); shot("visits-today")
        file("result.json").writeText(JSONObject().put("tripId", c.trip!!.tripId).put("receipts", 2)
            .put("closed", true).put("screenshots", index).put("modes", "selling,mapping,visits").toString())
    }
}
