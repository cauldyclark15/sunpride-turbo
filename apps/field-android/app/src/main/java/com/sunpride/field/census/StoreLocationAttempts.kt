package com.sunpride.field.census

import com.sunpride.field.storage.FieldStore
import com.sunpride.field.storage.StoreScope
import com.sunpride.field.telemetry.Telemetry
import org.json.JSONObject

/** Run inside the caller's authorized store transaction; publish reports only AFTER it commits. */
object StoreLocationAttempts {
    data class Report(val ref: String, val step: String, val status: String, val errorCode: String? = null) {
        fun record() = Telemetry.process("location_tag", step, status, ref = ref, errorCode = errorCode)
    }
    data class Update(val ref: String? = null, val active: Boolean = false, val queued: Boolean = false,
        val reports: List<Report> = emptyList())

    private fun reference(session: JSONObject): String = session.optString("attemptId").ifEmpty {
        // Attempts saved by older apps used the customer identity. Close those with the ORIGINAL key.
        session.optString("captureId").ifEmpty { session.getString("outletId") }
    }
    private suspend fun read(store: FieldStore): JSONObject? = store.localCache(StoreLocationTag.ENTITY, "session")
        ?.takeUnless { it.tombstone }?.json?.let(::JSONObject)
    private suspend fun save(store: FieldStore, session: JSONObject, now: Long) {
        val json = session.toString()
        store.putLocalCache(StoreLocationTag.ENTITY, "session", json, now, "session")
        check(store.localCache(StoreLocationTag.ENTITY, "session")?.takeUnless { it.tombstone }?.json == json)
    }
    private fun report(session: JSONObject, result: StoreLocationTag.WindowReport?): List<Report> =
        result?.let { listOf(Report(reference(session), "window", it.status, it.errorCode)) }.orEmpty()
    private fun end(session: JSONObject, now: Long, reason: String): List<Report> {
        val interrupted = StoreLocationTag.active(session, now)
        if (interrupted) session.put("stopped", true)
        val result = StoreLocationTag.tick(session, null, now).report
        return report(session, if (interrupted && result?.status == "failed") result.copy(errorCode = reason) else result)
    }

    /** Single current GPS target, as before; never silently lose the previous target's outcome. */
    suspend fun replace(store: FieldStore, session: JSONObject, now: Long): Update {
        val reports = read(store)?.let { end(it, now, "replaced") }.orEmpty() +
            Report(reference(session), "start", "started")
        save(store, session, now)
        return Update(reference(session), StoreLocationTag.active(session, now), reports = reports)
    }
    suspend fun begin(store: FieldStore, captureId: String?, outletId: String?, initial: JSONObject?, now: Long): Update {
        check(store.isLeaseValid(now)) { "Refresh today's access before tagging." }
        val previous = read(store)
        val session = StoreLocationTag.retry(previous, captureId, outletId, initial, now)
        // Check GPS again resumes this attempt, not a new Start and not a new 15-minute window.
        return if (session === previous) {
            if (session.has("pauseReason")) {
                session.remove("pauseReason")
                save(store, session, now)
            }
            Update(reference(session), active = true)
        } else replace(store, session, now)
    }
    suspend fun advance(store: FieldStore, partition: StoreScope, fix: JSONObject?, now: Long, expectedRef: String? = null): Update {
        if (store.isHeld()) return Update()
        val session = read(store) ?: return Update()
        if (expectedRef != null && reference(session) != expectedRef) return Update()
        if (StoreLocationTag.active(session, now) && !store.isLeaseValid(now))
            return stop(store, now, "access_expired", reference(session))
        val before = session.toString()
        val tick = StoreLocationTag.tick(session, fix, now)
        if (tick.improved) store.enqueue(StoreLocationTag.intent(partition, session, requireNotNull(fix), now), now)
        if (session.toString() != before) save(store, session, now)
        return Update(reference(session), tick.active, tick.improved, report(session, tick.report))
    }
    /** Persist an actionable start refusal without destroying this attempt's deadline or best reading.
     * Passive startup checks must not repeatedly relaunch it; only an explicit at-store retry clears it. */
    suspend fun pause(store: FieldStore, now: Long, reason: StoreLocationStart, expectedRef: String): Update {
        require(reason != StoreLocationStart.STARTED)
        if (store.isHeld()) return Update()
        val session = read(store) ?: return Update()
        if (reference(session) != expectedRef || !StoreLocationTag.active(session, now)) return Update()
        if (!store.isLeaseValid(now)) return stop(store, now, "access_expired", expectedRef)
        if (session.optString("pauseReason") == reason.code) return Update(reference(session))
        session.put("pauseReason", reason.code)
        save(store, session, now)
        return Update(reference(session), reports = listOf(Report(reference(session), "start", "failed", reason.code)))
    }
    /** A refused service start must end only the attempt that requested it, not a later replacement. */
    suspend fun stop(store: FieldStore, now: Long, reason: String, expectedRef: String?): Update {
        if (store.isHeld()) return Update()
        val session = read(store) ?: return Update()
        if (reference(session) != expectedRef) return Update()
        val reports = end(session, now, reason)
        save(store, session, now)
        return Update(reference(session), reports = reports)
    }
}
