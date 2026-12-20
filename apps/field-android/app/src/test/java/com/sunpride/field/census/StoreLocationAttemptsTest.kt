package com.sunpride.field.census

import com.sunpride.field.storage.*
import com.sunpride.field.support.FakeFieldStore
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class StoreLocationAttemptsTest {
    private val at = 1_800_000_000_000L
    private val partition = StoreScope("sample-person", "sample-phone", "sample-scope")
    private suspend fun store(lease: Long = Long.MAX_VALUE) = FakeFieldStore(partition).apply {
        swap(stage(ScopedSnapshot("{}", null, emptyList(), emptyList(), emptyList(), emptyList())),
            "sample-cursor", lease, Long.MAX_VALUE)
    }
    private suspend fun session(store: FieldStore) = JSONObject(store.localCache(StoreLocationTag.ENTITY, "session")!!.json!!)
    private fun fix(time: Long = at, accuracy: Double = 70.0) = JSONObject()
        .put("latitude", 10.0).put("longitude", 123.0).put("accuracyMeters", accuracy)
        .put("fixTime", time).put("mockSignal", false).put("provider", "gps")
    private fun started(ref: String) = StoreLocationAttempts.Report(ref, "start", "started")
    private fun failed(ref: String, reason: String) = StoreLocationAttempts.Report(ref, "window", "failed", reason)
    private fun completed(ref: String) = StoreLocationAttempts.Report(ref, "window", "completed")

    @Test fun checkAgainResumesOnePersistedAttemptWithoutRestartingTelemetryOrDeadline() = runBlocking {
        val store = store()
        val start = StoreLocationAttempts.begin(store, "capture", null, null, at)
        assertEquals(listOf(started(start.ref!!)), start.reports)
        val bytes = session(store).toString()
        val again = StoreLocationAttempts.begin(store, "capture", null, null, at + 60_000)
        assertTrue(again.active); assertEquals(start.ref, again.ref); assertTrue(again.reports.isEmpty())
        assertEquals(bytes, session(store).toString())
        assertTrue(StoreLocationAttempts.advance(store, partition, null, at + 60_000).active)
        assertEquals(at, session(store).getLong("startedAt"))
    }
    @Test fun startingAnotherCustomerClosesTheReplacedAttemptWithoutInventingAReading() = runBlocking {
        val store = store()
        val first = StoreLocationAttempts.begin(store, "capture", null, null, at)
        val next = StoreLocationAttempts.begin(store, null, "other-store", null, at + 1)
        assertEquals(listOf(failed(first.ref!!, "replaced"), started(next.ref!!)), next.reports)
        assertNotEquals(first.ref, next.ref)
        assertEquals("other-store", session(store).getString("outletId"))
        assertFalse(session(store).has("best")); assertTrue(store.pending().isEmpty())
    }
    @Test fun savingTheNextCustomerAlsoClosesThePreviousAttemptAndLeavesSavedBytesUnchanged() = runBlocking {
        val store = store()
        val first = StoreLocationAttempts.begin(store, null, "store", null, at)
        val payload = JSONObject().put("captureId", "new-capture")
        val capture = IntentRow(partition.account, partition.deviceId, partition.fingerprint,
            "new-capture", "new-capture", CensusRules.KIND, JSONObject().put("payload", payload).toString(), at + 1)
        val bytes = capture.serializedOperation
        val replacement = StoreLocationAttempts.replace(store, StoreLocationTag.forCapture(capture, at + 1)!!, at + 1)
        assertEquals(listOf(failed(first.ref!!, "replaced"), started(replacement.ref!!)), replacement.reports)
        assertEquals(bytes, capture.serializedOperation)
        assertEquals("new-capture", session(store).getString("captureId"))
        assertTrue(store.history().isEmpty())
    }
    @Test fun coldReopenSettlesAnExpiredAttemptExactlyOnceWithoutStartingGpsOrQueuingLateFixes() = runBlocking {
        val store = store()
        val start = StoreLocationAttempts.begin(store, "capture", null, null, at)
        val reopened = session(store) // serialization is the persisted process boundary
        store.putLocalCache(StoreLocationTag.ENTITY, "session", reopened.toString(), at, "session")
        val expiredAt = at + StoreLocationTag.WINDOW
        val end = StoreLocationAttempts.advance(store, partition, fix(expiredAt, 10.0), expiredAt)
        assertFalse(end.active); assertFalse(end.queued)
        assertEquals(listOf(failed(start.ref!!, "no_fix")), end.reports)
        assertEquals(StoreLocationTag.Status.TIMED_OUT, StoreLocationTag.status(session(store), "capture", null, expiredAt))
        assertTrue(StoreLocationAttempts.advance(store, partition, null, expiredAt + 1).reports.isEmpty())
        assertTrue(store.history().isEmpty()); assertFalse(session(store).has("best"))
    }
    @Test fun aKeptReadingSurvivesReplacementAndItsImmutableOperationIsNotDuplicated() = runBlocking {
        val store = store()
        val first = StoreLocationAttempts.begin(store, null, "store", null, at)
        val tick = StoreLocationAttempts.advance(store, partition, fix(), at)
        assertTrue(tick.active); assertTrue(tick.queued); assertTrue(tick.reports.isEmpty())
        val operation = store.pending().single().first
        val next = StoreLocationAttempts.begin(store, "capture", null, null, at + 1)
        assertEquals(listOf(completed(first.ref!!), started(next.ref!!)), next.reports)
        assertEquals(operation, store.pending().single().first)
        assertEquals("store", JSONObject(operation.serializedOperation).getJSONObject("payload").getString("outletId"))
    }
    @Test fun coldReopenWithAKeptReadingReportsCompletionNotFailureEvenAfterLeaseExpiry() = runBlocking {
        val store = store(at + 1)
        val first = StoreLocationAttempts.begin(store, null, "store", null, at)
        StoreLocationAttempts.advance(store, partition, fix(), at)
        val original = store.pending().single().first
        val end = StoreLocationAttempts.advance(store, partition, null, at + StoreLocationTag.WINDOW)
        assertFalse(end.active); assertEquals(listOf(completed(first.ref!!)), end.reports)
        assertEquals(original, store.pending().single().first)
        assertEquals(StoreLocationTag.Status.KEPT, StoreLocationTag.status(session(store), null, "store", at + StoreLocationTag.WINDOW))
    }
    @Test fun retryAfterExpiryClosesTheOldAttemptAndUsesANewCorrelationForTheSameCustomer() = runBlocking {
        val store = store()
        val first = StoreLocationAttempts.begin(store, "capture", null, null, at)
        val nextAt = at + StoreLocationTag.WINDOW
        val retry = StoreLocationAttempts.begin(store, "capture", null, null, nextAt)
        assertEquals(listOf(failed(first.ref!!, "no_fix"), started(retry.ref!!)), retry.reports)
        assertNotEquals(first.ref, retry.ref)
        assertFalse(StoreLocationAttempts.advance(store, partition, fix(), nextAt).queued)
        val good = StoreLocationAttempts.advance(store, partition, fix(nextAt, 10.0), nextAt)
        assertEquals(listOf(completed(retry.ref)), good.reports)
        assertFalse(good.active); assertTrue(good.queued)
        assertEquals("capture", JSONObject(store.pending().single().first.serializedOperation)
            .getJSONArray("dependsOn").getString(0))
    }
    @Test fun oldAppSessionsCloseWithTheirOriginalCustomerCorrelationNotANewAttemptId() = runBlocking {
        for (capture in listOf(true, false)) {
            val store = store()
            val legacy = StoreLocationTag.start(if (capture) "original" else null, if (capture) null else "original", null, at)
            legacy.remove("attemptId")
            store.putLocalCache(StoreLocationTag.ENTITY, "session", legacy.toString(), at, "session")
            val end = StoreLocationAttempts.advance(store, partition, null, at + StoreLocationTag.WINDOW)
            assertEquals(listOf(failed("original", "no_fix")), end.reports)
            assertFalse(session(store).has("attemptId"))
        }
    }
    @Test fun refusedServiceStartIsTerminalAndALateRefusalCannotStopANewerAttempt() = runBlocking {
        val store = store()
        val first = StoreLocationAttempts.begin(store, "capture", null, null, at)
        val refusal = StoreLocationAttempts.stop(store, at + 1, "gps_unavailable", first.ref)
        assertEquals(listOf(failed(first.ref!!, "gps_unavailable")), refusal.reports)
        assertEquals(StoreLocationTag.Status.STOPPED, StoreLocationTag.status(session(store), "capture", null, at + 1))
        assertTrue(StoreLocationAttempts.stop(store, at + 2, "gps_unavailable", first.ref).reports.isEmpty())
        val retry = StoreLocationAttempts.begin(store, "capture", null, null, at + 3)
        val bytes = session(store).toString()
        assertTrue(StoreLocationAttempts.stop(store, at + 4, "gps_unavailable", first.ref).reports.isEmpty())
        assertNotEquals(first.ref, retry.ref); assertEquals(bytes, session(store).toString())
    }
    @Test fun elapsedGrantTimeDoesNotStopARecordingAttempt() = runBlocking {
        val store = store(at + 1)
        val first = StoreLocationAttempts.begin(store, "capture", null, null, at)
        val stopped = StoreLocationAttempts.advance(store, partition, fix(at + 2), at + 2)
        assertTrue(stopped.active); assertTrue(stopped.queued)
        assertTrue(stopped.reports.isEmpty())
        assertEquals(1, store.pending().size); assertTrue(session(store).has("best"))
        assertTrue(StoreLocationAttempts.advance(store, partition, null, at + 3).reports.isEmpty())
        assertEquals(first.ref, StoreLocationAttempts.begin(store, "capture", null, null, at + 3).ref)
    }
    @Test fun heldPartitionDoesNotRecordPublishOrReplaceAnAttempt() = runBlocking {
        val store = store()
        val first = StoreLocationAttempts.begin(store, "capture", null, null, at)
        val bytes = session(store).toString()
        store.holdForReview()
        assertEquals(StoreLocationAttempts.Update(), StoreLocationAttempts.advance(store, partition, fix(), at))
        assertEquals(StoreLocationAttempts.Update(), StoreLocationAttempts.stop(store, at, "gps_unavailable", first.ref))
        assertThrows(IllegalStateException::class.java) { runBlocking {
            StoreLocationAttempts.begin(store, "other", null, null, at)
        } }
        assertEquals(bytes, session(store).toString()); assertTrue(store.pending().isEmpty())
        Unit
    }
    @Test fun refusedStartPausesWithoutDroppingBestReadingOrRestartingDeadlineAndExplicitRetryResumes() = runBlocking {
        for (reason in StoreLocationStart.entries.filter { it != StoreLocationStart.STARTED }) {
            val store = store()
            val first = StoreLocationAttempts.begin(store, "capture", null, null, at)
            StoreLocationAttempts.advance(store, partition, fix(), at)
            val operation = store.pending().single().first
            val pause = StoreLocationAttempts.pause(store, at + 1, reason, first.ref!!)
            assertFalse(pause.active)
            assertEquals(listOf(StoreLocationAttempts.Report(first.ref, "start", "failed", reason.code)), pause.reports)
            val saved = session(store)
            assertEquals(reason.code, saved.getString("pauseReason"))
            assertEquals(at, saved.getLong("startedAt"))
            assertEquals(70.0, saved.getJSONObject("best").getDouble("accuracyMeters"), 0.0)
            assertTrue(StoreLocationAttempts.pause(store, at + 2, reason, first.ref).reports.isEmpty())
            val passive = StoreLocationAttempts.advance(store, partition, fix(at + 3, 10.0), at + 3, first.ref)
            assertFalse(passive.active); assertFalse(passive.queued); assertTrue(passive.reports.isEmpty())
            assertEquals(operation, store.pending().single().first)
            val retry = StoreLocationAttempts.begin(store, "capture", null, null, at + 4)
            assertEquals(first.ref, retry.ref); assertTrue(retry.active); assertTrue(retry.reports.isEmpty())
            assertEquals(at, session(store).getLong("startedAt")); assertFalse(session(store).has("pauseReason"))
            val good = StoreLocationAttempts.advance(store, partition, fix(at + 5, 10.0), at + 5, retry.ref)
            assertTrue(good.queued); assertEquals(listOf(completed(first.ref)), good.reports)
            assertEquals(operation, store.history().first().first)
        }
    }
    @Test fun pausedNoReadingExpiresAsFailedWithItsCauseAndNextVisitGetsANewAttempt() = runBlocking {
        val store = store()
        val first = StoreLocationAttempts.begin(store, "capture", null, null, at)
        StoreLocationAttempts.pause(store, at + 1, StoreLocationStart.LOCATION_OFF, first.ref!!)
        val expired = at + StoreLocationTag.WINDOW
        val end = StoreLocationAttempts.advance(store, partition, null, expired)
        assertEquals(listOf(failed(first.ref, "location_off")), end.reports)
        assertTrue(StoreLocationAttempts.advance(store, partition, null, expired + 1).reports.isEmpty())
        val retry = StoreLocationAttempts.begin(store, "capture", null, null, expired + 2)
        assertNotEquals(first.ref, retry.ref); assertFalse(session(store).has("best"))
        assertTrue(store.pending().isEmpty())
    }
    @Test fun lateServiceFailureOrFixCannotTouchAnotherAttemptAndHeldWorkStaysUnchanged() = runBlocking {
        val store = store()
        val first = StoreLocationAttempts.begin(store, "capture", null, null, at)
        StoreLocationAttempts.begin(store, null, "other-store", null, at + 1)
        val bytes = session(store).toString()
        assertEquals(StoreLocationAttempts.Update(), StoreLocationAttempts.pause(store, at + 2, StoreLocationStart.START_BLOCKED, first.ref!!))
        assertEquals(StoreLocationAttempts.Update(), StoreLocationAttempts.advance(store, partition, fix(at + 2, 10.0), at + 2, first.ref))
        assertEquals(bytes, session(store).toString()); assertTrue(store.pending().isEmpty())
        val ref = session(store).getString("attemptId")
        store.holdForReview()
        assertEquals(StoreLocationAttempts.Update(), StoreLocationAttempts.pause(store, at + 3, StoreLocationStart.PERMISSION_OFF, ref))
        assertEquals(bytes, session(store).toString())
    }
    @Test fun failedPausePersistenceDoesNotPublishAFailureOrLoseTheAttempt() = runBlocking {
        val store = store()
        val first = StoreLocationAttempts.begin(store, "capture", null, null, at)
        val bytes = session(store).toString()
        val failure = object : FieldStore by store {
            override suspend fun putLocalCache(entity: String, key: String, json: String, at: Long, keepPrefix: String) { error("Injected write failure") }
        }
        assertThrows(IllegalStateException::class.java) { runBlocking {
            StoreLocationAttempts.pause(failure, at + 1, StoreLocationStart.PROVIDER_ERROR, first.ref!!)
        } }
        assertEquals(bytes, session(store).toString())
        Unit
    }
    @Test fun failedPersistenceOrEnqueueCannotReturnAStartOrCompletionToPublish() = runBlocking {
        val store = store()
        val writeFailure = object : FieldStore by store {
            override suspend fun putLocalCache(entity: String, key: String, json: String, at: Long, keepPrefix: String) {
                error("injected write failure")
            }
        }
        assertThrows(IllegalStateException::class.java) { runBlocking {
            StoreLocationAttempts.begin(writeFailure, "capture", null, null, at)
        } }
        assertNull(store.localCache(StoreLocationTag.ENTITY, "session"))
        StoreLocationAttempts.begin(store, "capture", null, null, at)
        val bytes = session(store).toString()
        val queueFailure = object : FieldStore by store {
            override suspend fun enqueue(intent: IntentRow, now: Long) { error("injected queue failure") }
        }
        assertThrows(IllegalStateException::class.java) { runBlocking {
            StoreLocationAttempts.advance(queueFailure, partition, fix(accuracy = 10.0), at)
        } }
        assertEquals(bytes, session(store).toString()); assertTrue(store.pending().isEmpty())
        Unit
    }
}
