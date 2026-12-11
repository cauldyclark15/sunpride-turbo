package com.sunpride.field.census

import com.sunpride.field.ui.diagnosticvisit.LocationCapture
import com.sunpride.field.ui.diagnosticvisit.LocationFix
import com.sunpride.field.ui.diagnosticvisit.LocationPolicy
import com.sunpride.field.ui.diagnosticvisit.UnavailableReason
import com.sunpride.field.ui.diagnosticvisit.VisitLocation
import kotlinx.coroutines.*
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

/** Production capture/selection with simulated GPS streams, not a live satellite or device proof. */
class CustomerLocationCaptureTest {
    private val at = 1_800_000_000_000L
    private fun fix(accuracy: Double = 20.0, time: Long = at, provider: String = "gps", mock: Boolean = false) =
        LocationFix(10.3, 123.9, accuracy, time, provider, mock)
    private fun source(result: LocationCapture) = object : VisitLocation {
        override suspend fun fix(): JSONObject? = error("Visit capture must not be used")
        override suspend fun customerCapture() = result
    }
    private suspend fun capture(result: LocationCapture, old: JSONObject? = null) =
        CustomerLocation.capture(source(result), old) { at }

    @Test fun coldSatelliteReadingAfterTheVisitDeadlineCanStillTagTheCustomer() = runBlocking {
        assertEquals(15_000L, LocationPolicy.CAPTURE_BUDGET_MS)
        assertEquals(60_000L, CustomerLocation.CAPTURE_BUDGET_MS)
        var calls = 0
        val got = CustomerLocation.awaitFix({
            calls++
            if (calls == 1) fix(800.0) else {
                delay(LocationPolicy.CAPTURE_BUDGET_MS + 100)
                fix()
            }
        }, { at })
        assertEquals(fix(), got)
        assertEquals(2, calls)
    }

    @Test fun usableWeakReadingIsKeptWhenTheSearchWindowEnds() = runBlocking {
        var calls = 0
        val got = CustomerLocation.awaitFix({
            calls++
            if (calls == 1) fix(400.0) else awaitCancellation()
        }, { at }, budgetMs = 100)
        assertEquals(fix(400.0), got)
        val result = capture(LocationCapture.Captured(got!!))
        assertEquals("completed", result.status)
        assertNull(result.errorCode)
        assertEquals(400.0, result.fix!!.getDouble("accuracyMeters"), 0.0)
    }

    @Test fun noReadingIsUnfinishedTaggingNotARefusedSave() = runBlocking {
        val got = CustomerLocation.awaitFix({ awaitCancellation() }, { at }, budgetMs = 30)
        assertNull(got)
        val result = capture(LocationCapture.Unavailable(UnavailableReason.NO_FIX))
        assertNull(result.fix)
        assertEquals("abandoned", result.status)
        assertEquals("no_fix", result.errorCode) // the missing reading remains visible in telemetry
        assertTrue(result.note.contains("save this customer"))
        assertTrue(result.note.contains("while at the store"))
    }

    @Test fun earlierGoodReadingWinsOverMissingWeakerAndInvalidRetries() = runBlocking {
        val old = fix().toJson()
        for (result in listOf(LocationCapture.Unavailable(UnavailableReason.NO_FIX),
            LocationCapture.Captured(fix(200.0)), LocationCapture.Captured(fix(provider = "network")),
            LocationCapture.Captured(fix(mock = true)))) {
            val kept = capture(result, old)
            assertSame(old, kept.fix)
            assertEquals("completed", kept.status)
            assertNull(kept.errorCode)
        }
    }

    @Test fun nonNullMockNetworkStaleAndWeakReadingsAreNotSuccessfulTags() = runBlocking {
        for (reading in listOf(fix(mock = true), fix(provider = "network"), fix(provider = "fused"),
            fix(time = at - CustomerLocation.MAX_AGE_MS - 1), fix(501.0))) {
            val result = capture(LocationCapture.Captured(reading))
            assertNull(result.fix)
            assertEquals("failed", result.status)
            assertEquals("invalid_fix", result.errorCode)
        }
    }

    @Test fun permissionLocationOffAndUnexpectedFailuresStayActionableAndVisible() = runBlocking {
        for ((reason, code, instruction) in listOf(
            Triple(UnavailableReason.PERMISSION_DENIED, "permission_off", "Allow precise location"),
            Triple(UnavailableReason.LOCATION_OFF, "location_off", "Turn on the phone's Location"))) {
            val result = capture(LocationCapture.Unavailable(reason))
            assertEquals("failed", result.status)
            assertEquals(code, result.errorCode)
            assertTrue(result.note.startsWith(instruction))
        }
        val broken = object : VisitLocation {
            override suspend fun fix(): JSONObject? = throw IllegalStateException("simulated provider failure")
        }
        val result = CustomerLocation.capture(broken, null) { at }
        assertEquals("failed", result.status)
        assertEquals("capture_error", result.errorCode)
        assertFalse(result.note.contains("simulated"))
    }

    @Test fun cancelledSearchCannotReturnALateReadingOrAFalseFailure() = runBlocking {
        val started = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        var published = false
        val late = object : VisitLocation {
            override suspend fun fix(): JSONObject? {
                started.complete(Unit)
                // Deliberately ignores cancellation like a slow platform callback.
                withContext(NonCancellable) { release.await() }
                return this@CustomerLocationCaptureTest.fix().toJson()
            }
        }
        val search = launch { CustomerLocation.capture(late, null) { at }; published = true }
        started.await()
        search.cancel()
        release.complete(Unit)
        search.join()
        assertFalse(published)
        assertTrue(search.isCancelled)
    }

    @Test fun cancellingDirectGpsSearchPropagatesToItsOwner() = runBlocking {
        val started = CompletableDeferred<Unit>()
        var cleanedUp = false
        val search = async {
            try { CustomerLocation.awaitFix({ started.complete(Unit); awaitCancellation() }, { at }) }
            finally { cleanedUp = true }
        }
        started.await()
        search.cancelAndJoin()
        assertTrue(search.isCancelled)
        assertTrue(cleanedUp)
    }

    @Test fun noFixSaveAndLaterTagKeepTheOriginalCaptureImmutable() = runBlocking {
        val missing = capture(LocationCapture.Unavailable(UnavailableReason.NO_FIX))
        val payload = CustomerCapture.payload(java.util.UUID.randomUUID().toString(),
            CustomerCapture.Form(registeredName = "Sample store", firstName = "Ana"), null, at, missing.fix, null)
            .put("allowIncomplete", true)
        val partition = com.sunpride.field.storage.StoreScope("person", "phone", "scope")
        val original = CensusRules.intent(partition, payload, at)
        val bytes = original.serializedOperation
        val session = StoreLocationTag.forCapture(original, at)!!
        val later = fix(time = at + 60_000).toJson()
        assertTrue(StoreLocationTag.accept(session, later, at + 60_000))
        val tag = StoreLocationTag.intent(partition, session, later, at + 60_000)
        assertEquals(bytes, original.serializedOperation)
        assertTrue(JSONObject(bytes).getJSONObject("payload").isNull("location"))
        assertNotEquals(original.requestId, tag.requestId)
        assertEquals(original.requestId, JSONObject(tag.serializedOperation).getJSONArray("dependsOn").getString(0))
    }
}
