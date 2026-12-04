package com.sunpride.van.telemetry

import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean

/** Small durable key/value state (install id, last session, last exit read). SharedPreferences in the app, a map in tests. */
interface TelemetryState {
    fun get(key: String): String?
    fun put(key: String, value: String)
    /** Written before it returns: used on the crash path, where the process dies right after. */
    fun putNow(key: String, value: String)
}

/**
 * SP-0278: the telemetry brain, free of Android so it runs in plain JVM tests. It owns the install and session ids, the
 * session lifecycle (launch, resume after 30 minutes away, update, after crash, after kill), screen views and dwell time,
 * the form and process trackers, and the bounded queue every event goes into.
 *
 * Nothing here throws to its caller: capture is best effort and must never break or slow the app.
 */
class TelemetryCore(
    private val queue: EventQueue,
    private val state: TelemetryState,
    private val appVersion: String,
    private val versionCode: Int,
    private val clock: () -> Long = System::currentTimeMillis,
    private val newId: () -> String = { UUID.randomUUID().toString() },
    /** Runs a task off the caller's thread (a single worker thread in the app, immediately in tests). */
    private val io: (Runnable) -> Unit = { it.run() },
    /** Told that events are waiting: the app schedules an upload. */
    private val onQueued: (urgent: Boolean) -> Unit = {},
    /** True while the phone has no network: a save then is `queued_offline` (kept on the phone, sent later). */
    private val offline: () -> Boolean = { false },
) {
    val installId: String = state.get(INSTALL_ID)?.takeIf { it.isNotBlank() } ?: newId().also { state.put(INSTALL_ID, it) }

    @Volatile var sessionId: String = newId(); private set
    @Volatile var currentScreen: String? = null; private set
    private var sessionStartedAt = clock()
    private var fgSince: Long? = clock()
    private var dwellAccum = 0L
    private var backgroundedAt: Long? = null
    private var started = false
    private val sessionLock = Any()
    private val persistQueued = AtomicBoolean(false)
    private val throttles = HashMap<String, ArrayDeque<Long>>()
    private val recentSignatures = HashMap<String, Long>()
    private var lastSyncHealthAt = 0L
    private var lastSyncDoneAt = 0L

    val forms = FormTracker(clock, { TelemetryIds.FORMS[it].orEmpty() }, { type, props, at -> event(type, props, at = at) }, ::persistSoon,
        resultFor = { result -> if (result == FormResult.SUCCESS && offline()) FormResult.QUEUED_OFFLINE else result })
    val processes = ProcessTracker({ props, at -> event("process", props, at = at) }, ::persistSoon)

    /**
     * Called once per process. Reads what the previous run left behind: if it never ended cleanly its forms and processes are
     * reported abandoned and its session is ended at the last moment it was seen, with the screen it stopped on. Then a new session starts.
     */
    fun start() = guard {
        synchronized(sessionLock) {
            if (started) return@guard
            started = true
            val previous = readSession()
            val reason = when {
                previous == null -> "launch"
                previous.optInt("version", versionCode) != versionCode -> "update"
                previous.optBoolean("crashed") -> "after_crash"
                !previous.optBoolean("ended") -> "after_kill"
                else -> "launch"
            }
            if (previous != null && !previous.optBoolean("ended")) closePrevious(previous, updating = reason == "update")
            if (previous != null && reason == "update") {
                event("process", ProcessTracker.props("app_update", "installed", TelemetryIds.COMPLETED, null, null))
            }
            beginSession(reason)
        }
    }

    private fun closePrevious(previous: JSONObject, updating: Boolean) {
        val sid = previous.optString("sid").takeIf { it.isNotBlank() } ?: return
        val last = previous.optLong("lastActive", clock())
        val screen = previous.optString("screen").takeIf { it.isNotBlank() }
        val version = previous.optString("appVersion").takeIf { it.isNotBlank() } ?: appVersion
        val build = previous.optInt("version", versionCode)
        val forms = previous.optJSONArray("forms") ?: JSONArray()
        for (i in 0 until forms.length()) {
            val f = forms.getJSONObject(i)
            val filled = f.optJSONArray("filled") ?: JSONArray()
            val names = (0 until filled.length()).map { filled.getString(it) }
            val form = f.getString("form")
            event("form_abandon", JSONObject().put("form", form).put("filled_fields", JSONArray(names))
                .put("missing_required", JSONArray(TelemetryIds.FORMS[form].orEmpty().filter { it !in names }))
                .put("last_field", if (f.isNull("last")) JSONObject.NULL else f.getString("last"))
                .put("duration_ms", (last - f.optLong("started", last)).coerceAtLeast(0)).put("reason", AbandonReason.SESSION_END),
                screen = screen, sid = sid, at = last, ver = version, buildCode = build)
        }
        val procs = previous.optJSONArray("procs") ?: JSONArray()
        for (i in 0 until procs.length()) {
            val p = procs.getJSONObject(i)
            // An update that was asked for and has now happened is completed (below), not abandoned.
            if (updating && p.getString("process") == "app_update") continue
            event("process", ProcessTracker.props(p.getString("process"), p.getString("step"), TelemetryIds.ABANDONED,
                if (p.isNull("ref")) null else p.getString("ref"), null), screen = screen, sid = sid, at = last, ver = version, buildCode = build)
        }
        event("session_end", JSONObject().put("duration_ms", (last - previous.optLong("started", last)).coerceAtLeast(0))
            .put("last_screen", screen ?: JSONObject.NULL), screen = screen, sid = sid, at = last, ver = version, buildCode = build)
    }

    private fun beginSession(reason: String) {
        sessionId = newId(); sessionStartedAt = clock(); dwellAccum = 0; fgSince = clock(); backgroundedAt = null
        event("session_start", JSONObject().put("reason", reason), screen = null)
        persistSoon()
    }

    // ---------------------------------------------------------------- foreground / background

    /** The app came to the front. Away for more than 30 minutes = the old session ended and a new one begins; more than 10 = open forms are abandoned. */
    fun foreground() = guard {
        synchronized(sessionLock) {
            val away = backgroundedAt ?: run { if (fgSince == null) fgSince = clock(); return@guard }
            val now = clock()
            backgroundedAt = null
            fgSince = now
            val gap = now - away
            if (gap > SESSION_TIMEOUT_MS) {
                endSession(away)
                val screen = currentScreen
                beginSession("resume")
                // The seller is still looking at the screen they left, so the new session starts there.
                if (screen != null) event("screen_view", JSONObject().put("screen", screen).put("from_screen", JSONObject.NULL), screen = screen)
                persistSoon()
            } else if (gap > FORM_BACKGROUND_MS) {
                forms.abandonAll(AbandonReason.BACKGROUND, away)
            }
            onQueued(false)
        }
    }

    fun background() = guard {
        synchronized(sessionLock) {
            val now = clock()
            fgSince?.let { dwellAccum += now - it }
            fgSince = null
            backgroundedAt = now
            persistNow()
            onQueued(true)
        }
    }

    /** Ends the session as of [at]: open forms and processes abandoned, the screen left, `session_end` with the stopping point. */
    private fun endSession(at: Long) {
        forms.abandonAll(AbandonReason.SESSION_END, at)
        processes.abandonOpen(at)
        val screen = currentScreen
        if (screen != null) event("screen_leave", JSONObject().put("screen", screen).put("dwell_ms", dwellAccum), screen = screen, at = at)
        event("session_end", JSONObject().put("duration_ms", (at - sessionStartedAt).coerceAtLeast(0))
            .put("last_screen", screen ?: JSONObject.NULL), screen = screen, at = at)
    }

    // ---------------------------------------------------------------- screens

    /** The screen on show changed. [route] is a template with no ids. Same screen again does nothing. */
    fun screen(route: String) = guard {
        synchronized(sessionLock) {
            val previous = currentScreen
            if (route == previous) return@guard
            val now = clock()
            if (previous != null) {
                val dwell = dwellAccum + (fgSince?.let { now - it } ?: 0L)
                event("screen_leave", JSONObject().put("screen", previous).put("dwell_ms", dwell), screen = previous)
            }
            currentScreen = route
            dwellAccum = 0; if (fgSince != null) fgSince = now
            event("screen_view", JSONObject().put("screen", route).put("from_screen", previous ?: JSONObject.NULL), screen = route)
            persistSoon()
        }
    }

    // ---------------------------------------------------------------- errors and signals

    /** A caught error. [kind] is one of the contract kinds. Same signature again within a minute is dropped. */
    fun error(kind: String, error: Throwable?, message: String? = null, status: Int? = null, endpoint: String? = null, fatal: Boolean = false) = guard {
        val type = error?.javaClass?.name ?: "Unknown"
        val signature = if (error != null) ErrorInfo.signature(type, error.stackTrace.toList())
            else ErrorInfo.sha256Hex(ErrorInfo.APP + kind + (endpoint ?: message.orEmpty())).take(16)
        if (!allow("error", 30) || repeated(signature)) return@guard
        val props = JSONObject().put("kind", kind).put("message", ErrorInfo.message(message ?: error?.message))
            .put("error_type", type).put("signature", signature).put("frames", JSONArray(error?.let(ErrorInfo::frames) ?: emptyList<String>()))
            .put("fatal", fatal)
        if (status != null) props.put("http_status", status)
        if (endpoint != null) props.put("endpoint", endpoint)
        event("error", props)
    }

    /** A failed (>= 400 or no network) or slow (> 3000 ms) API call. Fast successful calls are never reported. */
    fun apiCall(endpoint: String, method: String, status: Int, durationMs: Long, offline: Boolean) = guard {
        if (!offline && status in 1..399 && durationMs <= SLOW_CALL_MS) return@guard
        if (!allow("api_call", 40)) return@guard
        event("api_call", JSONObject().put("endpoint", endpoint).put("method", method).put("status", status)
            .put("duration_ms", durationMs).put("offline", offline))
    }

    fun permission(name: String, result: String) = guard { event("permission", JSONObject().put("name", name).put("result", result)) }

    fun connectivity(online: Boolean, offlineForS: Long?) = guard {
        event("connectivity", JSONObject().put("state", if (online) "online" else "offline").apply { if (offlineForS != null) put("offline_for_s", offlineForS) })
    }

    fun perf(metric: String, value: Long) = guard { event("perf", JSONObject().put("metric", metric).put("value", value)) }

    /** After a sync run; at most one in 15 minutes. */
    fun syncHealth(pending: Int, oldestPendingAgeS: Long, failed: Int, held: Int, result: String) = guard {
        val now = clock()
        if (now - lastSyncHealthAt < SYNC_HEALTH_EVERY_MS && lastSyncHealthAt != 0L) return@guard
        lastSyncHealthAt = now
        event("sync_health", JSONObject().put("pending", pending).put("oldest_pending_age_s", oldestPendingAgeS)
            .put("failed", failed).put("held", held).put("result", result))
    }

    fun syncHealthDue(): Boolean = lastSyncHealthAt == 0L || clock() - lastSyncHealthAt >= SYNC_HEALTH_EVERY_MS

    /** A completed sync is noted at most every 5 minutes (a quiet background cycle is not news); a failed one always. */
    fun syncProcess(failedCode: String?) = guard {
        val now = clock()
        if (failedCode == null) {
            if (lastSyncDoneAt != 0L && now - lastSyncDoneAt < SYNC_DONE_EVERY_MS) return@guard
            lastSyncDoneAt = now
            processes.step("sync", "run", TelemetryIds.COMPLETED)
        } else processes.step("sync", "run", TelemetryIds.FAILED, errorCode = failedCode)
    }

    /**
     * An uncaught exception. Written to the queue before this returns (the process is about to die) and the session is marked
     * crashed so the next launch reports `after_crash`.
     */
    fun crash(thread: String, error: Throwable, uptimeMs: Long) {
        try {
            val type = error.javaClass.name
            val props = JSONObject().put("signature", ErrorInfo.signature(type, error.stackTrace.toList())).put("error_type", type)
                .put("message", ErrorInfo.message(error.message)).put("frames", JSONArray(ErrorInfo.frames(error)))
                .put("thread", thread.take(60)).put("uptime_ms", uptimeMs).put("screen", currentScreen ?: JSONObject.NULL)
            queue.append(make("crash", props, currentScreen, sessionId, clock(), appVersion, versionCode))
            readSession()?.let { state.putNow(SESSION, it.put("crashed", true).put("lastActive", clock()).toString()) }
        } catch (_: Throwable) { }
    }

    /** `app_exit` rows for exits since the last read (API 30+ on the phone). */
    fun appExit(reason: String, description: String?, importance: Int, exitAt: Long, pssKb: Long, rssKb: Long) = guard {
        event("app_exit", JSONObject().put("reason", reason).put("description", ErrorInfo.message(description))
            .put("importance", importance).put("exit_ts", java.time.Instant.ofEpochMilli(exitAt).toString())
            .put("pss_kb", pssKb).put("rss_kb", rssKb))
    }

    fun lastExitRead(): Long = state.get(EXIT_READ)?.toLongOrNull() ?: 0L
    fun setLastExitRead(at: Long) = state.put(EXIT_READ, at.toString())

    // ---------------------------------------------------------------- plumbing

    /** Builds one event on the caller's thread and hands the write to the IO thread. */
    fun event(type: String, props: JSONObject, screen: String? = currentScreen, sid: String = sessionId, at: Long? = null,
              ver: String = appVersion, buildCode: Int = versionCode) = guard {
        val built = make(type, props, screen, sid, at ?: clock(), ver, buildCode)
        io(Runnable { if (queue.append(built)) onQueued(false) })
    }

    private fun make(type: String, props: JSONObject, screen: String?, sid: String, at: Long, ver: String, buildCode: Int): JSONObject =
        JSONObject().put("id", newId()).put("t", at).put("type", type).put("screen", screen ?: JSONObject.NULL)
            .put("props", props).put("sid", sid).put("ver", ver).put("build", buildCode.toString())

    private fun allow(key: String, perMinute: Int): Boolean = synchronized(throttles) {
        val now = clock()
        val times = throttles.getOrPut(key) { ArrayDeque() }
        while (times.isNotEmpty() && now - times.first() > 60_000) times.removeFirst()
        if (times.size >= perMinute) false else { times.addLast(now); true }
    }

    private fun repeated(signature: String): Boolean = synchronized(recentSignatures) {
        val now = clock()
        recentSignatures.values.removeAll { now - it > 60_000 }
        val seen = recentSignatures.containsKey(signature)
        recentSignatures[signature] = now
        seen
    }

    private fun readSession(): JSONObject? = try { state.get(SESSION)?.let(::JSONObject) } catch (_: Exception) { null }

    /** Coalesces the many small changes (a field, a screen) into one write on the IO thread. */
    private fun persistSoon() {
        if (persistQueued.compareAndSet(false, true)) io(Runnable { persistQueued.set(false); persistNow() })
    }

    private fun persistNow() = guard {
        val screen = currentScreen
        val saved = readSession()
        val crashed = saved?.optBoolean("crashed") == true && saved.optString("sid") == sessionId
        state.put(SESSION, JSONObject().put("sid", sessionId).put("started", sessionStartedAt).put("lastActive", clock())
            .put("screen", screen ?: JSONObject.NULL).put("version", versionCode).put("appVersion", appVersion)
            .put("ended", false).put("crashed", crashed)
            .put("forms", forms.snapshot()).put("procs", processes.snapshot()).toString())
    }

    private inline fun guard(block: () -> Unit) { try { block() } catch (_: Throwable) { } }

    companion object {
        const val SESSION_TIMEOUT_MS = 30 * 60_000L
        const val FORM_BACKGROUND_MS = 10 * 60_000L
        const val SLOW_CALL_MS = 3_000L
        const val SYNC_HEALTH_EVERY_MS = 15 * 60_000L
        const val SYNC_DONE_EVERY_MS = 5 * 60_000L
        private const val INSTALL_ID = "install_id"
        private const val SESSION = "session"
        private const val EXIT_READ = "exit_read"
    }
}
