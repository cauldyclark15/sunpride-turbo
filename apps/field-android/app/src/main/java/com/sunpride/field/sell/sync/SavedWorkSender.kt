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
                    send(key)
                    synchronized(queueLock) {
                        check(queue.edit().putStringSet("sessions",queue.getStringSet("sessions",emptySet()).orEmpty()-key).commit())
                    }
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
    private suspend fun send(key:String) {
        val device=checkNotNull(queue.getString("$key.device",null))
        challenge(device) // positive confirmation; never hold an active phone merely for a failed connection
        val account=queue.getString("$key.fieldAccount",null)
        val fingerprint=queue.getString("$key.fieldScope",null)
        if(account!=null && fingerprint!=null) {
            val field=EncryptedFieldDatabase.store(context,com.sunpride.field.storage.StoreScope(account,device,fingerprint))
            try {
                field.holdForReview();field.resetSending()
                for((intent,_) in field.pending()) {
                    kotlinx.coroutines.currentCoroutineContext().ensureActive()
                    val original=if(com.sunpride.field.sync.DomainOutbox.isDomain(intent.kind))
                        com.sunpride.field.sync.DomainOutbox.materialize(field,intent) else JSONObject(intent.serializedOperation)
                    val prepared=original?.let {com.sunpride.field.census.LocalCustomers.materialize(field,it)}
                        ?: throw VanSyncFailure("dependency_missing",true)
                    val payload=prepared.getJSONObject("payload")
                    if(payload.optString("visitId").startsWith("@checkin:")) {
                        val ack=field.ack(payload.getString("visitId").removePrefix("@checkin:"))
                            ?: throw VanSyncFailure("dependency_missing",true)
                        payload.put("visitId",ack.entityId)
                    }
                    val operation=com.sunpride.field.sync.V2Wire.operation(prepared)
                    val response=upload(device,listOf(operation))
                    val results=response.getJSONArray("results");check(results.length()==1)
                    val result=results.getJSONObject(0)
                    check(result.getString("clientOpId")==intent.requestId && result.getString("opType")==intent.kind)
                    if(result.optBoolean("retryable")) throw VanSyncFailure("temporarily_unavailable",true)
                    when(result.getString("status")) {
                        "applied","duplicate" -> result.getJSONObject("ack").let {field.recordAck(intent.requestId,it.getString("entityId"),it.getJSONArray("eventIds").toString(),it.getLong("serverTime"))}
                        "rejected" -> field.recordRejection(intent.requestId,result.getString("code"),result.optBoolean("kept"))
                        else -> throw VanWireFailure()
                    }
                }
            } finally {field.resetSending();field.close()}
        }
        val subject=queue.getString("$key.sellSubject",null) ?: return
        val identity=JSONObject(checkNotNull(queue.getString("$key.identity",null)))
        check(subject=="v2|${identity.getString("subject")}|${identity.getString("fingerprint")}")
        val store=RoomVanStore(EncryptedFieldDatabase.shared(context),StoreScope(subject,device))
        store.hold() // receipts never restore recording or downloaded-reference access
        store.resetSending()
        while(true) {
            kotlinx.coroutines.currentCoroutineContext().ensureActive()
            val rows=store.savedWorkPending()
            if(rows.isEmpty()) return
            // Keep separately stored photos for the existing evidence path; never claim a missing photo was delivered.
            if(rows.any {damagePhotoSha(it)!=null}) throw VanSyncFailure("evidence_pending_review",true)
            val operations=rows.map(V2VanCodec::operation)
            store.markSending(rows.map{it.clientRequestId})
            try {
                val results=V2VanCodec.results(upload(device,operations),operations)
                for((row,result) in rows.zip(results)) {
                    kotlinx.coroutines.currentCoroutineContext().ensureActive()
                    store.recordResult(row,result)
                    if(result.status=="waiting") throw VanSyncFailure("temporarily_unavailable",true)
                }
            } finally {store.resetSending()}
        }
    }
    companion object {private val sending=Mutex();private val queueLock=Any()}
}
class SavedWorkWorker(context:Context,params:WorkerParameters):CoroutineWorker(context,params) {
    override suspend fun doWork():Result {
        val backend=com.sunpride.field.ui.LiveFieldBackend.forWorker(applicationContext)
        return if(backend.sendSavedWork()) Result.success() else Result.retry()
    }
}
