package com.sunpride.field.sell.sync

import android.content.Context
import androidx.work.*
import com.sunpride.field.AppEnvironment
import com.sunpride.field.auth.JSON_MEDIA
import com.sunpride.field.auth.defaultHttpClient
import com.sunpride.field.device.DeviceSigner
import com.sunpride.field.device.RequestSigner
import com.sunpride.field.sell.storage.RoomVanStore
import com.sunpride.field.sell.storage.StoreScope
import com.sunpride.field.storage.EncryptedFieldDatabase
import com.sunpride.field.ui.sessionIndexKey
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.withContext
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/** The saved queue is delivered with its original bound phone key, even after sign-out.
 * No ended login credential is stored here. This never signs in, refreshes a token,
 * downloads data, or unholds a partition. */
class SavedWorkSender(private val context: Context, private val environment: AppEnvironment,
    private val signer: () -> DeviceSigner, private val scheduleWork: Boolean = true) {
    private val queue = context.getSharedPreferences("saved_phone_work_queue",Context.MODE_PRIVATE)
    private val index = context.getSharedPreferences("sell_identity_index",Context.MODE_PRIVATE)
    private val fieldIndex = context.getSharedPreferences("field_v2_cache_index",Context.MODE_PRIVATE)
    fun hasPending() = queue.getStringSet("sessions",emptySet()).orEmpty().isNotEmpty()
    /** Called before ordinary auth teardown, including a background/chat refresh refusal. */
    fun remember(session: String) {
        val key=sessionIndexKey(session)
        val fieldAccount=fieldIndex.getString("$key.subject",null)
        val sellSubject=index.getString("$key.subject",null)
        val device=fieldIndex.getString("$key.device",null) ?: index.getString("$key.device",null) ?: return
        if(fieldAccount==null && sellSubject==null) return
        synchronized(queueLock) {
            val edit=queue.edit().putStringSet("sessions",queue.getStringSet("sessions",emptySet()).orEmpty()+key)
            if(!queue.contains("$key.device")) {
                edit.putString("$key.device",device).putString("$key.fieldAccount",fieldAccount)
                    .putString("$key.fieldScope",fieldIndex.getString("$key.scope",null))
                    .putString("$key.sellSubject",sellSubject).putString("$key.identity",index.getString("$key.identity",null))
            }
            check(edit.commit())
        }
        if(scheduleWork) WorkManager.getInstance(context).enqueueUniqueWork("saved-phone-work",ExistingWorkPolicy.APPEND_OR_REPLACE,
            OneTimeWorkRequestBuilder<SavedWorkWorker>().setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL,30,TimeUnit.SECONDS).build())
    }
    suspend fun sendAll(): Boolean = withContext(Dispatchers.IO) {
        if(!sending.tryLock()) return@withContext false
        try {
            var complete=true
            for(key in queue.getStringSet("sessions",emptySet()).orEmpty().toList()) {
                try {
                    if (send(key)) synchronized(queueLock) {
                        check(queue.edit().putStringSet("sessions",queue.getStringSet("sessions",emptySet()).orEmpty()-key).commit())
                    } else complete=false
                } catch(e:kotlinx.coroutines.CancellationException) {throw e}
                catch(_:Exception) {complete=false} // immutable work remains for the next connection
            }
            complete
        } finally {sending.unlock()}
    }
    private fun post(path:String,body:ByteArray,headers:Map<String,String> = emptyMap()):JSONObject {
        val request=Request.Builder().url(environment.apiOrigin.trimEnd('/')+path)
        headers.forEach{(k,v)->request.header(k,v)}
        return defaultHttpClient().newCall(request.post(body.toRequestBody(JSON_MEDIA)).build()).execute().use {r->
            val text=r.body?.string().orEmpty()
            if(r.code !in 200..299) throw VanSyncClient.error(r.code,text)
            JSONObject(text).also {check(it.optInt("version")==2)}
        }
    }
    private fun envelope(device:String) = JSONObject().put("version",2).put("app","field-android").put("deviceId",device).put("savedWork",true)
    private fun challenge(device:String) = post("/api/devices/challenge",envelope(device).toString().toByteArray())
    private fun upload(device:String,operations:List<JSONObject>):JSONObject {
        val ch=challenge(device)
        val now=ch.getLong("serverTime");check(ch.getLong("expiresAt")>now)
        val body=envelope(device).put("operations",JSONArray(operations)).toString().toByteArray()
        return post("/api/sync/push",body,RequestSigner.headers(signer(),device,"/api/sync/push",body,ch.getString("nonce"),now))
    }
    private fun rememberResult(id: String, result: JSONObject) {
        val code=result.getString("code")
        check(code in setOf("office_review_pending","office_review_approved","office_review_rejected"))
        check(queue.edit().putString("outcome.$id",code).commit())
    }
    private suspend fun send(key:String): Boolean {
        var waiting=false
        val device=checkNotNull(queue.getString("$key.device",null))
        challenge(device) // positive confirmation; never hold an active phone merely for a failed connection
        val account=queue.getString("$key.fieldAccount",null)
        val fingerprint=queue.getString("$key.fieldScope",null)
        val db=EncryptedFieldDatabase.shared(context)
        if(account!=null && fingerprint!=null) {
            val field=EncryptedFieldDatabase.store(context,com.sunpride.field.storage.StoreScope(account,device,fingerprint))
            try {
                field.holdForReview();field.resetSending()
                val photos=db.rows().savedWorkPhotos(account,device,fingerprint)
                val photoFiles=com.sunpride.field.evidence.KeystorePhotoFiles(context)
                fun sendPhoto(reviewId:String,photo:com.sunpride.field.storage.EvidencePhotoRow) {
                    try {
                    val bytes=photoFiles.read(photo.localId)
                    check(bytes.size.toLong()==photo.sizeBytes && com.sunpride.field.storage.EvidencePhotos.sha256Hex(bytes)==photo.sha256)
                    val ch=challenge(device)
                    val path="/api/sync/saved-photo"
                    val body=envelope(device).put("reviewId",reviewId).put("sha256",photo.sha256)
                        .put("base64",android.util.Base64.encodeToString(bytes,android.util.Base64.NO_WRAP)).toString().toByteArray()
                    check(post(path,body,RequestSigner.headers(signer(),device,path,body,ch.getString("nonce"),ch.getLong("serverTime"))).getString("sha256")==photo.sha256)
                    } catch(e:kotlinx.coroutines.CancellationException) {throw e}
                    catch(_:Exception) {waiting=true} // Keep the file; continue delivering the other saved work.
                }
                for((intent,_) in field.history().filter { it.second.state in setOf("pending","sending") || it.second.rejectionCode=="office_review_pending" }) {
                    kotlinx.coroutines.currentCoroutineContext().ensureActive()
                    // Keep the exact first recovery envelope in encrypted Room. An unresolved parent
                    // must reach the office too, not strand the rest of the phone's queue.
                    val operation=field.localCache("local.savedWorkWire",intent.requestId)?.json?.let(::JSONObject) ?: run {
                        val original=JSONObject(field.localCache("local.domain.wire",intent.requestId)?.json ?: intent.serializedOperation)
                        val wire=com.sunpride.field.sync.V2Wire.operation(original)
                        val media=JSONArray()
                        field.pendingPhotos().filter { it.clientVisitId==intent.clientVisitId || it.checkInRequestId==intent.requestId }.forEach {
                            media.put(JSONObject().put("localId",it.localId).put("sha256",it.sha256).put("kind","photo"))
                        }
                        if(media.length()>0) wire.put("retainedMedia",media)
                        field.localCache("local.saveTiming",intent.requestId)?.json?.let { wire.put("saveTiming",JSONObject(it)) }
                        field.putSavedWorkState("local.savedWorkWire",intent.requestId,wire.toString(),intent.createdAt,"")
                        wire
                    }
                    val results=upload(device,listOf(operation)).getJSONArray("results");check(results.length()==1)
                    val result=results.getJSONObject(0)
                    check(result.getString("clientOpId")==intent.requestId && result.getString("opType")==intent.kind)
                    if(result.optBoolean("retryable")) throw VanSyncFailure("temporarily_unavailable",true)
                    when(result.getString("status")) {
                        "review" -> {
                            field.recordSavedReview(intent.requestId,result.getString("code"))
                            rememberResult(intent.requestId,result)
                            if(result.getString("decision")=="pending") {
                                waiting=true
                                for(photo in photos.filter {it.clientVisitId==intent.clientVisitId || it.checkInRequestId==intent.requestId})
                                    sendPhoto(result.getString("reviewId"),photo)
                            }
                        }
                        "applied","duplicate" -> result.getJSONObject("ack").let {field.recordAck(intent.requestId,it.getString("entityId"),it.getJSONArray("eventIds").toString(),it.getLong("serverTime"))}
                        "rejected" -> field.recordRejection(intent.requestId,result.getString("code"),result.optBoolean("kept"))
                        else -> throw VanWireFailure()
                    }
                }
                // Photos are an independent queue: even a completed Start can owe a picture.
                for(photo in photos.filter {it.photoType !in com.sunpride.field.storage.WorkforceForms.PHOTO_TYPES}) {
                    kotlinx.coroutines.currentCoroutineContext().ensureActive()
                    val outcome=field.localCache("local.savedPhotoDecision",photo.localId)?.json
                    if(outcome in setOf("office_review_approved","office_review_rejected"))continue
                    val operation=field.localCache("local.savedPhotoWire",photo.localId)?.json?.let(::JSONObject) ?: run {
                        val payload=JSONObject().put("checksum",photo.sha256).put("mime",photo.mime).put("size",photo.sizeBytes)
                            .put("capturedAt",photo.capturedAt).put("photoType",photo.photoType).put("source","mobile").put("outletId",photo.outletId)
                        val acknowledged=field.ack(photo.checkInRequestId)
                        if(acknowledged!=null)payload.put("visitId",acknowledged.entityId) else payload.put("localVisitRequestId",photo.checkInRequestId)
                        JSONObject().put("clientOpId",photo.localId).put("opType","evidence.attach").put("clientTime",photo.capturedAt)
                            .put("dependsOn",JSONArray().put(photo.checkInRequestId)).put("payload",payload).also {
                                field.putSavedWorkState("local.savedPhotoWire",photo.localId,it.toString(),photo.createdAt,"")
                            }
                    }
                    val result=upload(device,listOf(operation)).getJSONArray("results").getJSONObject(0)
                    check(result.getString("clientOpId")==photo.localId && result.getString("opType")=="evidence.attach")
                    check(result.getString("status")=="review")
                    field.putSavedWorkState("local.savedPhotoDecision",photo.localId,result.getString("code"),photo.createdAt,"")
                    if(result.getString("decision")=="pending") {
                        waiting=true
                        sendPhoto(result.getString("reviewId"),photo)
                    }
                    rememberResult(photo.localId,result)
                }
            } finally {field.resetSending();field.close()}
        }
        val subject=queue.getString("$key.sellSubject",null) ?: return !waiting
        val identity=JSONObject(checkNotNull(queue.getString("$key.identity",null)))
        check(subject=="v2|${identity.getString("subject")}|${identity.getString("fingerprint")}")
        val store=RoomVanStore(db,StoreScope(subject,device))
        store.hold();store.resetSending()
        val seen=mutableSetOf<String>()
        while(true) {
            kotlinx.coroutines.currentCoroutineContext().ensureActive()
            val rows=store.savedWorkPending(seen)
            if(rows.isEmpty()) return !waiting
            for(row in rows) {
                val cached=db.rows().delta(subject,device,"saved-work","local.savedWorkWire",row.clientRequestId)
                val operation=cached?.json?.let(::JSONObject) ?: V2VanCodec.operation(row).also { wire ->
                    db.rows().delta(subject,device,"saved-work","local.saveTiming",row.clientRequestId)?.json?.let {wire.put("saveTiming",JSONObject(it))}
                    db.rows().putDelta(com.sunpride.field.storage.DeltaRow(subject,device,"saved-work","local.savedWorkWire",row.clientRequestId,row.createdAt,wire.toString(),false))
                }
                val result=upload(device,listOf(operation)).getJSONArray("results").getJSONObject(0)
                check(result.getString("clientOpId")==row.clientRequestId && result.getString("opType")==row.kind)
                if(result.getString("status")=="review") {
                    store.recordSavedReview(row.clientRequestId,result.getString("code"));rememberResult(row.clientRequestId,result)
                    if(result.getString("decision")=="pending")waiting=true
                } else {
                    store.recordResult(row,V2VanCodec.results(JSONObject().put("version",2).put("results",JSONArray().put(result)),listOf(operation)).single())
                }
                seen.add(row.clientRequestId)
            }
        }
    }
    companion object {
        private val sending=Mutex();private val queueLock=Any()
        fun notice(context: Context): String? {
            val values=context.getSharedPreferences("saved_phone_work_queue",Context.MODE_PRIVATE).all.filterKeys {it.startsWith("outcome.")}.values
            if(values.isEmpty())return null
            val waiting=values.count {it=="office_review_pending"};val approved=values.count {it=="office_review_approved"};val rejected=values.count {it=="office_review_rejected"}
            return listOfNotNull(if(waiting>0) "$waiting saved item${if(waiting==1) "" else "s"} reached the office and ${if(waiting==1) "is" else "are"} waiting for review." else null,
                if(approved>0) "$approved approved by the office." else null,if(rejected>0) "$rejected not approved. The office kept the work and its reason." else null).joinToString(" ")
        }
    }
}
class SavedWorkWorker(context:Context,params:WorkerParameters):CoroutineWorker(context,params) {
    override suspend fun doWork():Result {
        val backend=com.sunpride.field.ui.LiveFieldBackend.forWorker(applicationContext)
        return if(backend.sendSavedWork()) Result.success() else Result.retry()
    }
}
