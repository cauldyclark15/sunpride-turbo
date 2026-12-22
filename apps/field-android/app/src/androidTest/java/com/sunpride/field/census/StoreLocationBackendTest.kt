package com.sunpride.field.census

import android.Manifest
import android.content.ComponentName
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.PackageManager
import androidx.room.Room
import androidx.test.platform.app.InstrumentationRegistry
import com.sunpride.field.AppEnvironment
import com.sunpride.field.auth.SessionVault
import com.sunpride.field.device.DeviceSigner
import com.sunpride.field.device.KeyProtection
import com.sunpride.field.storage.*
import com.sunpride.field.ui.LiveFieldBackend
import kotlinx.coroutines.runBlocking
import net.zetetic.database.sqlcipher.SupportOpenHelperFactory
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.UUID

/** Real controller and encrypted Room. Only auth and Android permission/start boundaries are injected.
 * No live sign-in, phone permission, location setting or service is changed. */
class StoreLocationBackendTest {
    @Test fun actualSaveStartRefusalReopenAndExplicitRetryPreserveCustomerAndAttempt() = runBlocking {
        val base = InstrumentationRegistry.getInstrumentation().targetContext
        val suffix = UUID.randomUUID().toString()
        val name = "store-location-$suffix.db"
        val key = ByteArray(32).also { SecureRandom().nextBytes(it) }
        val partition = StoreScope("sample-$suffix", "sample-phone", "sample-scope")
        val token = "sps_sample_$suffix"
        val prefs = mutableSetOf<String>()
        var allowed = false
        var constructingBackend = false
        var launchRequests = 0
        val context = object : ContextWrapper(base) {
            override fun getSharedPreferences(name: String, mode: Int): SharedPreferences {
                val own = "location-$suffix-$name"; prefs += own
                return base.getSharedPreferences(own, mode)
            }
            override fun checkPermission(permission: String, pid: Int, uid: Int): Int =
                if (permission == Manifest.permission.ACCESS_FINE_LOCATION)
                    if (allowed) PackageManager.PERMISSION_GRANTED else PackageManager.PERMISSION_DENIED
                else super.checkPermission(permission, pid, uid)
            override fun startForegroundService(service: Intent): ComponentName {
                launchRequests++
                throw IllegalStateException("Injected Android background start refusal")
            }
            override fun getApplicationContext(): Context =
                if (constructingBackend) this else error("No worker may start from this fixture")
        }
        val vault = object : SessionVault {
            override fun readSession() = token
            override fun saveSession(token: String) = error("No live authentication")
            override var deviceId: String? = partition.deviceId
            override fun wipe() = error("No live sign-out")
            override fun clearSession() = error("No live sign-out")
        }
        val signer = object : DeviceSigner {
            override val publicKeySpki = byteArrayOf(1)
            override val protection = KeyProtection.SOFTWARE
            override fun signDer(message: ByteArray) = byteArrayOf(1)
            override fun sign(message: String) = "sample-signature"
        }
        System.loadLibrary("sqlcipher")
        fun open() = Room.databaseBuilder(base, StoreDatabase::class.java, name)
            .openHelperFactory(SupportOpenHelperFactory(key.copyOf())).build().also { it.openHelper.writableDatabase }
        val singleton = EncryptedFieldDatabase::class.java.getDeclaredField("shared").apply { isAccessible = true }
        val original = singleton.get(EncryptedFieldDatabase)
        var db = open()
        try {
            singleton.set(EncryptedFieldDatabase, db)
            context.getSharedPreferences("field_transport_epoch", 0).edit().putInt("epoch", 2).commit()
            val session = MessageDigest.getInstance("SHA-256").digest(token.toByteArray()).joinToString("") { "%02x".format(it.toInt() and 255) }
            check(context.getSharedPreferences("field_v2_cache_index", 0).edit().putString("$session.subject", partition.account)
                .putString("$session.device", partition.deviceId).putString("$session.scope", partition.fingerprint).commit())
            fun backend(): LiveFieldBackend {
                constructingBackend = true
                return try { LiveFieldBackend(AppEnvironment("http://127.0.0.1:5040"), vault, context) { signer } }
                finally { constructingBackend = false }
            }
            fun store() = RoomFieldStore(db, partition, closesDatabase = false)
            val at = System.currentTimeMillis()
            store().swap(store().stage(ScopedSnapshot("{}", null, emptyList(), emptyList(), emptyList(), emptyList())),
                "sample-cursor", Long.MAX_VALUE, Long.MAX_VALUE)
            val capture = UUID.randomUUID().toString()
            backend().queueCustomer(CustomerCapture.payload(capture,
                CustomerCapture.Form(registeredName = "SP0407 sample store", firstName = "Sample", lastName = "Owner"),
                null, at, null, null).put("submitForApproval", true), null)
            val saved = store().history().single { it.first.kind == CensusRules.KIND }.first
            val paused = JSONObject(store().localCache(StoreLocationTag.ENTITY, "session")!!.json!!)
            assertEquals("permission_off", paused.getString("pauseReason")); assertEquals(0, launchRequests)
            val ref = paused.getString("attemptId")
            val startedAt = paused.getLong("startedAt")
            db.close(); db = open(); singleton.set(EncryptedFieldDatabase, db)
            val reopened = backend()
            assertEquals(StoreLocationTag.Status.PERMISSION_OFF, reopened.storeLocationStatus(capture, null))
            // The real scheduler is deliberately unavailable; only this known boundary may refuse.
            runCatching { reopened.schedulePendingWork() }.onFailure {
                assertEquals("No worker may start from this fixture", it.message)
            }
            assertEquals(0, launchRequests)
            assertEquals(saved, store().history().single { it.first.kind == CensusRules.KIND }.first)
            allowed = true
            val refusal = assertThrows(StoreLocationStart.Failure::class.java) { reopened.tagStoreLocation(capture, null) }
            assertTrue(refusal.reason in setOf(StoreLocationStart.START_BLOCKED, StoreLocationStart.LOCATION_OFF))
            val retried = JSONObject(store().localCache(StoreLocationTag.ENTITY, "session")!!.json!!)
            assertEquals(ref, retried.getString("attemptId")); assertEquals(startedAt, retried.getLong("startedAt"))
            assertEquals(saved, store().history().single { it.first.kind == CensusRules.KIND }.first)
            val next = store().retailTransaction { StoreLocationAttempts.begin(store(), null, "other-store", null, System.currentTimeMillis()) }
            val bytes = store().localCache(StoreLocationTag.ENTITY, "session")!!.json
            reopened.pauseStoreLocations(StoreLocationStart.PROVIDER_ERROR, ref, reopened.authorizationEpoch, reopened.locationAccount())
            assertEquals(bytes, store().localCache(StoreLocationTag.ENTITY, "session")!!.json)
            assertNotEquals(ref, next.ref)
        } finally {
            singleton.set(EncryptedFieldDatabase, original)
            db.close(); base.deleteDatabase(name)
            prefs.forEach { base.deleteSharedPreferences(it) }
        }
    }
}
