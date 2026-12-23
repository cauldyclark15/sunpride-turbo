package com.sunpride.field.sync

import android.content.Context
import android.content.ContextWrapper
import android.content.SharedPreferences
import android.database.DatabaseErrorHandler
import android.database.sqlite.SQLiteDatabase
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
        val base=InstrumentationRegistry.getInstrumentation().targetContext
        val input=File(base.filesDir,"sp419-input.json")
        assumeTrue("Private lane proof absent",input.exists() && InstrumentationRegistry.getArguments().getString("sp419UsbProof")=="SP-0419")
        check(BuildConfig.DEBUG && BuildConfig.APPLICATION_ID=="com.sunpride.field.dev")
        val f=JSONObject(input.readText())
        check(f.getString("origin")=="http://127.0.0.1:5040")
        val prefix="sp419-${f.getString("runId")}"
        val context=object : ContextWrapper(base) {
            override fun getApplicationContext():Context=this
            override fun getSharedPreferences(name:String,mode:Int):SharedPreferences=base.getSharedPreferences("$prefix-$name",mode)
            override fun getDatabasePath(name:String):File=if(File(name).isAbsolute)File(name) else base.getDatabasePath("$prefix-$name")
            override fun databaseList()=base.databaseList().filter{it.startsWith("$prefix-")}.map{it.removePrefix("$prefix-")}.toTypedArray()
            override fun openOrCreateDatabase(name:String,mode:Int,factory:SQLiteDatabase.CursorFactory?):SQLiteDatabase=base.openOrCreateDatabase(getDatabasePath(name).absolutePath,mode,factory)
            override fun openOrCreateDatabase(name:String,mode:Int,factory:SQLiteDatabase.CursorFactory?,handler:DatabaseErrorHandler?):SQLiteDatabase=base.openOrCreateDatabase(getDatabasePath(name).absolutePath,mode,factory,handler)
            override fun getFilesDir()=File(base.filesDir,prefix).apply{mkdirs()}
            override fun getNoBackupFilesDir()=File(base.noBackupFilesDir,prefix).apply{mkdirs()}
        }
        // Substitute only the test scheduler and storage namespace, never transport or auth.
        androidx.work.testing.WorkManagerTestInitHelper.initializeTestWorkManager(base,
            androidx.work.Configuration.Builder().setMinimumLoggingLevel(android.util.Log.ERROR).build())
        val shared=EncryptedFieldDatabase::class.java.getDeclaredField("shared").apply{isAccessible=true}
        val previous=shared.get(EncryptedFieldDatabase)
        val db=EncryptedFieldDatabase.open(context)
        shared.set(EncryptedFieldDatabase,db)
        val environment=AppEnvironment(f.getString("origin"))
        val results=JSONArray()
        suspend fun barrier(name:String,facts:JSONObject=JSONObject()) {
            File(base.filesDir,"sp419-${f.getString("runId")}-$name-ready.json").writeText(facts.toString())
            val go=File(base.filesDir,"sp419-${f.getString("runId")}-$name-go")
            withTimeout(120_000) {while(!go.exists())delay(100)}
            go.delete()
        }
        try {for(control in listOf("suspend","revoke","person")) {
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
                store.putLocalCache("local.accountSummary","sample","{\"sample\":true}",System.currentTimeMillis(),"")
                assertNotNull("The sample summary was present before access ended",store.localCache("local.accountSummary","sample"))
                fun intent(at:Long)=DomainOutbox.intent(scope,"truckweek.request",JSONObject().put("requestId",UUID.randomUUID().toString())
                    .put("expectedRevision",0).put("vehicleId",f.getString("vehicleId")).put("weekStart",f.getString("weekStart"))
                    .put("submit",true).put("lines",JSONArray().put(JSONObject().put("productId",f.getString("productId")).put("requestedBase",1))),at=at)
                val before=intent(System.currentTimeMillis())
                store.enqueueDomain(before,System.currentTimeMillis()){backend.isSignedIn}
                val bytes=before.serializedOperation
                val photoId=if(control=="suspend")UUID.randomUUID().toString() else null
                if(photoId!=null) {
                    // Isolated photo-queue fixture; not a camera capture or a real visit claim.
                    val bitmap=android.graphics.Bitmap.createBitmap(24,24,android.graphics.Bitmap.Config.ARGB_8888)
                    bitmap.eraseColor(android.graphics.Color.rgb(20,140,70))
                    val image=java.io.ByteArrayOutputStream().also {bitmap.compress(android.graphics.Bitmap.CompressFormat.JPEG,85,it)}.toByteArray()
                    bitmap.recycle()
                    com.sunpride.field.evidence.KeystorePhotoFiles(context).write(photoId,image)
                    db.rows().insertPhoto(com.sunpride.field.storage.EvidencePhotoRow(scope.account,scope.deviceId,scope.fingerprint,
                        photoId,before.clientVisitId,before.requestId,UUID.randomUUID().toString(),"other","image/jpeg",image.size.toLong(),
                        com.sunpride.field.storage.EvidencePhotos.sha256Hex(image),before.createdAt,before.createdAt))
                }
                barrier("$control-disable",JSONObject().put("deviceId",ready.deviceId).put("requestId",before.requestId)
                    .put("entityId",JSONObject(bytes).getJSONObject("payload").getString("requestId")))
                // The phone has made no request since the local save. It still has its old cached grant.
                val after=intent(System.currentTimeMillis())
                store.enqueueDomain(after,System.currentTimeMillis()){backend.isSignedIn}
                val refused=runCatching {backend.today(ready.deviceId,key,true)}
                assertTrue("Ordinary access must end",refused.isFailure || !backend.isSignedIn)
                assertTrue("Withdrawal archived the existing queue",sender.hasPending())
                assertFalse("Work is waiting for office review",sender.sendAll())
                val history=store.history().associateBy{it.first.requestId}
                File(base.filesDir,"sp419-${f.getString("runId")}-observed.json").writeText(JSONObject()
                    .put("control",control).put("beforeTime",before.createdAt).put("afterTime",after.createdAt)
                    .put("beforeState",history.getValue(before.requestId).second.state)
                    .put("afterState",history.getValue(after.requestId).second.state)
                    .put("afterReceiptServerTime",store.ack(after.requestId)?.serverTime).toString())
                assertEquals("office",history.getValue(before.requestId).second.state)
                assertEquals("office",history.getValue(after.requestId).second.state)
                assertEquals("office_review_pending",history.getValue(after.requestId).second.rejectionCode)
                assertTrue(checkNotNull(SavedWorkSender.notice(context)).contains("waiting for review"))
                assertEquals(bytes,checkNotNull(store.intent(before.requestId)).serializedOperation)
                assertNotNull("Held work keeps its exact first recovery envelope",store.localCache("local.savedWorkWire",before.requestId))
                if(photoId!=null)assertNotNull("Held photo queue keeps its exact first envelope",store.localCache("local.savedPhotoWire",photoId))
                if(photoId!=null)assertEquals("Office-bound photos cannot use the ordinary uploader", "review",db.rows().photo(scope.account,scope.deviceId,scope.fingerprint,photoId)?.state)
                val retainedWire=checkNotNull(store.localCache("local.savedWorkWire",before.requestId)?.json)
                store.purgeCacheForReview()
                assertEquals("A repeated cache purge keeps phone-owned recovery bytes",retainedWire,store.localCache("local.savedWorkWire",before.requestId)?.json)
                assertNull("Downloaded summaries stay withdrawn",store.localCache("local.accountSummary","sample"))
                assertTrue("Held originals cannot be rewritten",runCatching {store.putSavedWorkState("local.savedWorkWire",before.requestId,"changed",before.createdAt,"")}.isFailure)
                assertTrue("The recovery writer cannot write cached authority",runCatching {store.putSavedWorkState("local.authority","grant","changed",before.createdAt,"")}.isFailure)
                assertNotNull("Capture includes the earlier server observation and monotonic save",store.localCache("local.saveTiming",before.requestId))
                assertTrue(store.isHeld())
                assertFalse(backend.isSignedIn)
                barrier("$control-review",JSONObject().put("deviceId",ready.deviceId).put("beforeId",before.requestId).put("afterId",after.requestId))
                val firstDecision=SavedWorkSender(context,environment,{key},scheduleWork=false).sendAll()
                if(photoId!=null) {
                    assertFalse("Only the separate picture is still waiting",firstDecision)
                    assertTrue(store.history().none {it.second.rejectionCode=="office_review_pending"})
                    barrier("$control-photo-only",JSONObject().put("photoId",photoId))
                    assertTrue("The retained photo decision survives reopening the sender",SavedWorkSender(context,environment,{key},scheduleWork=false).sendAll())
                    assertEquals("office_review_rejected",store.localCache("local.savedPhotoDecision",photoId)?.json)
                    assertEquals("office_review_rejected",db.rows().photo(scope.account,scope.deviceId,scope.fingerprint,photoId)?.reviewCode)
                    assertTrue("Rejected pictures cannot upload after renewed access",store.pendingPhotos().none {it.localId==photoId})
                    assertTrue("Final picture decisions no longer remain in recovery sending",db.rows().savedWorkPhotos(scope.account,scope.deviceId,scope.fingerprint).none {it.localId==photoId})
                    assertTrue(com.sunpride.field.evidence.KeystorePhotoFiles(context).exists(photoId))
                } else assertTrue("Office decisions can be received without restoring access",firstDecision)
                val final=store.history().associateBy{it.first.requestId}
                assertEquals("office_review_approved",final.getValue(before.requestId).second.rejectionCode)
                assertEquals("office_review_rejected",final.getValue(after.requestId).second.rejectionCode)
                assertTrue(checkNotNull(SavedWorkSender.notice(context)).contains("approved by the office"))
                assertFalse(sender.hasPending())
                assertTrue(store.isHeld());assertFalse(backend.isSignedIn)
                results.put(JSONObject().put("control",control).put("deviceId",ready.deviceId).put("requestId",before.requestId)
                    .put("afterRequestId",after.requestId).put("entityId",JSONObject(bytes).getJSONObject("payload").getString("requestId"))
                    .put("beforeState","office_review_approved").put("afterState","office_review_rejected").put("held",true).put("signedOut",true).put("bytesUnchanged",true))
                File(base.filesDir,"sp419-result.json").writeText(JSONObject().put("cases",results).toString())
                store.close()
                barrier("$control-complete")
            } finally {vault.wipe();KeystoreDeviceKey.delete(alias)}
        }
        assertEquals(3,results.length())
        } finally {db.close();shared.set(EncryptedFieldDatabase,previous)}
        Unit
    }
}
