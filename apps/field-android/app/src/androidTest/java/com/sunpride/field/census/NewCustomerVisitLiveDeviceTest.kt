package com.sunpride.field.census

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.sunpride.field.AppEnvironment
import com.sunpride.field.BuildConfig
import com.sunpride.field.auth.EnrollmentState
import com.sunpride.field.auth.KeystoreSessionVault
import com.sunpride.field.device.KeystoreDeviceKey
import com.sunpride.field.device.RequestSigner
import com.sunpride.field.storage.ConfiguredFieldCalls
import com.sunpride.field.ui.LiveFieldBackend
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.UUID

/** Opt-in SP-0408 USB DEV proof: real auth, signed HTTP, SQLCipher and canonical approval.
 * Uses invented customers/products and an explicit sample GPS input, not physical presence proof.
 * Host registers this run's Keystore public key and approves the captured customer through office HTTP. */
@RunWith(AndroidJUnit4::class)
class NewCustomerVisitLiveDeviceTest {
    @Test fun approvedPhoneCustomerStartsUnplannedVisitAndSendsOrder() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        fun file(name: String) = File(context.filesDir, "sp408-$name")
        val input = file("proof.json")
        assumeTrue("Opt-in SP-0408 SAMPLE proof file absent", input.exists())
        check(BuildConfig.DEBUG && BuildConfig.APPLICATION_ID == "com.sunpride.field.dev")
        check(InstrumentationRegistry.getArguments().getString("sp408UsbProof") == "SP-0408")
        val f = JSONObject(input.readText()); input.delete()
        check(f.getString("origin") == "http://127.0.0.1:5000")
        fun barrier(name: String, facts: JSONObject) {
            file("$name-ready.json").writeText(facts.toString())
            val until = android.os.SystemClock.elapsedRealtime() + 120_000
            while (!file("$name-go").exists()) {
                check(android.os.SystemClock.elapsedRealtime() < until) { "Host did not finish $name" }
                Thread.sleep(100)
            }
            file("$name-go").delete()
        }
        val alias = "sp408-${UUID.randomUUID()}"
        val key = KeystoreDeviceKey.loadOrCreate(context, alias)
        val vault = KeystoreSessionVault(context, "$alias-session", "$alias-session-key")
        barrier("key", JSONObject().put("publicKey", key.publicKeyBase64).put("keyId", RequestSigner.bodyDigest(key.publicKeySpki)))
        fun backend() = LiveFieldBackend(AppEnvironment(f.getString("origin")), vault, context) { key }
        val live = backend()
        live.signIn(f.getString("email"), f.getString("password"))
        val ready = live.refreshEnrollment(key) as EnrollmentState.Ready
        live.today(ready.deviceId, key, true, false)
        fun fix() = JSONObject().put("latitude", 10.33).put("longitude", 123.94).put("accuracyMeters", 5)
            .put("fixTime", System.currentTimeMillis()).put("provider", "gps").put("mockSignal", false)
        val capture = UUID.randomUUID().toString()
        val payload = CustomerCapture.payload(capture, CustomerCapture.Form(registeredName = f.getString("name"), firstName = "Sample", lastName = "Buyer"),
            null, System.currentTimeMillis(), fix(), null).put("submitForApproval", true).put("draftIncomplete", false)
        live.queueCensus(payload)
        repeat(3) { if (live.censusSaved().none { it.captureId == capture && it.state == "done" }) live.today(ready.deviceId, key, true, false) }
        assertEquals("done", live.censusSaved().single { it.captureId == capture }.state)
        barrier("captured", JSONObject().put("captureId", capture))
        val localOutletId = LocalCustomers.reference(capture)
        var data = live.today(ready.deviceId, key, true, false)
        repeat(3) { if (data.customers.none { it.outletId == localOutletId && it.customerState == "active" }) data = live.today(ready.deviceId, key, true, false) }
        // Approval can choose the accounting customer's label; follow the capture identity.
        val customer = data.customers.single { it.outletId == localOutletId }
        assertEquals(localOutletId, customer.outletId)
        assertEquals("active", customer.customerState)
        val flow = checkNotNull(live.callFlow(customer.outletId))
        live.queueVisit("visit.checkIn", null, null, null, null, customer.outletId, listOf("sell"), "Sample new customer", null, null, null, fix())
        val start = live.visitHistory().single { it.kind == "visit.checkIn" }
        assertEquals(flow.getJSONObject("definition").getString("id"), ConfiguredFieldCalls.payload(start).getString("flowDefinitionId"))
        repeat(3) { if (live.visitStates().single { it.first.requestId == start.requestId }.second != "done") live.today(ready.deviceId, key, true, false) }
        assertEquals("done", live.visitStates().single { it.first.requestId == start.requestId }.second)
        val product = live.callSheet(customer.outletId)!!.lines.single()
        val draft = live.saveOrderDraft(null, start.clientVisitId, start.requestId, listOf(product.productId to 2))
        assertEquals(customer.serverOutletId, draft.serverOutletId)
        val submitted = live.submitOrderDraft(draft.draftId, start.requestId)
        repeat(3) { if (live.visitStates().single { it.first.requestId == submitted.submittedRequestId }.second != "done") live.today(ready.deviceId, key, true, false) }
        assertEquals("done", live.visitStates().single { it.first.requestId == submitted.submittedRequestId }.second)
        val reopened = backend()
        assertNotNull(reopened.callFlow(customer.outletId))
        assertEquals(draft.serverOutletId, reopened.orderDrafts().single { it.draftId == draft.draftId }.serverOutletId)
        assertEquals(1, reopened.today(ready.deviceId, key, false).customers.count { it.outletId == customer.outletId })
        file("reopen.json").writeText(JSONObject().put("keyAlias", alias).put("deviceId", ready.deviceId)
            .put("outletId", customer.outletId).put("serverOutletId", customer.serverOutletId).put("draftId", draft.draftId)
            .put("checkInRequestId", start.requestId).put("orderRequestId", submitted.submittedRequestId).toString())
        file("result.json").writeText(JSONObject().put("captureId", capture).put("outletId", customer.serverOutletId)
            .put("checkInRequestId", start.requestId).put("orderRequestId", submitted.submittedRequestId)
            .put("flowDefinitionId", ConfiguredFieldCalls.payload(start).getString("flowDefinitionId"))
            .put("captureSent", true).put("approved", true).put("visitSent", true).put("orderSent", true)
            .put("reopened", true).put("sampleLocation", true).put("processId", android.os.Process.myPid()).toString())
    }

    @Test fun approvedCustomerAndOrderSurviveProcessReopen() {
        val args = InstrumentationRegistry.getArguments()
        assumeTrue("Opt-in SP-0408 process reopen proof absent", args.getString("sp408UsbReopen") == "SP-0408")
        check(BuildConfig.DEBUG && BuildConfig.APPLICATION_ID == "com.sunpride.field.dev")
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val facts = JSONObject(File(context.filesDir, "sp408-reopen.json").readText())
        val alias = facts.getString("keyAlias")
        val key = KeystoreDeviceKey.loadOrCreate(context, alias)
        val vault = KeystoreSessionVault(context, "$alias-session", "$alias-session-key")
        val live = LiveFieldBackend(AppEnvironment("http://127.0.0.1:5000"), vault, context) { key }
        assertTrue(live.isSignedIn)
        assertEquals(facts.getString("deviceId"), live.cachedDeviceId)
        val outletId = facts.getString("outletId")
        assertNotNull(live.callFlow(outletId))
        val draft = live.orderDrafts().single { it.draftId == facts.getString("draftId") }
        assertEquals(outletId, draft.outletId)
        assertEquals(facts.getString("serverOutletId"), draft.serverOutletId)
        assertEquals(facts.getString("orderRequestId"), draft.submittedRequestId)
        for (request in listOf("checkInRequestId", "orderRequestId")) {
            assertEquals("done", live.visitStates().single { it.first.requestId == facts.getString(request) }.second)
        }
        val data = live.today(facts.getString("deviceId"), key, false, false)
        assertEquals(1, data.customers.count { it.outletId == outletId && it.customerState == "active" })
        File(context.filesDir, "sp408-reopened-process.json").writeText(JSONObject().put("processReopened", true)
            .put("processId", android.os.Process.myPid()).toString())
    }
}
