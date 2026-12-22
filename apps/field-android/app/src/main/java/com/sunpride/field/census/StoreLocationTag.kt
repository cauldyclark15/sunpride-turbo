package com.sunpride.field.census

import com.sunpride.field.storage.IntentRow
import com.sunpride.field.storage.StoreScope
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/** SP-0251: bounded, encrypted session; later readings are separate immutable operations. */
object StoreLocationTag {
    const val KIND = "store.location"
    const val ENTITY = "local.store-location"
    const val WINDOW = 15 * 60_000L
    const val TIP = "Go outside or near the door; GPS works without signal but needs a clear sky."
    const val MISSING = "Location not tagged yet"
    /** Built from the queued bytes in the same transaction as Save, not from a later screen callback. */
    fun forCapture(intent: IntentRow, now: Long): JSONObject? {
        require(intent.kind == CensusRules.KIND)
        val payload = JSONObject(intent.serializedOperation).getJSONObject("payload")
        if (CensusRules.isChange(payload)) return null
        return start(payload.getString("captureId"), null, payload.optJSONObject("location"), now)
    }
    fun start(captureId: String?, outletId: String?, initial: JSONObject?, now: Long): JSONObject {
        require((captureId == null) != (outletId == null))
        val s = JSONObject().put("attemptId", UUID.randomUUID().toString())
            .put("startedAt", now).put("captureId", captureId).put("outletId", outletId)
        initial?.takeIf { fresh(it, now) }?.let { s.put("anchor", it).put("best", it) }
        return s
    }
    fun fresh(fix: JSONObject, now: Long): Boolean = CustomerLocation.usable(fix, now) &&
        fix.optString("provider") == "gps" && kotlin.math.abs(now - fix.optLong("fixTime")) <= 120_000
    fun active(s: JSONObject, now: Long) = !s.optBoolean("stopped") && now >= s.getLong("startedAt") && now - s.getLong("startedAt") < WINDOW

    enum class Status(val message: String, val retry: Boolean = true) {
        MISSING(StoreLocationTag.MISSING),
        WAITING("Trying GPS for up to 15 minutes. Stay at this store; you can leave this screen.", false),
        IMPROVING("A location reading is saved on this phone. Still trying for a better reading while you stay at this store.", false),
        KEPT("A location reading is kept on this phone. Check sync status to see whether it has sent. The office still needs to check the pin."),
        TIMED_OUT("No GPS reading found this time. Your customer is still saved. Try again outside or near the door while at this store, or tag it on your next visit."),
        STOPPED("Tagging stopped. Your customer is still saved. Try again only when you are back at this store."),
        PERMISSION_OFF("Your customer is saved. Allow precise location in app settings, then tag it while at this store."),
        LOCATION_OFF("Your customer is saved. Turn on phone Location, then tag it while at this store."),
        START_BLOCKED("Your customer is saved. Keep Sunpride open and tap Tag location now while at this store."),
        PROVIDER_ERROR("Your customer is saved. Location could not start. Try again outside while at this store, or on your next visit.")
    }
    /** Only show the current account's attempt for this exact customer, including after reopening offline. */
    fun status(s: JSONObject?, captureId: String?, outletId: String?, now: Long): Status {
        if (s == null || (captureId == null) == (outletId == null) ||
            s.optString("captureId").takeIf { it.isNotBlank() } != captureId ||
            s.optString("outletId").takeIf { it.isNotBlank() } != outletId) return Status.MISSING
        return when {
            s.has("pauseReason") -> when (StoreLocationStart.fromCode(s.getString("pauseReason"))) {
                StoreLocationStart.PERMISSION_OFF -> Status.PERMISSION_OFF
                StoreLocationStart.LOCATION_OFF -> Status.LOCATION_OFF
                StoreLocationStart.START_BLOCKED -> Status.START_BLOCKED
                else -> Status.PROVIDER_ERROR
            }
            active(s, now) -> if (s.has("best")) Status.IMPROVING else Status.WAITING
            s.has("best") -> Status.KEPT
            s.optBoolean("stopped") -> Status.STOPPED
            else -> Status.TIMED_OUT
        }
    }
    /** A repeated tap must not extend the window or discard a reading already kept. */
    fun retry(previous: JSONObject?, captureId: String?, outletId: String?, initial: JSONObject?, now: Long): JSONObject =
        if (previous != null && status(previous, captureId, outletId, now) != Status.MISSING && active(previous, now)) previous
        else start(captureId, outletId, initial, now)

    data class WindowReport(val status: String, val errorCode: String?)
    data class Tick(val active: Boolean, val improved: Boolean, val report: WindowReport?)
    /** Call inside the encrypted transaction that also queues any accepted reading. */
    fun tick(s: JSONObject, fix: JSONObject?, now: Long): Tick {
        val improved = !s.has("pauseReason") && fix != null && accept(s, fix, now)
        val active = active(s, now)
        val report = if (!active && !s.optBoolean("telemetryReported")) {
            s.put("telemetryReported", true)
            // An automatic timeout is a failed GPS attempt, not evidence that the person gave up.
            if (s.has("best")) WindowReport("completed", null)
            else WindowReport("failed", s.optString("pauseReason").ifEmpty { "no_fix" })
        } else null
        return Tick(active && !s.has("pauseReason"), improved, report)
    }
    /** Never tag from a moving vehicle or after leaving the first measured store neighbourhood. */
    fun accept(s: JSONObject, fix: JSONObject, now: Long): Boolean {
        if (s.has("pauseReason") || !active(s, now) || !fresh(fix, now) || fix.getLong("fixTime") < s.getLong("startedAt") - 10_000) return false
        val anchor = s.optJSONObject("anchor")
        val moved = anchor?.let { DuplicateRules.distanceMeters(it.getDouble("latitude"), it.getDouble("longitude"),
            fix.getDouble("latitude"), fix.getDouble("longitude")) } ?: 0.0
        if (fix.optDouble("speedMetersPerSecond", 0.0) > 2.5 || moved > 150) { s.put("stopped", true); return false }
        if (anchor == null) s.put("anchor", JSONObject(fix.toString()))
        val old = s.optJSONObject("best")
        if (old != null && fix.getDouble("accuracyMeters") >= old.getDouble("accuracyMeters")) return false
        s.put("best", JSONObject(fix.toString()))
        if (fix.getDouble("accuracyMeters") <= 15) s.put("stopped", true)
        return true
    }
    fun intent(scope: StoreScope, session: JSONObject, fix: JSONObject, now: Long): IntentRow {
        require(fresh(fix, now))
        val id = UUID.randomUUID().toString()
        val p = JSONObject().put("deviceTime", now).put("location", JSONObject(fix.toString()))
        session.optString("captureId").takeIf { it.isNotBlank() }?.let { p.put("captureId", it) }
        session.optString("outletId").takeIf { it.isNotBlank() }?.let { p.put("outletId", it) }
        val op = JSONObject().put("clientRequestId", id).put("kind", KIND).put("payload", p)
            .put("dependsOn", JSONArray().also { a -> p.optString("captureId").takeIf { it.isNotBlank() }?.let { a.put(it) } })
        return IntentRow(scope.account, scope.deviceId, scope.fingerprint, id, id, KIND, op.toString(), now)
    }
}
