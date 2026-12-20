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
import com.sunpride.field.sell.printing.*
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

/** Opt-in USB sample proof: real HTTP/auth/Keystore/SQLCipher/inventory.
 * No location is fabricated. H10 printing uses its real service, whose ACK cannot prove paper output. */
class RouteDayLiveTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val context get() = rule.activity.applicationContext
    private var host: SellHost? = null
    private val alias = "sp380-live-${java.util.UUID.randomUUID()}"
    private var shotIndex = 0
    private var mode = "online"
    private var taps = 0
    private fun file(name: String) = File(context.filesDir,"sp380-$name")
    private fun waitFor(check: () -> Boolean) = rule.waitUntil(90_000,check)
    private fun tag(name: String) = rule.onNodeWithTag(name)
    private fun waitTag(name: String) = waitFor { rule.onAllNodesWithTag(name).fetchSemanticsNodes().isNotEmpty() }
    private fun tap(name: String) { waitTag(name); runCatching { tag(name).performScrollTo() }; tag(name).performClick();taps++;rule.waitForIdle() }
    private fun type(name: String, value: String) { waitTag(name);tag(name).performScrollTo().performClick();taps++;tag(name).performTextReplacement(value);androidx.test.espresso.Espresso.closeSoftKeyboard() }
    private fun chooseStore(name: String) {
        waitFor { host?.controller?.let {it.page==Page.CUSTOMERS&&!it.busy}==true && rule.onAllNodesWithText(name).fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithText(name).performScrollTo().performClick();taps++
    }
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
        val variants=f.optBoolean("extraCases",false)
        listOf("registered","offline","online","checker","audit-offline","final-online").forEach { file(it).delete();file("$it-ready").delete() }
        val environment=AppEnvironment(f.getString("origin"));check(BuildConfig.DEBUG && environment.apiOrigin=="http://127.0.0.1:5000")
        val key=KeystoreDeviceKey.loadOrCreate(context,alias)
        file("key.json").writeText(JSONObject().put("publicKey",key.publicKeyBase64).put("keyId",RequestSigner.bodyDigest(key.publicKeySpki)).toString())
        barrier("registered")
        val vault=KeystoreSessionVault(context,"$alias-session","$alias-session-key")
        val backend=LiveFieldBackend(environment,vault,context){key}
        val embedded=if(PrinterRegistry.hasSenraiseService(context)) SenraiseEmbeddedPrinter(context) else null
        var connected=false
        var printAccepted=false
        val printer=object: ReceiptPrinter by NoPrinter() {
            override suspend fun connect()=if(connected) checkNotNull(embedded).connect() else PrinterStatus.Unavailable
            override suspend fun status()=if(connected) checkNotNull(embedded).status() else PrinterStatus.Unavailable
            override suspend fun diagnostics()=if(connected) checkNotNull(embedded).diagnostics() else PrinterDiagnostics(PrinterStatus.Unavailable,PaperState.NOT_REPORTED)
            override suspend fun print(doc: ReceiptDocument):PrintResult {
                check(connected);return checkNotNull(embedded).print(doc).also {printAccepted=it is PrintResult.Success}
            }
            override fun close(){embedded?.close()}
        }
        rule.setContent { FieldApp(environment,false,backend=backend,sellHostFactory={ctx,access->
            SellHost.create(ctx,access,printer=printer,callLocationSource={null}).also{host=it}
        }) }
        waitTag("email");shot("sign-in");type("email",f.getString("email"));type("password",f.getString("password"));tap("sign-in")
        waitFor {rule.onAllNodesWithTag("nav-sell").fetchSemanticsNodes().isNotEmpty() || rule.onAllNodesWithTag("sell-area").fetchSemanticsNodes().isNotEmpty()}
        if(rule.onAllNodesWithTag("sell-area").fetchSemanticsNodes().isEmpty()) tap("nav-sell")
        waitFor {host?.controller?.let{it.initialized&&!it.busy&&it.trip!=null&&it.products.isNotEmpty()}==true}
        val c=checkNotNull(host).controller
        check(c.trip?.route==null && c.customers.size==2)
        val product=c.products.single()
        shot("loaded-van-no-plan")
        if(mode=="offline") {
            barrier("offline")
            check(runCatching {java.net.Socket().use{it.connect(java.net.InetSocketAddress("127.0.0.1",5000),1000)}}.isFailure)
        }
        tap("start-day");waitTag("confirm-route-stock");shot("loaded-stock-prefilled")
        type("route-loaded-${product.productId}","19");shot("loaded-stock-actual")
        tap("confirm-route-stock");waitTag("start-trip");tap("confirm-truck");tap("skip-No-meter");shot("start-day-skip")
        tap("start-trip");waitFor{c.trip?.startPending==true||c.trip?.status=="active"};shot("day-started")
        tap("new-sale");shot("any-store");tap("nearby-stores");rule.onNodeWithText("Location unavailable. Use search.").assertExists();shot("nearby-without-location");type("customer-search","Sample Z");shot("store-search")
        rule.onNodeWithText("Sample Z store").performScrollTo().performClick();taps++
        waitFor{c.callFlow!=null};tap("callflow-start");waitFor{c.currentCall!=null&&!c.busy};shot("first-visit")
        tap("collect-${f.getString("oldInvoice")}");shot("old-balance-collection");tap("save-collection")
        waitFor{!c.busy&&c.savedSales.any{it.isCollection}};shot("old-balance-paid")
        val saleTaps=JSONObject()
        fun sale(method:String) {
            val before=taps
            tap("start-sale");waitFor{c.retailLoaded}
            tap("grid-add-${product.code}");tap("grid-${product.code}-plus")
            shot("$method-cart");tap("checkout")
            if(method=="cash")tap("pay-exact") else {tap("pay-gcash");type("payment-reference","SAMPLE380-${System.currentTimeMillis()}")}
            shot("$method-payment");tap("complete-sale");waitFor{c.page==Page.SALE_DONE&&!c.busy&&!c.printing}
            check(c.lastReceipt?.totalMinor==200L);shot("$method-receipt")
            tag("receipt-number").assertExists();waitTag("visit-summary")
            saleTaps.put(method,taps-before)
            if(!connected) {
                check(c.printMessage=="No printer");tap("fiscal-preview")
                tag("fiscal-preview-text").assertTextContains("Sample packs",substring=true);shot("$method-receipt-detail");tap("close-fiscal-preview")
            } else check(printAccepted) {"The real printer did not accept this receipt."}
        }
        sale("cash")
        val receipt=c.lastReceipt!!
        tap("sale-done");waitFor{c.returnFacts!=null};tap("return-sale-${receipt.receiptNumber}")
        tap("return-add-product");tap("return-pick-0");type("return-quantity","1")
        tap("return-reason-wrong_item");tap("return-disposition-resellable");type("return-lot","SAMPLE-BATCH-380");shot("return-product")
        tap("return-line-add");type("return-customer-name","Sample buyer")
        tag("return-signature").performScrollTo().performTouchInput {swipe(androidx.compose.ui.geometry.Offset(20f,40f),androidx.compose.ui.geometry.Offset(240f,110f),400)}
        shot("return-store-signature");tap("save-return");waitFor{c.page==Page.RETURN_DONE&&!c.busy};shot("return-saved")
        tap("return-done");waitFor{c.page==Page.CUSTOMERS&&!c.busy}
        tap("add-walk-in");type("walk-in-name","Sample new store");shot("new-store")
        tap("save-walk-in");waitFor{c.page==Page.CUSTOMER&&c.callFlow!=null&&!c.busy}
        tap("callflow-start");waitFor{c.currentCall?.optString("outletId")==c.selectedCustomer?.outletId&&!c.busy};shot("new-store-visit")
        connected=embedded!=null
        sale("gcash")
        if(variants) {
            if(connected) {
                tap("sale-did-it-print");shot("check-paper");tap("print-yes")
                waitFor{c.savedSales.first{it.receipt.saleId==c.lastReceipt!!.saleId}.confirmed}
                tap("sale-reprint");tag("reprint-reason-customer_copy").assertIsSelected();tag("confirm-reprint").assertIsEnabled();shot("reprint-reason");tap("confirm-reprint")
                waitTag("print-yes");shot("reprint-accepted");tap("print-yes")
            } else {
                tap("fiscal-reprint-preview");tag("fiscal-preview-text").assertTextContains("REPRINT",substring=true)
                shot("reprint-preview-no-printer");tap("close-fiscal-preview")
            }
            val cancelled=c.lastReceipt!!.saleId
            tap("sale-done");tap("sell-tab-receipts");waitFor{!c.busy&&c.savedSales.firstOrNull()?.receipt?.saleId==cancelled}
            tap("receipt-0-void-sale");tap("void-reason-wrong_items");tag("void-code").assertDoesNotExist();shot("cancel-sale")
            tap("confirm-void");waitFor{!c.busy&&!c.printing&&c.savedSales.any{it.receipt.saleId==cancelled&&it.void!=null}};shot("sale-cancelled")
            tap("sell-tab-sell");chooseStore("Sample new store");waitFor{c.currentCall!=null}
            sale("gcash")
            check(runBlocking{c.repository.callSummary()}=="Sale ${com.sunpride.field.sell.pos.PosMoney.format(200,"PHP")}") {"Cancelled sale remained in the visit total."}
            tap("new-sale")
            chooseStore("Sample Z store");waitFor{c.callFlow!=null}
            tap("callflow-start");waitFor{c.currentCall!=null&&!c.busy}
            fun returned(reason:String,disposition:String) {
                tap("start-return");waitFor{c.returnFacts!=null};tap("return-sale-${receipt.receiptNumber}")
                tap("return-add-product");tap("return-pick-0");type("return-quantity","1")
                tap("return-reason-$reason");tap("return-disposition-$disposition");type("return-lot","SAMPLE-BATCH-380")
                shot("$disposition-product");tap("return-line-add");type("return-customer-name","Sample buyer")
                tag("return-signature").performScrollTo().performTouchInput {swipe(androidx.compose.ui.geometry.Offset(20f,40f),androidx.compose.ui.geometry.Offset(240f,110f),400)}
                shot("$disposition-signed");tap("save-return");waitFor{c.page==Page.RETURN_DONE&&!c.busy};shot("$disposition-saved")
            }
            returned("wrong_item","bad_stock")
            tap("sell-tab-sell");chooseStore("Sample Z store");waitFor{c.currentCall!=null}
            tap("start-return");waitFor{c.returnFacts!=null};tap("return-sale-none")
            tap("return-add-product");tap("return-pick-0");type("return-quantity","1")
            tap("return-reason-expired");tap("return-disposition-disposed_at_outlet");type("return-lot","SAMPLE-BATCH-380")
            shot("disposed-at-store-product");tap("return-line-add");type("return-customer-name","Sample buyer")
            tag("return-signature").performScrollTo().performTouchInput {swipe(androidx.compose.ui.geometry.Offset(20f,40f),androidx.compose.ui.geometry.Offset(240f,110f),400)}
            shot("disposed-at-store-signed");tap("save-return");waitFor{c.page==Page.RETURN_DONE&&!c.busy};shot("disposed-at-store-saved")
            tap("return-done")
        } else tap("new-sale")
        waitFor{c.page==Page.CUSTOMERS&&!c.busy}
        rule.onNodeWithText("Sample A store").performScrollTo().performClick();taps++;waitFor{c.callFlow!=null}
        tap("callflow-start");waitFor{c.currentCall?.optString("outletId")==c.selectedCustomer?.outletId&&!c.busy}
        tap("callflow-no-sale");tap("callflow-zero-closed");tag("start-sale").assertDoesNotExist()
        tag("callflow-close").performScrollTo()
        check(tag("callflow-close").fetchSemanticsNode().boundsInRoot.bottom<=tag("sell-tab-sell").fetchSemanticsNode().boundsInRoot.top) {"Next store overlaps navigation."}
        shot("no-sale")
        tap("callflow-close");waitFor{c.page==Page.CUSTOMERS&&!c.busy}
        tap("sell-tab-today");tap("open-close-trip");waitFor{c.closeSummary!=null};shot("end-day")
        tap("close-go-cash");waitFor{c.cashSummary!=null};type("pieces-100","3");shot("cash-count")
        tap("save-cash");waitFor{c.cashCounted&&!c.busy};shot("cash-saved")
        tap("save-cash");tap("open-close-trip");tap("close-go-stock");waitFor{c.stockSummary!=null}
        type("stock-count-${product.productId}-available","16");type("stock-count-${product.productId}-damaged",if(variants)"1"else"0")
        shot("stock-count");tap("save-stock");waitFor{c.stockCounted&&!c.busy};shot("stock-saved")
        tap("save-stock");tap("open-close-trip");waitFor{c.closeSummary!=null}
        shot("unload");tap("close-trip");waitFor{c.tripClosed&&!c.busy};shot("day-ended")
        if(mode=="offline") {check(c.sync.queued>0);barrier("online")}
        tap("close-trip");tap("sell-tab-more");tap("sync-now")
        waitFor{c.trip?.status=="closed"&&c.sync.queued==0&&c.sync.sending==0};check(c.sync.review==0)
        shot("all-sent-day-ended");barrier("checker")
        tap("sync-now");waitFor{!c.busy&&c.routeDay?.optJSONObject("audit")!=null}
        tap("sell-tab-today");shot("checker-count")
        tag("route-audit-${product.productId}").assertTextContains("Difference 0",substring=true)
        if(mode=="offline") {
            barrier("audit-offline")
            check(runCatching {java.net.Socket().use{it.connect(java.net.InetSocketAddress("127.0.0.1",5000),1000)}}.isFailure)
        }
        tap("confirm-route-audit");waitTag("route-audit-confirmed");shot("checker-count-confirmed")
        tap("route-cash-handin");waitTag("route-cash-handed");shot("cash-handed-in")
        if(mode=="offline") {check(c.sync.queued>0);barrier("final-online")}
        tap("sell-tab-more");tap("sync-now");waitFor{!c.busy&&c.sync.queued==0&&c.sync.sending==0};check(c.sync.review==0)
        check(runBlocking{c.repository.savedSales()}.count{!it.isCollection}==if(variants)3 else 2)
        file("result.json").writeText(JSONObject().put("mode",mode).put("tripId",c.trip!!.tripId).put("receipts",2).put("collections",1)
            .put("extraCases",variants).put("screenshots",shotIndex).put("closed",true).put("saleTaps",saleTaps).put("printerServiceAccepted",printAccepted).toString())
    }
}
