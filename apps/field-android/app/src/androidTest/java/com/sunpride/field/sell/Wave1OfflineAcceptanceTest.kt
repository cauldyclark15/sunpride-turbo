package com.sunpride.field.sell

import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import com.sunpride.field.BuildConfig
import com.sunpride.field.auth.EnrollmentState
import com.sunpride.field.auth.SessionVaults
import com.sunpride.field.device.KeystoreDeviceKey
import com.sunpride.field.sell.data.VanRepository
import com.sunpride.field.sell.pos.*
import com.sunpride.field.sell.printing.*
import com.sunpride.field.sell.storage.RoomVanStore
import com.sunpride.field.sell.ui.*
import com.sunpride.field.storage.EncryptedFieldDatabase
import com.sunpride.field.ui.LiveFieldBackend
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.Base64
import java.util.UUID

/** SP-0377 opt-in lane proof. Run each phase in a NEW process, with host-side transport isolation between them.
 * Real password sign-in, binding, signed HTTP, SQLCipher, production selling and immutable outbox/ack writers.
 * Only GPS and physical paper are explicit sample adapters. This is NOT a six-day acceptance verdict.
 * Missing opt-in setup is a failure, never an assumption skip. Only the locked DEV target and private lane are permitted.
 */
class Wave1OfflineAcceptanceTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val context get() = InstrumentationRegistry.getInstrumentation().targetContext
    private val config get() = JSONObject(File(context.filesDir,"wave1-private.json").readText()).also {
        check(BuildConfig.DEBUG && it.getString("origin").matches(Regex("http://127\\.0\\.0\\.1:50(?:00|80)")))
    }
    private var repository: VanRepository? = null
    private fun backend() = LiveFieldBackend(com.sunpride.field.AppEnvironment(config.getString("origin")),SessionVaults.app(context),context) { KeystoreDeviceKey.loadOrCreate(context) }
    private fun open(): VanRepository = VanRepository.forWorker(context,backend().sellAccess(),false).also { repository=it;runBlocking {it.restoreSession()} }
    @After fun close() { repository?.close() }
    private val evidence get() = File(context.getExternalFilesDir(null),"wave1").also {it.mkdirs()}
    private fun save(name:String,value:JSONObject) = File(evidence,"$name.json").writeText(value.toString(2))
    private fun reachable():Boolean = runCatching {
        val c=URL(config.getString("origin")+"/healthz").openConnection() as HttpURLConnection
        c.connectTimeout=1500;c.readTimeout=1500
        try {c.responseCode==200} finally {c.disconnect()}
    }.getOrDefault(false)
    private fun fix()=JSONObject().put("latitude",config.getDouble("latitude")).put("longitude",config.getDouble("longitude"))
        .put("accuracyMeters",5).put("fixTime",System.currentTimeMillis()).put("provider","gps").put("mockSignal",false)
    private fun mount(repo:VanRepository,page:Page):VanController {
        val c=VanController(repo,AppEnvironment(config.getString("origin")),printer=FakeReceiptPrinter())
        rule.setContent { MaterialTheme { LaunchedEffect(c) {c.run(false)};SellShell(c) {
            when(c.page) {Page.RECEIPTS->ReceiptsScreen(c);Page.CLOSE_TRIP->CloseTripScreen(c);else->HomeScreen(c)}
        } } }
        rule.waitUntil(30_000) {c.trip!=null&&c.products.isNotEmpty()}
        rule.runOnUiThread {c.open(page)}
        rule.waitForIdle()
        return c
    }
    private fun shot(name:String) {
        rule.waitForIdle();Thread.sleep(300)
        val image=checkNotNull(InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot())
        File(evidence,"$name.png").outputStream().use {image.compress(Bitmap.CompressFormat.PNG,100,it)};image.recycle()
    }
    private fun rows(repo:VanRepository)=runBlocking {
        val scope=checkNotNull(repo.storeScope.first())
        EncryptedFieldDatabase.shared(context).sellRows().outboxRows(scope.fullAuthSubject,scope.deviceId)
    }
    private fun journal(repo:VanRepository)=JSONArray(rows(repo).map {JSONObject().put("id",it.clientRequestId).put("kind",it.kind)
        .put("status",it.status).put("code",it.rejectionCode?:JSONObject.NULL).put("bytes",it.operationJson)})

    @Test fun prepareOnline()=runBlocking {
        check(reachable()) {"Lane service must be online for initial sign-in and download"}
        val b=backend();b.signIn(config.getString("email"),config.getString("password"))
        val enrollment=b.refreshEnrollment(b.loadSigner())
        check(enrollment is EnrollmentState.Ready) {"Real sample device binding did not finish"}
        b.today(enrollment.deviceId,b.loadSigner(),true)
        val stockForm=checkNotNull(b.domainForms("truckweek",true))
        save("stock-form",JSONObject().put("serviceDate",stockForm.getString("serviceDate")))
        val repo=VanRepository.forWorker(context,b.sellAccess(),false);repository=repo
        repo.restoreSession();repo.syncNow()
        assertEquals(config.getString("tripId"),repo.currentTrip.first()?.tripId)
        assertEquals(4,repo.customers.first().size)
        assertEquals("loading",repo.currentTrip.first()?.status)
        assertEquals(0,rows(repo).size)
        val scope=checkNotNull(repo.storeScope.first());val db=EncryptedFieldDatabase.shared(context)
        val meta=checkNotNull(db.sellRows().meta(scope.fullAuthSubject,scope.deviceId))
        // Read-only clock regression, not the required physical clock-shift journey.
        val afterAWeek=RoomVanStore(db,scope,clock={System.currentTimeMillis()+45L*24*60*60*1000})
        assertTrue("A downloaded grant has no offline deadline",afterAWeek.canSync())
        save("online",JSONObject().put("tripId",config.getString("tripId")).put("customers",4).put("networkReachable",true)
            .put("deviceApp","field-android").put("package",context.packageName).put("sourceBuild",BuildConfig.VERSION_NAME)
            .put("unlimitedGrantClockProbe",true).put("meta",JSONObject().put("lastBootstrapTime",meta.lastBootstrapTime)))
        mount(repo,Page.HOME);shot("01-downloaded-load")
        Unit
    }

    @Test fun captureOffline() = captureDays(0, 2)
    @Test fun captureFirstDay() = captureDays(0, 0)
    @Test fun captureMiddleDay() = captureDays(1, 1)
    @Test fun captureLastDay() = captureDays(2, 2)

    private fun captureDays(first: Int, last: Int)=runBlocking {
        assertFalse("Remove adb reverse AND disable both device network interfaces first",reachable())
        val repo=open();assertTrue(repo.restoredOffline)
        assertEquals(4,repo.customers.first().size)
        if (first > 0) {
            val before=JSONObject(File(evidence,"offline.json").readText()).getJSONArray("journal")
            assertEquals("Earlier dates survive a new process before more work is captured",before.toString(),journal(repo).toString())
        }
        if (first == 0) {
        // Independent phone-origin request: no office approval is invented while disconnected.
        val b=backend();checkNotNull(b.domainForms("truckweek",false))
        val requestId=UUID.randomUUID().toString()
        val requestPayload=com.sunpride.field.ui.truckstock.StockRequests.payload(requestId,0,
            com.sunpride.field.ui.truckstock.StockRequests.weekStart(),config.getString("vehicleId"),
            mapOf(config.getString("productId") to "1"),true)
        val operationId=b.queueDomain("truckweek.request",requestPayload,requestId,emptyList())
        val queued=b.visitStates().single {it.first.requestId==operationId}
        assertEquals("pending",queued.second)
        save("stock-request",JSONObject().put("requestId",requestId).put("operationId",operationId)
            .put("bytes",queued.first.serializedOperation).put("officeDecision","Not requested while disconnected"))
        repo.recordTemperature(-200,"load_out",null)
        val load=checkNotNull(repo.load.first())
        repo.confirmLoad(load.lines.map {com.sunpride.field.sell.data.LoadActual(it.lineNumber,it.expectedBase,null)})
        assertEquals("loaded",repo.currentTrip.first()?.status)
        repo.startTrip(true,true,odometerKm=1000.0)
        repo.recordReturnable(null,"crate","count",0)
        }
        val load=checkNotNull(repo.load.first())
        val printer=FakeReceiptPrinter()
        val order=listOf("SAMPLE Store C","SAMPLE Store A","SAMPLE Store B")
        for(index in first..last) {
            val name=order[index]
            val customer=repo.customers.first().single {it.name==name}
            repo.recordStop(customer.outletId,"arrival")
            repo.recordTemperature(-200,"delivery",customer.outletId)
            repo.recordCall("call.start",customer.outletId,fix(),JSONObject().put("sequenceReason","SAMPLE buyer appointment"))
            val saleId=UUID.randomUUID().toString()
            val sale=try {
                repo.completeSale(CheckoutRequest(saleId,customer.outletId,listOf(CartLine(config.getString("productId"),2)),PaymentInput("cash",200)),200)
            } catch (e: CheckoutRefused) {
                save("checkout-refused",JSONObject().put("capturedAt",System.currentTimeMillis())
                    .put("issues",JSONArray(e.issues.map {it.problem.name})).put("journal",journal(repo)))
                throw e
            }
            assertEquals(200L,sale.totalMinor)
            repo.printReceipt(printer,saleId,false)
            repo.settlePrint(saleId,PrintOutcome.CONFIRMED)
            if(index==0) {
                val image=Bitmap.createBitmap(16,16,Bitmap.Config.ARGB_8888)
                val bytes=ByteArrayOutputStream().also {image.compress(Bitmap.CompressFormat.JPEG,80,it)}.toByteArray();image.recycle()
                val photo=JSONObject().put("sha256",MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") {"%02x".format(it)})
                    .put("base64",Base64.getEncoder().encodeToString(bytes))
                val ack=JSONObject().put("name","SAMPLE buyer").put("accepted",true).put("strokes",JSONArray("[[[10,10],[1000,3000],[9000,9000]]]"))
                repo.recordReturn(ReturnRequest(UUID.randomUUID().toString(),customer.outletId,saleId,
                    listOf(ReturnLineInput(config.getString("productId"),load.lines.first().uomCode,1,"damaged",ReturnDisposition.BAD_STOCK,"SAMPLE-BATCH")),
                    acknowledgementJson=ack.toString(),photoJson=photo.toString()))
            }
            repo.recordCall("call.close",customer.outletId,fix(),JSONObject().put("shortCallReason","SAMPLE accelerated emulator check"))
            repo.recordStop(customer.outletId,"departure")
            assertFalse(reachable())
        }
        assertEquals(last-first+1,printer.documents.size)
        File(evidence,"sample-receipts-$first-$last.txt").writeText(printer.documents.joinToString("\n\n") {it.elements.joinToString("\n") {e->e.toString()}})
        if (last < 2) {
            val ops=rows(repo)
            assertTrue(ops.isNotEmpty()&&ops.all {it.status=="pending"})
            save("offline",JSONObject().put("networkReachable",false).put("storeOrder",JSONArray(order.take(last+1)))
                .put("capturedAt",System.currentTimeMillis()).put("operationCount",ops.size).put("journal",journal(repo)))
            save("capture-day-$first",JSONObject().put("capturedAt",System.currentTimeMillis()).put("store",order[first])
                .put("operationCount",ops.size).put("journal",journal(repo)))
            mount(repo,Page.RECEIPTS);shot("day-$first-offline-receipts")
            return@runBlocking
        }
        val zero=repo.customers.first().single {it.name=="SAMPLE Store D"}
        repo.recordStop(zero.outletId,"arrival")
        repo.recordCall("call.start",zero.outletId,fix(),JSONObject())
        var refused=false
        try {repo.recordCall("call.close",zero.outletId,fix(),JSONObject().put("shortCallReason","SAMPLE closed store"))}
        catch(_:com.sunpride.callflow.CallFlowRefused) {refused=true}
        assertTrue("A zero-sale call must retain a controlled reason",refused)
        val closedReason=checkNotNull(repo.callConfig(zero.outletId)).getJSONArray("reasons").let { reasons ->
            (0 until reasons.length()).map { reasons.getJSONObject(it) }.single { it.getString("label")=="Store closed" }.getString("code")
        }
        repo.recordCall("call.close",zero.outletId,fix(),JSONObject().put("shortCallReason","SAMPLE closed store").put("zeroSaleReason",closedReason))
        repo.recordStop(zero.outletId,"departure")
        repo.recordTemperature(-200,"interval",null)
        val stock=checkNotNull(repo.stockSummary())
        val batches=repo.batchPositions().filter {it.status in setOf("available","damaged")}
        repo.countStock(StockCountRequest(UUID.randomUUID().toString(),stock.lines.map {StockCountLine(it.productId,it.status,it.expectedBase,it.expectedBase)},
            batchCounts=batches.map {BatchCountLine(it,it.quantityBase)}))
        repo.countCash(CashCountRequest(UUID.randomUUID().toString(),mapOf(100L to 6L),null,null,null,600))
        repo.recordUnload()
        val close=checkNotNull(repo.closeSummary())
        repo.closeTrip(TripCloseRequest(UUID.randomUUID().toString(),null,1020.0,"SAMPLE offline route"))
        val ops=rows(repo)
        assertTrue(ops.isNotEmpty()&&ops.all {it.status=="pending"})
        assertEquals(3,ops.count {it.kind=="sale.record"})
        assertEquals(1,ops.count {it.kind=="return.record"})
        assertFalse(reachable())
        save("offline",JSONObject().put("networkReachable",false).put("storeOrder",JSONArray(order)).put("zeroSaleStore",zero.outletId)
            .put("capturedAt",System.currentTimeMillis()).put("operationCount",ops.size).put("journal",journal(repo)).put("closeExceptions",close.checklist.exceptions.size))
        save("capture-day-$last",JSONObject().put("capturedAt",System.currentTimeMillis()).put("store",order[last])
            .put("operationCount",ops.size).put("journal",journal(repo)))
        mount(repo,Page.CLOSE_TRIP);shot("02-saved-offline-close")
        Unit
    }

    @Test fun reopenOffline()=runBlocking {
        assertFalse(reachable())
        val repo=open();val captured=JSONObject(File(evidence,"offline.json").readText());val before=captured.getJSONArray("journal")
        val advancedDays=InstrumentationRegistry.getArguments().getString("sp377ClockAdvanceDays","0").toLong()
        val elapsed=System.currentTimeMillis()-captured.getLong("capturedAt")
        if(advancedDays>0) assertTrue("The actual device clock must have crossed the requested disconnected period",elapsed>=advancedDays*86_400_000-5_000)
        assertEquals(4,repo.customers.first().size)
        assertTrue(checkNotNull(repo.storeScope.first()).let {scope ->RoomVanStore(EncryptedFieldDatabase.shared(context),scope).canSync()})
        assertEquals("Every original operation survives a process stop",before.toString(),journal(repo).toString())
        val b=backend();val form=checkNotNull(b.domainForms("truckweek",false))
        assertEquals(JSONObject(File(evidence,"stock-form.json").readText()).getString("serviceDate"),form.getString("serviceDate"))
        val request=JSONObject(File(evidence,"stock-request.json").readText())
        val retained=b.visitStates().single {it.first.requestId==request.getString("operationId")}
        assertEquals("pending",retained.second)
        assertEquals(request.getString("bytes"),retained.first.serializedOperation)
        assertEquals(3,repo.savedSales().size)
        assertNotNull(repo.closeSummary()?.saved)
        save("reopened",JSONObject().put("operationCount",before.length()).put("allBytesUnchanged",true).put("networkReachable",false)
            .put("elapsedClockMillis",elapsed).put("requestedClockAdvanceDays",advancedDays).put("cachedCustomers",4))
        mount(repo,Page.RECEIPTS);shot("03-reopened-offline-receipts")
        Unit
    }

    @Test fun syncAfterReconnect()=runBlocking {
        assertTrue(reachable())
        val repo=open()
        val b=backend();val enrollment=b.refreshEnrollment(b.loadSigner()) as EnrollmentState.Ready
        b.today(enrollment.deviceId,b.loadSigner(),true)
        val request=JSONObject(File(evidence,"stock-request.json").readText())
        val sent=b.visitStates().single {it.first.requestId==request.getString("operationId")}
        assertEquals("done",sent.second)
        assertEquals(request.getString("bytes"),sent.first.serializedOperation)
        save("stock-request-synced",JSONObject().put("operationId",sent.first.requestId).put("state",sent.second)
            .put("requestId",request.getString("requestId")))
        // Exactly the ordinary production sender; no queue changes, recapture, force-acks or direct business SQL.
        repo.syncNow()
        val after=rows(repo)
        save("synced",JSONObject().put("journal",journal(repo)).put("total",after.size)
            .put("done",after.count {it.status=="done"}).put("refused",after.count {it.status !in setOf("pending","sending","done")}))
        assertTrue("Every retained route operation must be accepted without a repair",after.isNotEmpty()&&after.all {it.status=="done"})
        val bytes=after.map {it.operationJson}
        repo.syncNow()
        assertEquals(bytes,rows(repo).map {it.operationJson})
        mount(repo,Page.CLOSE_TRIP);shot("04-reconnected-office-status")
        Unit
    }
}
