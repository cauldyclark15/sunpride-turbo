package com.sunpride.field.telemetry

import android.app.Activity
import android.app.ActivityManager
import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Build
import android.os.SystemClock
import com.sunpride.field.BuildConfig
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.util.Locale
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * SP-0277: the Field app's own telemetry (no third-party SDK). Everything here is best effort: every entry point
 * swallows its own failures, disk and network work runs on one background thread (or the upload worker), and nothing
 * is recorded before [init]. Privacy: fixed codes, field NAMES, route templates, masked messages and frames; never
 * values, names, phone numbers, coordinates, tokens or bodies. Identity is attached by the server from the bearer.
 */
@android.annotation.SuppressLint("StaticFieldLeak") // holds the application context only
object Telemetry {
    const val APP = "field_android"
    const val PATH = "/api/v1/telemetry/batch"
    private const val SYNC_HEALTH_EVERY_MS = 15 * 60_000L
    private const val BACK_WINDOW_MS = 1_500L
    private const val OFFLINE_DEBOUNCE_MS = 10_000L

    // The application context only (never an Activity), so holding it for the process's life is not a leak.
    @Volatile private var app: Context? = null
    @Volatile private var origin = ""
    /** The app's normal bearer (null when signed out: events go anonymously). Set by the app; read on the upload thread. */
    @Volatile var token: (() -> String?)? = null
    private val worker = Executors.newSingleThreadScheduledExecutor { r -> Thread(r, "field-telemetry").apply { isDaemon = true } }
    private val loaded = CountDownLatch(1)
    private val stateLock = Any()
    @Volatile private var state = TelemetryState()
    @Volatile private var installId = ""
    @Volatile private var queue: TelemetryQueue? = null
    private val rules = SessionRules { UUID.randomUUID().toString() }
    @Volatile private var started = false
    @Volatile var foreground = false; private set
    @Volatile private var backAt = 0L
    private val clock: () -> Long = System::currentTimeMillis

    val forms = FormTracker(clock, { type, p -> record(type, p) }, { snapshot -> submit { update { it.copy(forms = snapshot) } } })
    val screens = ScreenTracker(clock) { type, screen, p ->
        record(type, p, screen)
        if (type == "screen_view") submit { update { it.copy(lastScreen = screen, lastSeenAt = clock()) } }
    }

    // ---- lifecycle -------------------------------------------------------------------------------------------------

    /** Once per process (Application.onCreate). Installs the crash handler; the files load on the telemetry thread. */
    fun init(context: Context, apiOrigin: String) {
        synchronized(this) { if (app != null) return; app = context.applicationContext }
        origin = apiOrigin.trim().trimEnd('/')
        safe { CrashCapture.install() }
        submit { load(); watchConnectivity() }
    }

    /** MainActivity.onStart. The first one in this process is the cold start. */
    fun onForeground() = safe {
        if (app == null) return@safe
        foreground = true
        val now = clock()
        val cold = !started
        started = true
        val coldMs = if (cold) runCatching { SystemClock.uptimeMillis() - android.os.Process.getStartUptimeMillis() }.getOrNull() else null
        if (!cold) state.backgroundAt?.let { if (now - it > SessionRules.FORM_IDLE_MS) forms.abandonAll("background") }
        submit {
            val step = if (cold) {
                val first = state.sessionId == null && state.exitsReadAt == 0L
                val exits = exits()
                // A first run reports no history from before telemetry existed; it only remembers where it stands.
                val reported = if (first) emptyList() else ExitReasons.since(exits, state.exitsReadAt)
                rules.coldStart(state, now, BuildConfig.VERSION_CODE, reported, coldMs).let { s ->
                    s.copy(state = s.state.copy(exitsReadAt = maxOf(s.state.exitsReadAt, exits.maxOfOrNull { it.timestamp } ?: 0)))
                }
            } else rules.foreground(state, now)
            update { step.state }
            step.emits.forEach { append(it.type, it.props, it.screen, it.sessionId, it.ts) }
            if (cold && coldMs != null) append("perf", props("metric" to "cold_start", "value" to coldMs), null, step.state.sessionId!!, now)
            if (!cold) screens.restart()
        }
        flush()
    }

    /** MainActivity.onStop: remember when and where the person left; send what is waiting. */
    fun onBackground() = safe {
        if (app == null) return@safe
        foreground = false
        val now = clock()
        val screen = screens.current
        screens.pause()
        submit { update { rules.background(it, now, screen) } }
        flush()
    }

    // ---- what the app records --------------------------------------------------------------------------------------

    fun screen(route: String) = safe { if (app != null) screens.show(route) }

    /** The person pressed Back (system or on-screen); a form closing within a moment was left with Back. */
    fun back() { backAt = SystemClock.uptimeMillis() }

    /** A tracked form's screen went away. In the background it stays open (background / process death decide later). */
    fun formLeft(form: String) = safe {
        if (!foreground || !forms.isOpen(form)) return@safe
        forms.abandon(form, if (SystemClock.uptimeMillis() - backAt <= BACK_WINDOW_MS) "back" else "navigate")
    }

    fun formTouch(form: String, mode: String, field: String?) = safe { forms.touch(form, mode, field) }
    fun formMissing(form: String, fields: List<String>) = safe { forms.missing(form, fields) }
    /** Fields that show a validation message: field name to a fixed code (required, invalid, ...). */
    fun formErrors(form: String, errors: Map<String, String>) = safe { errors.forEach { (field, code) -> forms.fieldError(form, field, code) } }
    fun formSubmit(form: String, result: String, missing: List<String> = emptyList()) = safe { forms.submit(form, result, missing) }
    fun formAbandon(form: String, reason: String) = safe { forms.abandon(form, reason) }

    fun process(process: String, step: String, status: String, ref: String? = null, errorCode: String? = null) = safe {
        record("process", props("process" to process, "step" to step, "status" to status,
            "ref" to ref?.let { ErrorReport.hash(it) }, "error_code" to errorCode))
    }

    /** A handled failure: a fixed [code], and the throwable's masked type/message/frames when there is one. */
    fun error(kind: String, code: String, error: Throwable? = null, fatal: Boolean = false) = safe {
        if (app == null) return@safe
        record("error", ErrorReport.errorProps(APP, kind, error, code, fatal))
    }

    fun apiCall(endpoint: String, method: String, status: Int, durationMs: Long, offline: Boolean) = safe {
        record("api_call", props("endpoint" to endpoint, "method" to method, "status" to status, "duration_ms" to durationMs, "offline" to offline))
    }

    fun meApiCall(status: Int, durationMs: Long, timing: MeCallTiming) = safe {
        record("api_call", timing.toProps(status, durationMs))
    }

    /** True when a sync_health event is due (so the caller reads the outbox only then). */
    fun syncHealthDue(): Boolean = app != null && clock() - state.syncHealthAt >= SYNC_HEALTH_EVERY_MS

    /** After a sync run; at most one every 15 minutes. */
    fun syncHealth(pending: Int, oldestPendingAt: Long?, failed: Int, held: Int, result: String) = safe {
        if (app == null) return@safe
        val now = clock()
        submit {
            if (now - state.syncHealthAt < SYNC_HEALTH_EVERY_MS) return@submit
            update { it.copy(syncHealthAt = now) }
            append("sync_health", props("pending" to pending, "oldest_pending_age_s" to (oldestPendingAt?.let { (now - it) / 1000 } ?: 0L),
                "failed" to failed, "held" to held, "result" to result), screens.current, currentSession(), now)
        }
    }

    /** Android permission prompt answers (as the activity-result launcher returns them) as `permission` events. */
    fun permissions(context: Context?, result: Map<String, Boolean>) = safe {
        if (app == null) return@safe
        val activity = generateSequence(context) { (it as? android.content.ContextWrapper)?.baseContext }.filterIsInstance<Activity>().firstOrNull()
        result.entries.groupBy { permissionName(it.key) }.forEach { (name, answers) ->
            if (name == null) return@forEach
            val granted = answers.any { it.value }
            val outcome = when {
                granted -> "granted"
                activity != null && answers.none { activity.shouldShowRequestPermissionRationale(it.key) } -> "permanently_denied"
                else -> "denied"
            }
            record("permission", props("name" to name, "result" to outcome))
        }
    }
    fun permission(context: Context?, permission: String, granted: Boolean) = permissions(context, mapOf(permission to granted))

    fun permissionName(permission: String): String? = when (permission) {
        android.Manifest.permission.ACCESS_FINE_LOCATION, android.Manifest.permission.ACCESS_COARSE_LOCATION -> "location"
        "android.permission.ACCESS_BACKGROUND_LOCATION" -> "background_location" // never asked (SP-0207); named for the contract
        android.Manifest.permission.CAMERA -> "camera"
        "android.permission.POST_NOTIFICATIONS" -> "notifications"
        else -> null
    }

    fun formAbandonAll(reason: String) = safe { forms.abandonAll(reason) }

    fun updatePrompt(action: String, toVersion: String?) = safe {
        record("update_prompt", props("action" to action, "from_version" to BuildConfig.VERSION_NAME, "to_version" to toVersion))
    }

    /** Ask the upload worker to send soon (it waits for a connection). */
    fun flush() = safe {
        val context = app ?: return@safe
        submit { TelemetryWork.flush(context) }
    }

    // ---- the crash path (any thread, synchronous) ------------------------------------------------------------------

    internal fun recordCrash(thread: Thread, error: Throwable) {
        val context = app ?: return
        if (queue == null) runCatching { load(context) }
        val q = queue ?: return
        val now = clock()
        val screen = screens.current
        val props = ErrorReport.crashProps(APP, error, thread.name, SystemClock.uptimeMillis() -
            runCatching { android.os.Process.getStartUptimeMillis() }.getOrDefault(0L), screen)
        q.append(TelemetryEvent(UUID.randomUUID().toString(), now, "crash", screen, props, currentSession(),
            BuildConfig.VERSION_NAME, BuildConfig.VERSION_CODE.toString()), sync = true)
        update { it.copy(crashRecorded = true, lastSeenAt = now, lastScreen = screen ?: it.lastScreen) }
    }

    // ---- upload (the worker's thread) ------------------------------------------------------------------------------

    fun upload(context: Context): TelemetryUploader.Result {
        if (app == null) init(context, BuildConfig.SUNPRIDE_API_ORIGIN)
        if (!loaded.await(10, TimeUnit.SECONDS)) return TelemetryUploader.Result.WAIT
        val q = queue ?: return TelemetryUploader.Result.DONE
        return TelemetryUploader(q, ::header, ::post, clock, { state.nextUploadAt to state.uploadFailures },
            { at, failures -> update { it.copy(nextUploadAt = at, uploadFailures = failures) } }).run()
    }

    private fun header(first: TelemetryEvent): JSONObject = JSONObject().put("app", APP).put("app_version", first.appVersion)
        .put("build", first.build).put("install_id", installId).put("session_id", first.sessionId).put("platform", platform())

    private fun post(body: String, withAuth: Boolean): Int {
        if (origin.isEmpty()) return UploadPolicy.OFFLINE
        val bearer = if (withAuth) runCatching { token?.invoke() }.getOrNull() else null
        val request = Request.Builder().url(origin + PATH).header("X-App", "field-android")
            .apply { if (bearer != null) header("Authorization", "Bearer $bearer") }
            .post(body.toRequestBody("application/json".toMediaType())).build()
        return try { com.sunpride.field.auth.defaultHttpClient().newCall(request).execute().use { it.code } }
        catch (_: IOException) { UploadPolicy.OFFLINE }
    }

    private fun platform(): JSONObject {
        val context = app
        val metrics = context?.resources?.displayMetrics
        val screen = metrics?.let { "${minOf(it.widthPixels, it.heightPixels)}x${maxOf(it.widthPixels, it.heightPixels)}" }
        return props("os" to "Android", "os_version" to Build.VERSION.RELEASE, "device_model" to "${Build.MANUFACTURER} ${Build.MODEL}",
            "locale" to Locale.getDefault().toLanguageTag(), "screen" to screen, "network" to network())
    }

    private fun network(): String = runCatching {
        val manager = app?.getSystemService(ConnectivityManager::class.java) ?: return "unknown"
        val caps = manager.getNetworkCapabilities(manager.activeNetwork) ?: return "offline"
        when {
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "wifi"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
            else -> "unknown"
        }
    }.getOrDefault("unknown")

    // ---- internals -------------------------------------------------------------------------------------------------

    private fun record(type: String, props: JSONObject, screen: String? = screens.current) {
        if (app == null) return
        val id = UUID.randomUUID().toString()
        val ts = clock()
        submit { append(type, props, screen, currentSession(), ts, id) }
    }

    private fun append(type: String, props: JSONObject, screen: String?, session: String, ts: Long, id: String = UUID.randomUUID().toString()) {
        queue?.append(TelemetryEvent(id, ts, type, screen, props, session, BuildConfig.VERSION_NAME, BuildConfig.VERSION_CODE.toString()))
    }

    /** Events from a process with no session yet (a background worker before any launch) get a closed one of their own. */
    private fun currentSession(): String = state.sessionId ?: synchronized(stateLock) {
        state.sessionId ?: UUID.randomUUID().toString().also { id ->
            update { it.copy(sessionId = id, sessionStartedAt = clock(), sessionEnded = true) }
        }
    }

    private fun load(context: Context? = app) {
        try {
            val dir = (context ?: return).noBackupFilesDir
            synchronized(stateLock) {
                if (queue != null) return
                val idFile = File(dir, "telemetry-install-id")
                installId = idFile.takeIf { it.exists() }?.readText()?.trim()?.takeIf { it.length == 36 }
                    ?: UUID.randomUUID().toString().also { dir.mkdirs(); idFile.writeText(it) }
                state = TelemetryState.parse(File(dir, STATE).takeIf { it.exists() }?.readText())
                queue = TelemetryQueue(File(dir, "telemetry-queue.jsonl"))
            }
        } finally { loaded.countDown() }
    }

    private fun update(change: (TelemetryState) -> TelemetryState) = synchronized(stateLock) {
        state = change(state)
        val dir = app?.noBackupFilesDir ?: return@synchronized
        runCatching {
            val staged = File(dir, "$STATE.new")
            staged.writeText(state.json().toString())
            if (!staged.renameTo(File(dir, STATE))) File(dir, STATE).writeText(staged.readText())
        }
    }

    private fun exits(): List<ExitReasons.Exit> {
        if (Build.VERSION.SDK_INT < 30) return emptyList()
        val context = app ?: return emptyList()
        return runCatching {
            context.getSystemService(ActivityManager::class.java).getHistoricalProcessExitReasons(context.packageName, 0, 16)
                .map { ExitReasons.Exit(it.reason, it.description, it.importance, it.timestamp, it.pss, it.rss) }
        }.getOrDefault(emptyList())
    }

    @Volatile private var offlineAt: Long? = null
    @Volatile private var offlineReported = false
    private fun watchConnectivity() {
        val manager = app?.getSystemService(ConnectivityManager::class.java) ?: return
        val networks = mutableSetOf<String>()
        manager.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) { submit { networks += network.toString(); online() } }
            override fun onLost(network: Network) { submit { networks -= network.toString(); if (networks.isEmpty()) offline() } }
        })
        if (manager.activeNetwork == null) offline()
    }
    private fun offline() {
        if (offlineAt != null) return
        val at = clock()
        offlineAt = at
        worker.schedule(Runnable { safe {
            if (offlineAt == at && !offlineReported) {
                offlineReported = true
                append("connectivity", props("state" to "offline"), screens.current, currentSession(), at)
            }
        } }, OFFLINE_DEBOUNCE_MS, TimeUnit.MILLISECONDS)
    }
    private fun online() {
        val since = offlineAt ?: return
        offlineAt = null
        if (offlineReported) {
            offlineReported = false
            append("connectivity", props("state" to "online", "offline_for_s" to (clock() - since) / 1000), screens.current, currentSession(), clock())
            app?.let { TelemetryWork.flush(it) }
        }
    }

    private fun submit(task: () -> Unit) {
        if (app == null) return
        runCatching { worker.execute { safe(task) } }
    }

    private inline fun safe(block: () -> Unit) {
        try { block() } catch (_: Throwable) { /* telemetry never breaks the app */ }
    }

    private const val STATE = "telemetry-state.json"
}

/** SP-0277: records the crash on disk, then hands it to whatever handler was there before (Android's, which ends the app). */
internal object CrashCapture {
    fun install() {
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        if (previous is Handler) return
        Thread.setDefaultUncaughtExceptionHandler(Handler(previous) { thread, error -> Telemetry.recordCrash(thread, error) })
    }

    class Handler(private val previous: Thread.UncaughtExceptionHandler?, private val record: (Thread, Throwable) -> Unit) :
        Thread.UncaughtExceptionHandler {
        override fun uncaughtException(thread: Thread, error: Throwable) {
            try { record(thread, error) } catch (_: Throwable) { /* never mask the original crash */ }
            previous?.uncaughtException(thread, error)
        }
    }
}
