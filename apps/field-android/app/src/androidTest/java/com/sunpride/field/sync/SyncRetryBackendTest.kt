package com.sunpride.field.sync

import android.content.Context
import android.content.ContextWrapper
import android.content.SharedPreferences
import androidx.room.Room
import androidx.test.platform.app.InstrumentationRegistry
import com.sunpride.field.AppEnvironment
import com.sunpride.field.auth.InMemorySessionVault
import com.sunpride.field.device.JcaDeviceSigner
import com.sunpride.field.device.KeyProtection
import com.sunpride.field.storage.*
import com.sunpride.field.ui.LiveFieldBackend
import com.sunpride.field.ui.sessionIndexKey
import com.sunpride.field.ui.syncstatus.SyncFeedback
import kotlinx.coroutines.runBlocking
import net.zetetic.database.sqlcipher.SupportOpenHelperFactory
import org.junit.Assert.*
import org.junit.Test
import java.security.KeyPairGenerator
import java.security.SecureRandom
import java.util.UUID

/** Production account-check failure and encrypted status; localhost has no listener, not a live account. */
class SyncRetryBackendTest {
    @Test fun unansweredAccountCheckPersistsRetryEvenWithNoUploadRows() = runBlocking {
        val base = InstrumentationRegistry.getInstrumentation().targetContext
        val suffix = UUID.randomUUID().toString()
        val preferences = mutableSetOf<String>()
        val context = object : ContextWrapper(base) {
            override fun getSharedPreferences(name: String, mode: Int): SharedPreferences {
                val own = "sp390-$suffix-$name"; preferences += own
                return base.getSharedPreferences(own, mode)
            }
        }
        val singleton = EncryptedFieldDatabase::class.java.getDeclaredField("shared").apply { isAccessible = true }
        val original = singleton.get(EncryptedFieldDatabase)
        val name = "field-sp390-$suffix.db"
        val secret = ByteArray(32).also { SecureRandom().nextBytes(it) }
        System.loadLibrary("sqlcipher")
        fun open() = Room.databaseBuilder(base, StoreDatabase::class.java, name)
            .openHelperFactory(SupportOpenHelperFactory(secret.copyOf())).build().also { it.openHelper.writableDatabase }
        var db = open()
        val scope = StoreScope("issuer|sp390-$suffix", "sp390-$suffix", "scope-$suffix")
        try {
            singleton.set(EncryptedFieldDatabase, db)
            val store = RoomFieldStore(db, scope, closesDatabase = false)
            store.swap(store.stage(ScopedSnapshot("{}", null, emptyList(), emptyList(), emptyList(), emptyList())),
                "previous-cursor", Long.MAX_VALUE, Long.MAX_VALUE)
            store.markSyncSuccess(100)
            val vault = InMemorySessionVault().apply { saveSession("sps_fixture_$suffix"); deviceId = scope.deviceId }
            val index = sessionIndexKey(checkNotNull(vault.readSession()))
            check(context.getSharedPreferences("field_transport_epoch", 0).edit().putInt("epoch", 2).commit())
            check(context.getSharedPreferences("field_v2_cache_index", 0).edit()
                .putString("$index.subject", scope.account).putString("$index.scope", scope.fingerprint)
                .putString("$index.device", scope.deviceId).commit())
            val pair = KeyPairGenerator.getInstance("EC").apply { initialize(256) }.generateKeyPair()
            val signer = JcaDeviceSigner(pair.private, pair.public, KeyProtection.SOFTWARE)
            val backend = LiveFieldBackend(AppEnvironment("http://127.0.0.1:5010"), vault, context) { signer }
            val result = backend.today(scope.deviceId, signer, sync = true, scheduleRemainder = false)
            assertTrue(backend.isSignedIn)
            assertTrue(result.sendPending)
            assertEquals(SyncFeedback.SEND_PENDING, SyncFeedback.result(result))
            assertEquals("retry_pending", result.syncStatus.health)
            assertEquals(100L, result.syncStatus.lastSuccess)
            assertEquals("previous-cursor", store.cursor())
            assertTrue(store.history().isEmpty())
            db.close(); db = open(); singleton.set(EncryptedFieldDatabase, db)
            val reopened = RoomFieldStore(db, scope, closesDatabase = false)
            assertTrue(com.sunpride.field.sync.work.SyncWork.shouldStart(reopened.status(), refresh = false, attempt = 0))
            assertEquals(100L, reopened.status().lastSuccess)
            assertTrue(reopened.history().isEmpty())
        } finally {
            singleton.set(EncryptedFieldDatabase, original)
            db.close(); base.deleteDatabase(name)
            preferences.forEach { base.deleteSharedPreferences(it) }
        }
    }
}
