package com.sunpride.field.sell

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
import com.sunpride.field.auth.KeystoreSessionVault
import com.sunpride.field.device.KeystoreDeviceKey
import com.sunpride.field.device.RequestSigner
import com.sunpride.field.sell.ui.*
import com.sunpride.field.ui.FieldApp
import com.sunpride.field.ui.FieldController
import com.sunpride.field.ui.LiveFieldBackend
import com.sunpride.field.ui.truckstock.StockRequestScreen
import com.sunpride.field.ui.truckstock.StockRequests
import kotlinx.coroutines.*
import org.json.JSONObject
import org.junit.After
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import java.io.File

/** SP-0383 opt-in USB proof: real website decisions, HTTP, Keystore and SQLCipher.
 * GPS and printer are unavailable by injection. Sample money/physical stock are not real handovers. */
class OfficeWeekLiveTest {
    @get:Rule val rule=createAndroidComposeRule<ComponentActivity>()
    private val context get()=rule.activity.applicationContext
    private var alias="sp383-${java.util.UUID.randomUUID()}"
    private var host:SellHost?=null
    private var scope:CoroutineScope?=null
    private var shots=0
    private var runId=""
    private fun file(name:String)=File(context.filesDir,"sp383-${if(runId.isEmpty())"" else "$runId-"}$name")
    private fun waitFor(f:()->Boolean){
        try{rule.waitUntil(90_000,f)}catch(e:Throwable){
            host?.controller?.let { c->file("state.json").writeText(JSONObject().put("page",c.page.name).put("message",c.message).put("tripStatus",c.trip?.status).put("startPending",c.trip?.startPending).put("queued",c.sync.queued).put("review",c.sync.review).toString()) }
            runCatching{file("semantics.txt").writeText(rule.onRoot(useUnmergedTree=true).printToString())}
            throw e
        }
    }
    private fun tag(name:String)=rule.onNodeWithTag(name)
    private fun waitTag(name:String)=waitFor{rule.onAllNodesWithTag(name).fetchSemanticsNodes().isNotEmpty()}
    private fun tap(name:String){waitTag(name);runCatching{tag(name).performScrollTo()};tag(name).performClick();rule.waitForIdle()}
    private fun type(name:String,value:String){waitTag(name);tag(name).performScrollTo().performTextReplacement(value);androidx.test.espresso.Espresso.closeSoftKeyboard()}
    private fun gate(name:String,facts:JSONObject=JSONObject()){
        file("$name-ready.json").writeText(facts.toString())
        runBlocking{withTimeout(300_000){while(!file("$name-go").exists())delay(100)}}
        file("$name-go").delete();file("$name-ready.json").delete()
    }
    private fun shot(name:String){
        rule.waitForIdle();Thread.sleep(250)
        val a=InstrumentationRegistry.getInstrumentation().uiAutomation
        var bitmap:Bitmap?=null
        repeat(5){if(bitmap==null){bitmap=a.takeScreenshot();if(bitmap==null)Thread.sleep(200)}}
        val dir=File(context.getExternalFilesDir(null),"sp383/$alias").also{it.mkdirs()}
        file("screens-dir").writeText("sp383/$alias")
        File(dir,"${(++shots).toString().padStart(2,'0')}-$name.png").outputStream().use{checkNotNull(bitmap).compress(Bitmap.CompressFormat.PNG,100,it)}
        bitmap?.recycle()
    }
    private fun allowNotification(){
        if(android.os.Build.VERSION.SDK_INT<33)return
        val a=InstrumentationRegistry.getInstrumentation().uiAutomation
        a.serviceInfo=a.serviceInfo.apply{flags=flags or android.accessibilityservice.AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS}
        waitFor{
            if(androidx.core.content.ContextCompat.checkSelfPermission(context,android.Manifest.permission.POST_NOTIFICATIONS)==android.content.pm.PackageManager.PERMISSION_GRANTED)true
            else{a.rootInActiveWindow?.findAccessibilityNodeInfosByViewId("com.android.permissioncontroller:id/permission_allow_button")?.firstOrNull()?.performAction(android.view.accessibility.AccessibilityNodeInfo.ACTION_CLICK);false}
        }
    }
    @After fun close(){if(host!=null&&!file("result.json").exists())runCatching{shot("failure")};scope?.cancel();host?.close();if(file("result.json").exists())KeystoreDeviceKey.delete(alias)}
    @Test fun requestThroughOfficeClosure(){
        val input=file("proof.json");assumeTrue("Opt-in sample file absent",input.exists())
        val f=JSONObject(input.readText());input.delete();runId=f.getString("runId")
        f.optString("alias").takeIf{it.startsWith("sp383-") }?.let{alias=it}
        check(BuildConfig.DEBUG&&BuildConfig.APPLICATION_ID=="com.sunpride.field.dev")
        check(InstrumentationRegistry.getArguments().getString("sp383UsbProof")=="SP-0383")
        val environment=AppEnvironment(f.getString("origin"));check(environment.apiOrigin=="http://127.0.0.1:5020")
        val key=KeystoreDeviceKey.loadOrCreate(context,alias)
        gate("register",JSONObject().put("alias",alias).put("publicKey",key.publicKeyBase64).put("keyId",RequestSigner.bodyDigest(key.publicKeySpki)))
        val backend=LiveFieldBackend(environment,KeystoreSessionVault(context,"$alias-session","$alias-vault"),context){key}
        backend.signIn(f.getString("email"),f.getString("password"))
        val ready=backend.refreshEnrollment(backend.loadSigner()) as EnrollmentState.Ready
        backend.today(ready.deviceId,backend.loadSigner(),true)
        val owned=CoroutineScope(SupervisorJob()+Dispatchers.Main.immediate).also{scope=it}
        val controller=FieldController(backend,owned)
        runBlocking{controller.start().join()}
        val closing=f.optString("resume")=="closing"
        val resume=f.optString("resume") in setOf("selling","closing")
        var redraw by mutableStateOf(0);var selling by mutableStateOf(resume)
        rule.setContent{
            if(selling)FieldApp(environment,false,backend=backend,sellHostFactory={ctx,access->SellHost.create(ctx,access,printer=com.sunpride.field.sell.printing.NoPrinter(),callLocationSource={null}).also{host=it}})
            else MaterialTheme{Surface(Modifier.fillMaxSize()){key(redraw){StockRequestScreen(controller)}}}
        }
        var id=f.optString("weekId")
        if(!resume){
        tap("stock-request-new");rule.onNodeWithText(f.optString("vehicleName","SAMPLE van")).performScrollTo().performClick()
        type("request-qty-SAMPLE383","24");shot("request");tap("stock-request-submit");allowNotification()
        waitFor{!controller.busy};backend.today(ready.deviceId,backend.loadSigner(),true)
        fun requests()=StockRequests.objects(checkNotNull(backend.domainForms("truckweek",false)).optJSONArray("requests"))
        val request=requests().single();id=request.getString("id")
        shot("submitted");gate("reject",JSONObject().put("id",id))
        backend.today(ready.deviceId,backend.loadSigner(),true);check(requests().single().getString("status")=="rejected")
        rule.runOnIdle{redraw++};tap("stock-request-$id");waitTag("stock-request-reason");shot("sent-back")
        type("request-qty-SAMPLE383","22");tap("stock-request-submit");waitFor{!controller.busy}
        backend.today(ready.deviceId,backend.loadSigner(),true);check(requests().single().getString("status")=="submitted")
        gate("approve",JSONObject().put("id",id))
        backend.today(ready.deviceId,backend.loadSigner(),true);check(requests().single().getString("status")=="approved")
        rule.runOnIdle{redraw++};tap("stock-request-$id");shot("approved")
        gate("load",JSONObject().put("id",id))
        }
        owned.cancel()
        rule.runOnIdle{selling=true};waitTag("nav-sell");tap("nav-sell")
        waitFor{host?.controller?.let{it.initialized&&!it.busy&&it.trip!=null&&it.products.isNotEmpty()}==true}
        val c=checkNotNull(host).controller
        check(c.trip?.route==null&&c.customers.map{it.name}.containsAll(listOf("Sample Z store","Sample A store")))
        if(!closing){
        if(c.trip?.status=="loaded"&&c.trip?.startPending!=true){
        tap("start-day");waitTag("route-loaded-${f.getString("product")}");shot("stock-in")
        tap("confirm-route-stock");waitTag("start-trip");tap("confirm-truck");tap("skip-No-meter");tap("start-trip");waitFor{c.trip?.startPending==true||c.trip?.status=="active"||(!c.busy&&c.message!=null)}
        check(c.trip?.startPending==true||c.trip?.status=="active"){"Start day failed: ${c.message}"}
        }
        // The opt-in vault is isolated from the ordinary WorkManager account: drive the real Sync now UI.
        tap("sell-tab-more");tap("sync-now");waitFor{c.trip?.status=="active"&&c.sync.queued==0&&c.sync.sending==0};check(c.sync.review==0)
        tap("sell-tab-today")
        gate("stock-in",JSONObject().put("id",id))
        tap("new-sale");rule.onNodeWithText("Sample Z store").performScrollTo().performClick();waitFor{c.callFlow!=null};tap("callflow-start");waitFor{c.currentCall!=null&&!c.busy}
        fun sale(method:String){tap("start-sale");waitFor{c.retailLoaded};val p=c.products.single();tag("grid-add-${p.code}").performClick();tag("grid-${p.code}-plus").performClick();tap("checkout");if(method=="cash")tap("pay-exact")else tap("pay-credit");tap("complete-sale");waitFor{c.page==Page.SALE_DONE&&!c.busy&&!c.printing};check(c.lastReceipt?.totalMinor==200L);shot("$method-sale")}
        sale("cash");val receipt=c.lastReceipt!!
        tap("sale-done");waitFor{c.returnFacts!=null};tap("return-sale-${receipt.receiptNumber}");tap("return-add-product");tap("return-pick-0");type("return-quantity","1");tap("return-reason-wrong_item");tap("return-disposition-resellable");type("return-lot","SAMPLE-BATCH-383");tap("return-line-add");type("return-customer-name","Sample buyer");tag("return-signature").performScrollTo().performTouchInput {swipe(androidx.compose.ui.geometry.Offset(20f,40f),androidx.compose.ui.geometry.Offset(240f,110f),400)};tap("save-return");waitFor{c.page==Page.RETURN_DONE&&!c.busy};shot("return");tap("return-done");waitFor{c.page==Page.CUSTOMERS&&!c.busy}
        rule.onNodeWithText("Sample A store").performScrollTo().performClick();waitFor{c.callFlow!=null};tap("callflow-start");waitFor{c.currentCall!=null&&!c.busy};sale("credit")
        tap("sale-done");waitFor{c.page==Page.RECEIPTS&&c.savedSales.any{it.receipt.paymentKind==com.sunpride.field.sell.data.PaymentKind.CREDIT}}
        val index=c.savedSales.indexOfFirst{!it.isCollection&&it.receipt.paymentKind==com.sunpride.field.sell.data.PaymentKind.CREDIT}
        tap("receipt-$index-collect");type("collection-amount","2.00");shot("collection");tap("save-collection");waitFor{!c.busy&&c.savedSales.any{it.isCollection}};shot("collection-saved");tap("collection-next-store");waitFor{c.page==Page.CUSTOMERS&&!c.busy}
        tap("add-walk-in");type("walk-in-name",f.optString("thirdStoreName","Sample third store"));type("new-store-address","Sample Cebu street");type("new-store-contact","Sample buyer");tap("save-walk-in");waitFor{c.page==Page.CUSTOMER&&c.callFlow!=null&&!c.busy};tap("callflow-start");waitFor{c.currentCall!=null&&!c.busy}
        tap("callflow-no-sale");tap("callflow-zero-closed");type("visit-note","SAMPLE shop closed");shot("no-sale");tap("callflow-close");waitFor{c.page==Page.CUSTOMERS&&!c.busy}
        tap("sell-tab-today");tap("open-close-trip");waitFor{c.closeSummary!=null};tap("close-go-cash");waitFor{c.cashSummary!=null};type("pieces-100","4");tap("save-cash");waitFor{c.cashCounted&&!c.busy};shot("cash-count");tap("save-cash")
        tap("open-close-trip");tap("close-go-stock");waitFor{c.stockSummary!=null};val p=c.products.single();type("stock-count-${p.productId}-available","17");type("stock-count-${p.productId}-damaged","0");tap("save-stock");waitFor{c.stockCounted&&!c.busy};shot("phone-count");tap("save-stock");tap("open-close-trip");waitFor{c.closeSummary!=null};if(rule.onAllNodesWithTag("close-reviewed").fetchSemanticsNodes().isNotEmpty())tap("close-reviewed");shot("unload");tap("close-trip");waitFor{c.tripClosed&&!c.busy}
        tap("close-trip");tap("sell-tab-more");tap("sync-now");waitFor{c.trip?.status=="closed"&&c.sync.queued==0&&c.sync.sending==0};check(c.sync.review==0)
        shot("day-ended");gate("check",JSONObject().put("id",id).put("tripId",c.trip!!.tripId))
        }
        tap("sell-tab-more");tap("sync-now");waitFor{!c.busy&&c.routeDay?.optJSONObject("audit")!=null};tap("sell-tab-today")
        tag("route-audit-${f.getString("product")}").assertTextContains("Difference -1",substring=true);shot("checker-difference")
        if(rule.onAllNodesWithTag("confirm-route-audit").fetchSemanticsNodes().isNotEmpty())tap("confirm-route-audit");waitTag("route-audit-confirmed");if(rule.onAllNodesWithTag("route-cash-handin").fetchSemanticsNodes().isNotEmpty())tap("route-cash-handin");waitTag("route-cash-handed");shot("cash-handed-in")
        tap("sell-tab-more");tap("sync-now");waitFor{!c.busy&&c.sync.queued==0&&c.sync.sending==0};check(c.sync.review==0)
        gate("close",JSONObject().put("id",id).put("tripId",c.trip!!.tripId))
        file("result.json").writeText(JSONObject().put("weekId",id).put("tripId",c.trip!!.tripId).put("sales",2).put("collections",1).put("returns",1).put("visits",3).put("screenshots",shots).toString())
    }
}
