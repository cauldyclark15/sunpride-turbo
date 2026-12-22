package com.sunpride.field.sync

import android.content.Context
import androidx.test.platform.app.InstrumentationRegistry
import com.sunpride.field.AppEnvironment
import com.sunpride.field.BuildConfig
import com.sunpride.field.auth.AuthClient
import com.sunpride.field.auth.KeystoreSessionVault
import com.sunpride.field.auth.EnrollmentState
import com.sunpride.field.device.KeystoreDeviceKey
import com.sunpride.field.device.RequestSigner
import com.sunpride.field.sell.sync.SavedWorkSender
import com.sunpride.field.storage.EncryptedFieldDatabase
import com.sunpride.field.storage.StoreScope
import com.sunpride.field.ui.LiveFieldBackend
import com.sunpride.field.ui.sessionIndexKey
import kotlinx.coroutines.*
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File
import java.util.UUID

/** Opt-in USB DEV proof. The host uses real office commands on a private sample company.
 * Encrypted queue capture is programmatic, not a claim of a salesman UI journey. */
class SavedPhoneWorkLiveDeviceTest {
    @Test fun originalSavedWorkReachesTheOfficeAfterAllThreeWithdrawals() = runBlocking {
        val context=InstrumentationRegistry.getInstrumentation().targetContext
        val input=File(context.filesDir,"sp419-input.json")
        assumeTrue("Private lane proof absent",input.exists())
        check(BuildConfig.DEBUG && BuildConfig.APPLICATION_ID=="com.sunpride.field.dev")
        check(InstrumentationRegistry.getArguments().getString("sp419UsbProof")=="SP-0419")
        val f=JSONObject(input.readText())
        check(f.getString("origin")=="http://127.0.0.1:5020")
        val environment=AppEnvironment(f.getString("origin"))
        val results=JSONArray()
        suspend fun barrier(name:String,facts:JSONObject=JSONObject()) {
            File(context.filesDir,"sp419-${f.getString("runId")}-$name-ready.json").writeText(facts.toString())
            val go=File(context.filesDir,"sp419-${f.getString("runId")}-$name-go")
            withTimeout(120_000) {while(!go.exists())delay(100)}
            go.delete()
        }
        for(control in listOf("suspend","revoke","person")) {
            val alias="sp419-sample-$control-${UUID.randomUUID()}"
            val key=KeystoreDeviceKey.loadOrCreate(context,alias)
            val vault=KeystoreSessionVault(context,"$alias-session","$alias-session-key")
            try {
                barrier("$control-key",JSONObject().put("publicKey",key.publicKeyBase64).put("keyId",RequestSigner.bodyDigest(key.publicKeySpki)))
                val backend=LiveFieldBackend(environment,vault,context){key}
                backend.signIn(f.getString("email"),f.getString("password"))
                val ready=backend.refreshEnrollment(key) as EnrollmentState.Ready
                backend.today(ready.deviceId,key,true)
                checkNotNull(backend.domainForms("truckweek",true))
                val session=checkNotNull(vault.readSession())
                val prefix=sessionIndexKey(session)
                val index=context.getSharedPreferences("field_v2_cache_index",Context.MODE_PRIVATE)
                val scope=StoreScope(checkNotNull(index.getString("$prefix.subject",null)),ready.deviceId,checkNotNull(index.getString("$prefix.scope",null)))
                val store=EncryptedFieldDatabase.store(context,scope)
                val sender=SavedWorkSender(context,environment,{key},scheduleWork=false)
                AuthClient.beforeSessionEndsSink=sender::remember
                fun intent(at:Long)=DomainOutbox.intent(scope,"truckweek.request",JSONObject().put("requestId",UUID.randomUUID().toString())
                    .put("expectedRevision",0).put("vehicleId",f.getString("vehicleId")).put("weekStart",f.getString("weekStart"))
                    .put("submit",true).put("lines",JSONArray().put(JSONObject().put("productId",f.getString("productId")).put("requestedBase",1))),at=at)
                val before=intent(System.currentTimeMillis())
                store.enqueue(before,System.currentTimeMillis())
                val bytes=before.serializedOperation
                barrier("$control-disable",JSONObject().put("deviceId",ready.deviceId).put("requestId",before.requestId)
                    .put("entityId",JSONObject(bytes).getJSONObject("payload").getString("requestId")))
                // The phone has made no request since the local save. It still has its old cached grant.
                val after=intent(System.currentTimeMillis())
                store.enqueue(after,System.currentTimeMillis())
                val refused=runCatching {backend.today(ready.deviceId,key,true)}
                assertTrue("Ordinary access must end",refused.isFailure || !backend.isSignedIn)
                assertTrue("Withdrawal archived the existing queue",sender.hasPending())
                assertTrue("Real signed upload succeeds without restoring a login",sender.sendAll())
                val history=store.history().associateBy{it.first.requestId}
                assertEquals("done",history.getValue(before.requestId).second.state)
                assertEquals("review",history.getValue(after.requestId).second.state)
                assertEquals("work_after_cutoff",history.getValue(after.requestId).second.rejectionCode)
                assertEquals(bytes,checkNotNull(store.intent(before.requestId)).serializedOperation)
                assertTrue(store.isHeld())
                assertFalse(backend.isSignedIn)
                assertFalse(sender.hasPending())
                results.put(JSONObject().put("control",control).put("deviceId",ready.deviceId).put("requestId",before.requestId)
                    .put("afterRequestId",after.requestId).put("entityId",JSONObject(bytes).getJSONObject("payload").getString("requestId"))
                    .put("beforeState","done").put("afterState","review").put("held",true).put("signedOut",true).put("bytesUnchanged",true))
                File(context.filesDir,"sp419-result.json").writeText(JSONObject().put("cases",results).toString())
                store.close()
                barrier("$control-complete")
            } finally {vault.wipe();KeystoreDeviceKey.delete(alias)}
        }
        assertEquals(3,results.length())
        Unit
    }
}
