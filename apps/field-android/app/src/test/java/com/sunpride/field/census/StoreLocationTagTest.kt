package com.sunpride.field.census

import com.sunpride.field.storage.StoreScope
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class StoreLocationTagTest {
    private val at = 1_800_000_000_000L
    private fun fix(accuracy: Double = 70.0, lat: Double = 10.0, time: Long = at) = JSONObject()
        .put("latitude", lat).put("longitude", 123.0).put("accuracyMeters", accuracy)
        .put("fixTime", time).put("mockSignal", false).put("provider", "gps")
    @Test fun saveSessionComesFromQueuedBytesWithoutWaitingForAnotherReading() {
        val capture = "00000000-0000-4000-8000-000000000001"
        val scope = StoreScope("person", "phone", "scope")
        fun queued(location: JSONObject?, change: Boolean = false): com.sunpride.field.storage.IntentRow {
            val payload = JSONObject().put("captureId", capture).put("location", location)
            if (change) payload.put("kind", CensusRules.CHANGE)
            val wire = JSONObject().put("payload", payload).toString()
            return com.sunpride.field.storage.IntentRow(scope.account, scope.deviceId, scope.fingerprint,
                capture, capture, CensusRules.KIND, wire, at)
        }
        val noFix = queued(null)
        val bytes = noFix.serializedOperation
        val restored = JSONObject(StoreLocationTag.forCapture(noFix, at)!!.toString())
        assertEquals(capture, restored.getString("captureId"))
        assertTrue(StoreLocationTag.active(restored, at + 1))
        assertNull(restored.optJSONObject("best"))
        assertEquals(bytes, noFix.serializedOperation)
        assertEquals(70.0, StoreLocationTag.forCapture(queued(fix()), at)!!.getJSONObject("best").getDouble("accuracyMeters"), 0.0)
        assertNull(StoreLocationTag.forCapture(queued(fix(), change = true), at))
    }
    @Test fun missingReadingIsNotARequiredSaveFieldAndSessionSurvivesSerialization() {
        val s = StoreLocationTag.start("00000000-0000-4000-8000-000000000001", null, null, at)
        assertNull(s.optJSONObject("best"))
        assertTrue(StoreLocationTag.active(JSONObject(s.toString()), at + 60_000))
        assertFalse(StoreLocationTag.active(s, at + StoreLocationTag.WINDOW))
        assertFalse(StoreLocationTag.accept(s, fix(time = at + StoreLocationTag.WINDOW), at + StoreLocationTag.WINDOW))
    }
    @Test fun retainsOnlyBetterGenuineGpsAndStopsAtGoodFix() {
        val s = StoreLocationTag.start(null, "00000000-0000-4000-8000-000000000001", null, at)
        assertFalse(StoreLocationTag.accept(s, fix().put("provider", "network"), at))
        assertFalse(StoreLocationTag.accept(s, fix().put("mockSignal", true), at))
        assertFalse(StoreLocationTag.accept(s, fix(time = at - 120_001), at))
        assertTrue(StoreLocationTag.accept(s, fix(), at))
        assertFalse(StoreLocationTag.accept(s, fix(100.0), at))
        assertTrue(StoreLocationTag.accept(s, fix(30.0), at))
        assertTrue(StoreLocationTag.accept(s, fix(10.0), at))
        assertEquals(10.0, s.getJSONObject("best").getDouble("accuracyMeters"), 0.0)
        assertFalse(StoreLocationTag.active(s, at + 1))
    }
    @Test fun restoredNetworkOrFusedReadingIsNeverSavedAsGps() {
        val gps = fix(80.0)
        for (provider in listOf("network", "fused")) {
            val old = fix(5.0).put("provider", provider)
            assertFalse(CustomerLocation.usable(old, at))
            assertNull(CustomerLocation.best(old, null, at))
            assertSame(gps, CustomerLocation.best(old, gps, at))
            val session = StoreLocationTag.start("capture", null, old, at)
            assertNull(session.optJSONObject("anchor"))
            assertNull(session.optJSONObject("best"))
        }
    }
    @Test fun leavingStoreOrDrivingStopsWithoutAttachingWrongPoint() {
        val s = StoreLocationTag.start(null, "store", fix(), at)
        assertFalse(StoreLocationTag.accept(s, fix(20.0, 10.01), at))
        assertTrue(s.getBoolean("stopped"))
        val moving = StoreLocationTag.start(null, "store", null, at)
        assertFalse(StoreLocationTag.accept(moving, fix().put("speedMetersPerSecond", 9), at))
        assertTrue(moving.getBoolean("stopped"))
    }
    @Test fun automaticNoFixTimeoutIsAFailedAttemptNotUserAbandonmentAndReportsOnlyOnce() {
        val s = StoreLocationTag.start("capture", null, null, at)
        assertEquals(StoreLocationTag.Status.WAITING, StoreLocationTag.status(s, "capture", null, at))
        val waiting = StoreLocationTag.tick(s, null, at + StoreLocationTag.WINDOW - 1)
        assertTrue(waiting.active); assertFalse(waiting.improved); assertNull(waiting.report)
        val timeout = StoreLocationTag.tick(s, null, at + StoreLocationTag.WINDOW)
        assertFalse(timeout.active); assertFalse(timeout.improved)
        assertEquals(StoreLocationTag.WindowReport("failed", "no_fix"), timeout.report)
        val restored = JSONObject(s.toString())
        assertNull(StoreLocationTag.tick(restored, null, at + StoreLocationTag.WINDOW + 1).report)
        assertEquals(StoreLocationTag.Status.TIMED_OUT, StoreLocationTag.status(restored, "capture", null, at + StoreLocationTag.WINDOW))
        assertFalse(restored.has("best")); assertFalse(restored.has("anchor"))
    }
    @Test fun nextVisitRetryStartsAFreshBoundedWindowForTheSameSavedCustomer() {
        val expired = StoreLocationTag.start("capture", null, null, at)
        StoreLocationTag.tick(expired, null, at + StoreLocationTag.WINDOW)
        val nextVisit = at + 86_400_000
        val retry = StoreLocationTag.retry(JSONObject(expired.toString()), "capture", null, null, nextVisit)
        assertEquals("capture", retry.getString("captureId"))
        assertEquals(nextVisit, retry.getLong("startedAt"))
        assertFalse(retry.has("telemetryReported"))
        assertFalse(StoreLocationTag.tick(retry, fix(time = at), nextVisit).improved)
        val good = StoreLocationTag.tick(retry, fix(10.0, time = nextVisit), nextVisit)
        assertTrue(good.improved); assertFalse(good.active)
        assertEquals(StoreLocationTag.WindowReport("completed", null), good.report)
        assertEquals(StoreLocationTag.Status.KEPT, StoreLocationTag.status(JSONObject(retry.toString()), "capture", null, nextVisit))
        assertNull(StoreLocationTag.tick(retry, fix(5.0, time = nextVisit), nextVisit).report)
    }
    @Test fun repeatedChecksCannotResetTheTimerOrLoseTheBestReading() {
        val s = StoreLocationTag.start(null, "store", null, at)
        val tick = StoreLocationTag.tick(s, fix(70.0), at)
        assertTrue(tick.improved); assertTrue(tick.active); assertNull(tick.report)
        assertEquals(StoreLocationTag.Status.IMPROVING, StoreLocationTag.status(s, null, "store", at))
        val retry = StoreLocationTag.retry(JSONObject(s.toString()), null, "store", null, at + 60_000)
        assertEquals(at, retry.getLong("startedAt"))
        assertEquals(70.0, retry.getJSONObject("best").getDouble("accuracyMeters"), 0.0)
        val end = StoreLocationTag.tick(retry, null, at + StoreLocationTag.WINDOW)
        assertEquals(StoreLocationTag.WindowReport("completed", null), end.report)
        assertEquals(StoreLocationTag.Status.KEPT, StoreLocationTag.status(retry, null, "store", at + StoreLocationTag.WINDOW))
    }
    @Test fun statusNeverLeaksAnotherCustomersAttemptOrInventsAReading() {
        val s = StoreLocationTag.start("capture", null, fix(), at)
        assertEquals(StoreLocationTag.Status.MISSING, StoreLocationTag.status(s, "other", null, at))
        assertEquals(StoreLocationTag.Status.MISSING, StoreLocationTag.status(s, null, "capture", at))
        assertEquals(StoreLocationTag.Status.MISSING, StoreLocationTag.status(s, null, null, at))
        assertEquals(StoreLocationTag.Status.MISSING, StoreLocationTag.status(null, "capture", null, at))
        val other = StoreLocationTag.retry(s, null, "other-store", null, at + 1)
        assertFalse(other.has("best")); assertFalse(other.has("captureId"))
        assertEquals("other-store", other.getString("outletId"))
    }
    @Test fun departureWithoutAnyReadingStaysRetryableWithoutAFalseSuccess() {
        val s = StoreLocationTag.start(null, "store", null, at)
        val departure = StoreLocationTag.tick(s, fix().put("speedMetersPerSecond", 9), at)
        assertFalse(departure.improved); assertFalse(departure.active)
        assertEquals(StoreLocationTag.WindowReport("failed", "no_fix"), departure.report)
        assertEquals(StoreLocationTag.Status.STOPPED, StoreLocationTag.status(JSONObject(s.toString()), null, "store", at))
        assertFalse(s.has("best"))
        assertTrue(StoreLocationTag.active(StoreLocationTag.retry(s, null, "store", null, at + 1), at + 1))
    }
    @Test fun terminalWindowNeverQueuesStaleMockNetworkOrLateReadings() {
        for (invalid in listOf(fix().put("mockSignal", true), fix().put("provider", "network"),
            fix(time = at - 120_001), fix(501.0))) {
            val s = StoreLocationTag.start("capture", null, null, at)
            assertFalse(StoreLocationTag.tick(s, invalid, at).improved)
            assertFalse(s.has("best"))
        }
        val expired = StoreLocationTag.start("capture", null, null, at)
        assertFalse(StoreLocationTag.tick(expired, fix(10.0, time = at + StoreLocationTag.WINDOW), at + StoreLocationTag.WINDOW).improved)
        assertFalse(expired.has("best"))
    }
    @Test fun laterEvidenceHasItsOwnImmutableIdAndOriginalCaptureDependency() {
        val capture = "00000000-0000-4000-8000-000000000001"
        val s = StoreLocationTag.start(capture, null, null, at)
        val intent = StoreLocationTag.intent(StoreScope("person", "phone", "scope"), s, fix(), at)
        val op = JSONObject(intent.serializedOperation)
        assertEquals(StoreLocationTag.KIND, op.getString("kind"))
        assertNotEquals(capture, intent.requestId)
        assertEquals(capture, op.getJSONArray("dependsOn").getString(0))
        assertEquals(capture, op.getJSONObject("payload").getString("captureId"))
        assertFalse(op.getJSONObject("payload").has("outletId"))
    }
}
