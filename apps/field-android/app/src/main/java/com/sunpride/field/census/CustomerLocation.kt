package com.sunpride.field.census

import com.sunpride.field.ui.diagnosticvisit.FixSelector
import com.sunpride.field.ui.diagnosticvisit.LocationCapture
import com.sunpride.field.ui.diagnosticvisit.LocationFix
import com.sunpride.field.ui.diagnosticvisit.LocationPolicy
import com.sunpride.field.ui.diagnosticvisit.UnavailableReason
import com.sunpride.field.ui.diagnosticvisit.VisitLocation
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import org.json.JSONObject

/** Customer Add/Edit location is best effort. Visit location rules are unchanged. */
object CustomerLocation {
    // A satellite cold start without mobile data can outlast the short visit capture budget.
    const val CAPTURE_BUDGET_MS = 60_000L
    const val MAX_ACCURACY_METERS = 500.0
    const val MAX_AGE_MS = 30 * 60_000L
    private const val CLOCK_DRIFT_MS = 120_000L

    fun usable(fix: JSONObject?, at: Long): Boolean {
        if (fix == null) return false
        val latitude = fix.optDouble("latitude", Double.NaN)
        val longitude = fix.optDouble("longitude", Double.NaN)
        val accuracy = fix.optDouble("accuracyMeters", Double.NaN)
        val time = fix.optLong("fixTime", 0)
        return latitude.isFinite() && latitude in -90.0..90.0 && longitude.isFinite() && longitude in -180.0..180.0 &&
            accuracy.isFinite() && accuracy > 0 && accuracy <= MAX_ACCURACY_METERS && time > 0 &&
            time <= at + CLOCK_DRIFT_MS && time >= at - MAX_AGE_MS && fix.opt("mockSignal") == false &&
            fix.optString("provider") == "gps"
    }

    /** Never lose an earlier good reading when a retry fails or returns a weaker reading. */
    fun best(current: JSONObject?, candidate: JSONObject?, at: Long): JSONObject? {
        val old = current?.takeIf { usable(it, at) }
        val next = candidate?.takeIf { usable(it, at) } ?: return old
        if (old == null) return next
        val accuracy = next.getDouble("accuracyMeters").compareTo(old.getDouble("accuracyMeters"))
        return if (accuracy < 0 || (accuracy == 0 && next.getLong("fixTime") > old.getLong("fixTime"))) next else old
    }

    /** Consume the direct GPS stream for longer than a visit, keeping usable weak readings.
     * The Android owner registers/removes the listener; cancellation always propagates. */
    internal suspend fun awaitFix(next: suspend () -> LocationFix?, clock: () -> Long = System::currentTimeMillis,
        budgetMs: Long = CAPTURE_BUDGET_MS): LocationFix? {
        var kept: LocationFix? = null
        kotlinx.coroutines.withTimeoutOrNull(budgetMs) {
            while (true) {
                val candidate = next() ?: continue
                val now = clock()
                if (candidate.mockSignal && now - candidate.fixTime in 0..LocationPolicy.MAX_FIX_AGE_MS) {
                    kept = candidate
                    break
                }
                kept = best(kept?.toJson(), candidate.toJson(), now)?.let { LocationFix.fromJson(it) }
                if (kept?.let { FixSelector.reliable(it, now, 50.0) } == true) break
            }
        }
        return kept
    }

    data class Attempt(val fix: JSONObject?, val status: String, val errorCode: String?, val note: String) {
        fun record() = com.sunpride.field.telemetry.Telemetry.process("location_tag", "capture", status, errorCode = errorCode)
    }

    /** A missing satellite reading is unfinished tagging, not a refused customer save.
     * Judge success from the usable reading kept, never just a non-null provider response. */
    suspend fun capture(location: VisitLocation, current: JSONObject?, clock: () -> Long = System::currentTimeMillis): Attempt {
        val result = try { location.customerCapture() }
            catch (e: CancellationException) { throw e }
            catch (_: Exception) {
                currentCoroutineContext().ensureActive()
                return Attempt(best(current, null, clock()), "failed", "capture_error",
                    "Location unavailable. Try outside or save for later.")
            }
        currentCoroutineContext().ensureActive()
        val kept = best(current, result.wire, clock())
        if (kept != null) return Attempt(kept, "completed", null, KEPT)
        return when (result) {
            is LocationCapture.Captured -> Attempt(null, "failed", "invalid_fix",
                "Location unclear. Try outside or save for later.")
            is LocationCapture.Unavailable -> when (result.reason) {
                UnavailableReason.NO_FIX -> Attempt(null, "abandoned", "no_fix", UNCONFIRMED)
                UnavailableReason.PERMISSION_DENIED -> Attempt(null, "failed", "permission_off",
                    "Location denied. Allow precise location in Settings, then retry.")
                UnavailableReason.LOCATION_OFF -> Attempt(null, "failed", "location_off",
                    "Location off. Turn on Location, then retry.")
            }
        }
    }

    const val SEARCHING = "Finding location · up to 1 minute"
    const val KEPT = "Location saved"
    const val UNCONFIRMED = "Location missing. Try outside or save for later."
}
