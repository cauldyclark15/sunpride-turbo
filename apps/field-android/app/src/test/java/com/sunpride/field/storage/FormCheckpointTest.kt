package com.sunpride.field.storage

import com.sunpride.field.census.CustomerCapture
import com.sunpride.field.census.CustomerDraftHolder
import com.sunpride.field.census.CustomerDrafts
import com.sunpride.field.support.FakeFieldStore
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

/** JVM store boundary; encrypted reopen/transaction rollback is covered by CensusStoreTest. */
class FormCheckpointTest {
    private val scope = StoreScope("sample-account", "sample-device", "sample-scope")
    private val draft = CustomerCapture.Draft(CustomerCapture.Form(registeredName = "Sample shop", email = "unfinished@"), null, byteArrayOf(1, 2, 3))
    private val snapshot = ScopedSnapshot("{}", null, emptyList(), emptyList(), emptyList(), emptyList())
    private suspend fun verified() = FakeFieldStore(scope).also {
        it.swap(it.stage(snapshot), "verified-cursor", Long.MAX_VALUE, Long.MAX_VALUE)
    }

    @Test fun heldCheckpointReopensEveryAnswerAndPhotoWithoutSharingOrReleasingTheHold() = runBlocking {
        val store = verified()
        store.holdForReview()
        val holder = CustomerDraftHolder()
        holder.checkpoint(draft) { json -> runBlocking { store.checkpointForm("local.customerdraft", "draft", json, 1000) } }()
        val reopened = CustomerDraftHolder().apply { restore(store.localCache("local.customerdraft", "draft")!!.json) }
        assertEquals(draft.form, reopened.draft!!.form)
        assertArrayEquals(draft.photo, reopened.draft!!.photo)
        assertEquals(1, reopened.savedCount)
        assertTrue(store.isHeld()); assertFalse(store.isLeaseValid(1001)); assertNull(store.cursor())
        assertTrue(store.pending().isEmpty()); assertTrue(store.history().isEmpty())
        Unit
    }

    @Test fun aHeldCheckpointCannotAuthorizeACustomerSubmission() = runBlocking {
        val store = verified()
        store.holdForReview()
        store.checkpointForm("local.customerdraft", "draft", CustomerDrafts().keep(draft).json(), 1000)
        assertThrows(IllegalStateException::class.java) { runBlocking {
            store.enqueue(IntentRow(scope.account, scope.deviceId, scope.fingerprint, "sample-request", "sample-capture", "census.capture", "{}", 1001), 1001)
        } }
        assertTrue(store.history().isEmpty())
        Unit
    }

    @Test fun identityWithdrawalBeforeOrDuringCheckpointRetainsThePriorBook() = runBlocking {
        val store = verified()
        val before = CustomerDrafts().keep(draft).json()
        store.checkpointForm("local.customerdraft", "draft", before, 1000)
        store.holdForReview()
        for (allowedChecks in listOf(0, 1)) {
            var checks = 0
            assertThrows(IllegalStateException::class.java) { runBlocking {
                store.checkpointForm("local.customerdraft", "draft", "{}", 1001) { ++checks <= allowedChecks }
            } }
            assertEquals(before, store.localCache("local.customerdraft", "draft")!!.json)
        }
        Unit
    }

    @Test fun completingOneHeldFormDoesNotEraseOtherDraftsOrChangeItsPartition() = runBlocking {
        val store = verified()
        store.holdForReview()
        store.checkpointForm("local.formdraft", "remittance", "{}", 1000)
        store.checkpointForm("local.formdraft", "activity:sample", "{\"note\":\"unfinished\"}", 1001)
        store.checkpointForm("local.formdraft", "remittance", null, 1002)
        assertTrue(store.localCache("local.formdraft", "remittance")!!.tombstone)
        val retained = store.localCache("local.formdraft", "activity:sample")!!
        assertFalse(retained.tombstone)
        assertEquals(scope.account, retained.account); assertEquals(scope.deviceId, retained.deviceId); assertEquals(scope.fingerprint, retained.scope)
        assertNull(FakeFieldStore(scope.copy(account = "another-account")).localCache("local.formdraft", "activity:sample"))
        Unit
    }

    @Test fun checkpointCannotReplaceDownloadedAuthorityOrWriteAnUnknownCustomerBook() {
        for ((entity, key) in listOf("local.census" to "config", "local.customer.editor" to "sample", "local.customerdraft" to "states", "product" to "sample")) {
            assertThrows(IllegalArgumentException::class.java) { FormCheckpoint.row(scope, entity, key, "{}", 1000) }
        }
    }

    @Test fun anUnverifiedPartitionStillCannotAcceptCheckpoints() {
        val store = FakeFieldStore(scope)
        assertThrows(IllegalStateException::class.java) { runBlocking { store.checkpointForm("local.formdraft", "remittance", "{}", 1000) } }
    }
}
