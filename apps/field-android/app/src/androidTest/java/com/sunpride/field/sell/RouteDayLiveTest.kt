package com.sunpride.field.sell

import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import com.sunpride.field.AppEnvironment
import com.sunpride.field.BuildConfig
import com.sunpride.field.auth.KeystoreSessionVault
import com.sunpride.field.device.KeystoreDeviceKey
import com.sunpride.field.device.RequestSigner
import com.sunpride.field.sell.ui.*
import com.sunpride.field.ui.FieldApp
import com.sunpride.field.ui.LiveFieldBackend
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import java.io.File

/** Opt-in USB DEV proof. Real HTTP, auth, Keystore, SQLCipher, receipts and inventory.
 * GPS is unavailable by injection; the displayed receipt is proven, not a physical printer or a real payment. */
class RouteDayLiveTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val context get() = rule.activity.applicationContext
    private var host: SellHost? = null
    private val alias = "sp380-live-${java.util.UUID.randomUUID()}"
    private var shotIndex = 0
    private var mode = "online"
    private fun file(name: String) = File(context.filesDir,"sp380-$name")
    private fun waitFor(check: () -> Boolean) = rule.waitUntil(90_000,check)
    private fun tag(name: String) = rule.onNodeWithTag(name)
    private fun waitTag(name: String) = waitFor { rule.onAllNodesWithTag(name).fetchSemanticsNodes().isNotEmpty() }
    private fun tap(name: String) { waitTag(name); runCatching { tag(name).performScrollTo() }; tag(name).performClick(); rule.waitForIdle() }
    private fun type(name: String, value: String) { waitTag(name);tag(name).performScrollTo().performTextReplacement(value);androidx.test.espresso.Espresso.closeSoftKeyboard() }
    private fun shot(name: String) {
        rule.waitForIdle(); Thread.sleep(350)
        val automation=InstrumentationRegistry.getInstrumentation().uiAutomation
        var image: Bitmap?=null
        repeat(5) { if(image==null) { image=automation.takeScreenshot();if(image==null)Thread.sleep(250) } }
        val relative="sp380-$mode/$alias"
        file("screens-dir").writeText(relative)
        val dir=File(context.getExternalFilesDir(null),relative).also { it.mkdirs() }
        File(dir,"${(++shotIndex).toString().padStart(2,'0')}-$name.png").outputStream().use {checkNotNull(image).compress(Bitmap.CompressFormat.PNG,100,it)}
        image?.recycle()
    }
    private fun barrier(name: String) {
        file("$name-ready").writeText("ready")
        runBlocking { kotlinx.coroutines.withTimeout(120_000) { while(!file(name).exists()) kotlinx.coroutines.delay(100) } }
        file(name).delete();file("$name-ready").delete()
    }
    @After fun close() {
        if(host!=null && !file("result.json").exists()) runCatching { shot("failure") }
        host?.close();KeystoreDeviceKey.delete(alias)
    }
    @Test fun fullPlanlessDay() {
        val source=file("proof.json");assumeTrue("Opt-in sample lane proof absent",source.exists())
        val f=JSONObject(source.readText());source.delete();mode=f.optString("mode","online");file("result.json").delete();file("screens-dir").delete()
        val environment=AppEnvironment(f.getString("origin"));check(BuildConfig.DEBUG && environment.apiOrigin=="http://127.0.0.1:5010")
        val key=KeystoreDeviceKey.loadOrCreate(context,alias)
        file("key.json").writeText(JSONObject().put("publicKey",key.publicKeyBase64).put("keyId",RequestSigner.bodyDigest(key.publicKeySpki)).toString())
        barrier("registered")
        val vault=KeystoreSessionVault(context,"$alias-session","$alias-session-key")
        val backend=LiveFieldBackend(environment,vault,context){key}
        rule.setContent { FieldApp(environment,false,backend=backend,sellHostFactory={ctx,access->
            SellHost.create(ctx,access,printer=com.sunpride.field.sell.printing.NoPrinter(),callLocationSource={null}).also{host=it}
        }) }
        waitTag("email");type("email",f.getString("email"));type("password",f.getString("password"));tap("sign-in")
        waitTag("nav-sell");tap("nav-sell")
        waitFor {host?.controller?.let{it.initialized&&!it.busy&&it.trip!=null&&it.products.isNotEmpty()}==true}
        val c=checkNotNull(host).controller
        check(c.trip?.route==null && c.customers.size==2)
        shot("loaded-van-no-plan")
        if(mode=="offline") {
            barrier("offline")
            check(runCatching {java.net.Socket().use{it.connect(java.net.InetSocketAddress("127.0.0.1",5010),1000)}}.isFailure)
        }
        tap("start-day");tap("confirm-truck");tap("skip-No-meter");shot("start-day-skip")
        tap("start-trip");waitFor{c.trip?.startPending==true||c.trip?.status=="active"}
        shot("day-started")
        tap("new-sale");shot("any-store")
        rule.onNodeWithText("Sample Z store").performScrollTo().performClick()
        waitFor{c.callFlow!=null};tap("callflow-start");waitFor{c.currentCall!=null&&!c.busy};shot("first-visit")
        fun sale(method:String) {
            tap("start-sale");waitFor{c.retailLoaded}
            val product=c.products.single()
            tag("grid-add-${product.code}").performClick();tag("grid-${product.code}-plus").performClick()
            shot("$method-cart");tap("checkout")
            if(method=="cash")tap("pay-exact") else {tap("pay-gcash");type("payment-reference","SAMPLE380-${System.currentTimeMillis()}")}
            shot("$method-payment");tap("complete-sale");waitFor{c.page==Page.SALE_DONE&&!c.busy&&!c.printing}
            check(c.lastReceipt?.totalMinor==200L);shot("$method-receipt")
            tag("receipt-number").assertExists()
            tap("fiscal-preview")
            tag("fiscal-preview-text").assertTextContains("Sample packs",substring=true)
            shot("$method-receipt-detail")
            tap("close-fiscal-preview")
        }
        sale("cash")
        val receipt=c.lastReceipt!!
        tap("sale-done");waitFor{c.returnFacts!=null};tap("return-sale-${receipt.receiptNumber}")
        tap("return-add-product");tap("return-pick-0");type("return-quantity","1")
        tap("return-reason-wrong_item");tap("return-disposition-resellable");shot("return-product")
        tap("return-line-add");shot("return-check");tap("save-return");waitFor{c.page==Page.RETURN_DONE&&!c.busy};shot("return-saved")
        tap("return-done");waitFor{c.page==Page.CUSTOMERS&&!c.busy}
        tap("add-walk-in");type("walk-in-name","Sample new store");type("new-store-address","Sample Cebu street");type("new-store-contact","Sample buyer");shot("new-store")
        tap("save-walk-in");waitFor{c.page==Page.CUSTOMER&&c.callFlow!=null&&!c.busy}
        tap("callflow-start");waitFor{c.currentCall?.optString("outletId")==c.selectedCustomer?.outletId&&!c.busy};shot("new-store-visit")
        sale("gcash");tap("new-sale");waitFor{c.page==Page.CUSTOMERS&&!c.busy}
        rule.onNodeWithText("Sample A store").performScrollTo().performClick();waitFor{c.callFlow!=null}
        tap("callflow-start");waitFor{c.currentCall?.optString("outletId")==c.selectedCustomer?.outletId&&!c.busy}
        tap("callflow-no-sale");tap("callflow-zero-closed");shot("no-sale")
        tap("callflow-close");waitFor{c.page==Page.CUSTOMERS&&!c.busy}
        tap("sell-tab-today");tap("open-close-trip");waitFor{c.closeSummary!=null};shot("end-day")
        tap("close-go-cash");waitFor{c.cashSummary!=null};type("pieces-100","2");shot("cash-count")
        tap("save-cash");waitFor{c.cashCounted&&!c.busy};shot("cash-saved")
        tap("save-cash");tap("open-close-trip");tap("close-go-stock");waitFor{c.stockSummary!=null}
        val product=c.products.single();type("stock-count-${product.productId}-available","17");type("stock-count-${product.productId}-damaged","0")
        shot("stock-count");tap("save-stock");waitFor{c.stockCounted&&!c.busy};shot("stock-saved")
        tap("save-stock");tap("open-close-trip");waitFor{c.closeSummary!=null}
        if(rule.onAllNodesWithTag("close-reviewed").fetchSemanticsNodes().isNotEmpty()) tap("close-reviewed")
        shot("unload");tap("close-trip");waitFor{c.tripClosed&&!c.busy};shot("day-ended")
        if(mode=="offline") {check(c.sync.queued>0);barrier("online")}
        tap("close-trip");tap("sell-tab-more");tap("sync-now")
        waitFor{c.trip?.status=="closed"&&c.sync.queued==0&&c.sync.sending==0}
        check(c.sync.review==0)
        shot("all-sent-day-ended")
        tap("sync-now");waitFor{!c.busy}
        check(c.repository.let {runBlocking{it.savedSales()}}.size==2)
        file("result.json").writeText(JSONObject().put("mode",mode).put("tripId",c.trip!!.tripId).put("receipts",2).put("screenshots",shotIndex).put("closed",true).toString())
    }
}
