package com.sunpride.van.telemetry

import android.app.Activity
import android.app.ActivityManager
import android.app.Application
import android.content.Context
import android.content.SharedPreferences
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Build
import android.os.Bundle
import android.os.Process
import android.os.SystemClock
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.sunpride.van.AppEnvironment
import com.sunpride.van.BuildConfig
import com.sunpride.van.auth.defaultHttpClient
import org.json.JSONObject
import java.io.File
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * SP-0278 telemetry for the Van app: crashes, restarts and ANRs, errors, screens and where a person stopped, unfinished forms
 * and processes. One process-wide entry point; every call is a no-op until [init] ran and can never throw into the app.
 *
 * Privacy: field NAMES only (never what was typed), no names, phones, emails, TINs, addresses, photos, coordinates, tokens or
 * bodies. Error text goes through the app's [com.sunpride.van.diagnostics.Redactor]. Identity is never sent by the app; the
 * server attaches it from the bearer when one is present. Data stays on the phone in a bounded queue until it is uploaded.
 */
object Telemetry {
    private const val ENDPOINT = "/api/v1/telemetry/batch"
    private const val WORK = "van-telemetry-upload"
    private const val GIVE_UP_AFTER_ATTEMPTS = 8

    @Volatile private var core: TelemetryCore? = null
    @Volatile private var queue: EventQueue? = null
    @Volatile private var app: Application? = null
    @Volatile private var bearer: (() -> String?)? = null
    @Volatile private var lastBackAt = 0L
    private val uploadScheduled = AtomicBoolean(false)
    private val io = Executors.newSingleThreadExecutor { r -> Thread(r, "van-telemetry").apply { isDaemon = true; priority = Thread.MIN_PRIORITY } }
    private var startedActivities = 0
    private var firstActivityAt = 0L
    private var coldStartSent = false
    @Volatile private var online = true
    private var offlineSince = 0L

    /** Called by [com.sunpride.van.VanApplication.onCreate], once per process. */
    fun init(application: Application) {
        try {
            if (core != null) return
            app = application
            val q = EventQueue(File(File(application.noBackupFilesDir, "van-telemetry"), "queue.jsonl")).also { queue = it }
            val c = TelemetryCore(q, PrefsState(application.getSharedPreferences("van_telemetry", Context.MODE_PRIVATE)),
                BuildConfig.VERSION_NAME, BuildConfig.VERSION_CODE, io = { io.execute(it) }, onQueued = ::scheduleUpload, offline = { !online })
            core = c
            CrashHandler.install(c) { SystemClock.elapsedRealtime() - Process.getStartElapsedRealtime() }
            c.start()
            application.registerActivityLifecycleCallbacks(Lifecycle())
            io.execute { guard { readExits(application, c) }; guard { watchConnectivity(application, c) }; if (q.size() > 0) scheduleUpload(false) }
        } catch (_: Throwable) { }
    }

    /** The signed-in bearer, when there is one. Set by the repository; signed out it returns null and the upload is anonymous. */
    fun setBearer(provider: (() -> String?)?) { bearer = provider }

    // ---------------------------------------------------------------- screens, forms, processes

    fun screen(route: String) { core?.screen(route) }

    /** The person pressed Back (so a form that goes away right after reads as `back`, not `navigate`). */
    fun noteBack() { lastBackAt = SystemClock.elapsedRealtime() }

    /** The form is on screen; it is only reported once the person interacts with it. */
    fun formShown(form: String) { guard { core?.forms?.show(form) } }
    fun formStart(form: String, mode: String = "new") { guard { core?.forms?.start(form, mode) } }
    /** [name] is a field NAME; only whether it holds anything is recorded, never what. */
    fun formField(form: String, name: String, filled: Boolean) { guard { core?.forms?.field(form, name, filled) } }
    fun formFilled(form: String, names: Collection<String>) { guard { core?.forms?.filled(form, names) } }
    fun formFieldError(form: String, field: String, code: String) { guard { core?.forms?.fieldError(form, field, code) } }
    fun formSubmit(form: String, result: String, missing: List<String> = emptyList()) { guard { core?.forms?.submit(form, result, missing) } }
    /** The form went away; [reason] is decided here when null (back if Back was pressed a moment ago). */
    fun formLeave(form: String, reason: String? = null) {
        guard { core?.forms?.leave(form, reason ?: if (SystemClock.elapsedRealtime() - lastBackAt < 1_000) AbandonReason.BACK else AbandonReason.NAVIGATE) }
    }

    fun processOpen(process: String, localId: String? = null): Boolean = core?.processes?.isOpen(process, localId?.let(ErrorInfo::ref)) == true

    /** Reports `abandoned` only when the process is still open (it was not completed or failed first). */
    fun processAbandonIfOpen(process: String, step: String, localId: String? = null) {
        guard { if (processOpen(process, localId)) process(process, step, TelemetryIds.ABANDONED, localId) }
    }

    /** Signed out: whatever was open on this phone is over. */
    fun signedOut() { guard { core?.forms?.abandonAll(AbandonReason.NAVIGATE); core?.processes?.abandonOpen() } }

    /** One step of a business process. [localId] (a sale id, return id...) is only ever sent as a short hash. */
    fun process(process: String, step: String, status: String, localId: String? = null, errorCode: String? = null) {
        guard { core?.processes?.step(process, step, status, localId?.let(ErrorInfo::ref), errorCode) }
    }
    fun processDone(process: String, step: String, localId: String? = null) = process(process, step, TelemetryIds.COMPLETED, localId)
    fun processFailed(process: String, step: String, error: Throwable, localId: String? = null) =
        process(process, step, TelemetryIds.FAILED, localId, ErrorKinds.code(error))
    fun processAbandoned(process: String, step: String, localId: String? = null) = process(process, step, TelemetryIds.ABANDONED, localId)

    // ---------------------------------------------------------------- errors and signals

    /** A caught exception, classified; routine ones (no signal, a wrong password) are not recorded. */
    fun caught(error: Throwable, endpoint: String? = null) {
        guard { ErrorKinds.of(error)?.let { core?.error(it, error, endpoint = endpoint) } }
    }
    fun apiCall(method: String, path: String, status: Int, durationMs: Long, offline: Boolean) {
        guard { core?.apiCall(ApiPaths.template(method, path), method.uppercase(), status, durationMs, offline) }
    }
    /** Same, timed from [startedNanos] (`System.nanoTime()` taken before the call). Only failed or slow calls become events. */
    fun apiCall(request: okhttp3.Request, status: Int, startedNanos: Long, offline: Boolean) {
        apiCall(request.method, request.url.encodedPath, status, (System.nanoTime() - startedNanos) / 1_000_000, offline)
    }
    fun permission(name: String, result: String) { guard { core?.permission(name, result) } }
    /** The result of an Android permission prompt; a refusal the system will not ask about again is `permanently_denied`. */
    fun permissionResult(activity: android.app.Activity?, name: String, androidPermission: String, granted: Boolean) {
        guard {
            val result = when {
                granted -> "granted"
                activity != null && !activity.shouldShowRequestPermissionRationale(androidPermission) -> "permanently_denied"
                else -> "denied"
            }
            core?.permission(name, result)
        }
    }
    /** Results of a permission prompt (`RequestMultiplePermissions`): one `permission` event per permission the contract names. */
    fun permissionResults(context: Context, results: Map<String, Boolean>) {
        guard {
            val activity = generateSequence(context) { (it as? android.content.ContextWrapper)?.baseContext }.filterIsInstance<Activity>().firstOrNull()
            results.forEach { (permission, granted) ->
                val name = when (permission) {
                    android.Manifest.permission.ACCESS_FINE_LOCATION -> "location"
                    android.Manifest.permission.ACCESS_BACKGROUND_LOCATION -> "background_location"
                    android.Manifest.permission.CAMERA -> "camera"
                    android.Manifest.permission.POST_NOTIFICATIONS -> "notifications"
                    else -> null
                }
                if (name != null) permissionResult(activity, name, permission, granted)
            }
        }
    }
    fun syncHealthDue(): Boolean = core?.syncHealthDue() == true
    fun syncHealth(pending: Int, oldestPendingAgeS: Long, failed: Int, held: Int, result: String) {
        guard { core?.syncHealth(pending, oldestPendingAgeS, failed, held, result) }
    }
    fun syncRun(error: Throwable?) { guard { core?.syncProcess(error?.let(ErrorKinds::code)) } }

    /** SafeLog failure codes become `error` rows (the fixed vocabulary of [com.sunpride.van.diagnostics.SafeLog]). */
    fun safeLog(code: String) {
        val kind = when (code) {
            "sync_retry", "sync_held", "worker_stopped" -> "sync"
            "location_service_refused" -> "gps"
            "photo_retry" -> "camera"
            else -> return
        }
        guard { core?.error(kind, null, code) }
    }

    // ---------------------------------------------------------------- Android wiring

    private class PrefsState(private val prefs: SharedPreferences) : TelemetryState {
        override fun get(key: String): String? = prefs.getString(key, null)
        override fun put(key: String, value: String) { prefs.edit().putString(key, value).apply() }
        // The crash path: the process dies right after, so this one write must reach disk before it returns.
        @android.annotation.SuppressLint("ApplySharedPref")
        override fun putNow(key: String, value: String) { prefs.edit().putString(key, value).commit() }
    }

    private class Lifecycle : Application.ActivityLifecycleCallbacks {
        override fun onActivityStarted(activity: Activity) {
            guard {
                if (startedActivities++ == 0) {
                    if (firstActivityAt == 0L) firstActivityAt = SystemClock.elapsedRealtime()
                    core?.foreground()
                }
            }
        }
        override fun onActivityStopped(activity: Activity) {
            guard { if (--startedActivities <= 0 && !activity.isChangingConfigurations) { startedActivities = 0; core?.background() } }
        }
        override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}
        override fun onActivityResumed(activity: Activity) {}
        override fun onActivityPaused(activity: Activity) {}
        override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
        override fun onActivityDestroyed(activity: Activity) {}
    }

    /** First screen drawn after a cold launch. Not reported when the process was started by background work and the screen came much later. */
    fun firstScreenReady() {
        guard {
            if (coldStartSent) return@guard
            coldStartSent = true
            val processStart = Process.getStartElapsedRealtime()
            if (firstActivityAt - processStart < 10_000) core?.perf("cold_start", SystemClock.elapsedRealtime() - processStart)
        }
    }

    private fun readExits(application: Application, c: TelemetryCore) {
        if (Build.VERSION.SDK_INT < 30) return
        val manager = application.getSystemService(ActivityManager::class.java) ?: return
        val last = c.lastExitRead()
        val exits = manager.getHistoricalProcessExitReasons(null, 0, 10).filter { it.timestamp > last }.sortedBy { it.timestamp }
        exits.forEach { c.appExit(ExitReasons.map(it.reason), it.description, it.importance, it.timestamp, it.pss, it.rss) }
        exits.lastOrNull()?.let { c.setLastExitRead(it.timestamp) }
    }

    private fun watchConnectivity(application: Application, c: TelemetryCore) {
        val manager = application.getSystemService(ConnectivityManager::class.java) ?: return
        online = manager.activeNetwork != null
        manager.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                guard {
                    if (!online) { online = true; c.connectivity(true, (SystemClock.elapsedRealtime() - offlineSince) / 1000) }
                }
            }
            override fun onLost(network: Network) {
                guard { if (online) { online = false; offlineSince = SystemClock.elapsedRealtime(); c.connectivity(false, null) } }
            }
        })
    }

    private fun platform(): JSONObject {
        val context = app ?: return JSONObject()
        val metrics = context.resources.displayMetrics
        val network = try {
            val manager = context.getSystemService(ConnectivityManager::class.java)
            val caps = manager?.getNetworkCapabilities(manager.activeNetwork)
            when {
                manager == null -> "unknown"
                caps == null -> "offline"
                caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
                caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
                else -> "unknown"
            }
        } catch (_: Exception) { "unknown" }
        val model = if (Build.MODEL.startsWith(Build.MANUFACTURER, ignoreCase = true)) Build.MODEL else "${Build.MANUFACTURER} ${Build.MODEL}"
        return JSONObject().put("os", "Android").put("os_version", Build.VERSION.RELEASE).put("device_model", model.take(60))
            .put("locale", Locale.getDefault().toLanguageTag()).put("screen", "${metrics.widthPixels}x${metrics.heightPixels}").put("network", network)
    }

    /** Asks WorkManager to upload soon (once per run: later events ride along). */
    private fun scheduleUpload(urgent: Boolean) {
        val application = app ?: return
        if (!uploadScheduled.compareAndSet(false, true)) return
        try {
            val request = OneTimeWorkRequestBuilder<TelemetryWorker>()
                .setInitialDelay(if (urgent) 0 else 20, TimeUnit.SECONDS)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS).build()
            WorkManager.getInstance(application).enqueueUniqueWork(WORK, ExistingWorkPolicy.APPEND_OR_REPLACE, request)
        } catch (_: Throwable) { uploadScheduled.set(false) }
    }

    internal fun uploadNow(attempt: Int): Boolean {
        uploadScheduled.set(false)
        val c = core ?: return true
        val q = queue ?: return true
        val environment = AppEnvironment(BuildConfig.API_ORIGIN)
        val uploader = TelemetryUploader(q, defaultHttpClient(), { if (environment.isReady) environment.siteUrl.trimEnd('/') + ENDPOINT else null },
            { try { bearer?.invoke() } catch (_: Throwable) { null } }, ::platform, c.installId)
        return when (uploader.flush()) {
            TelemetryUploader.Outcome.DONE -> true
            // Kept, and tried again with backoff; after a while the next launch or the next burst of events starts it again.
            TelemetryUploader.Outcome.RETRY -> attempt >= GIVE_UP_AFTER_ATTEMPTS
        }
    }

    private inline fun guard(block: () -> Unit) { try { block() } catch (_: Throwable) { } }
}

/** WorkManager job that sends the queue. Retries with backoff while the server is unreachable or busy. */
class TelemetryWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result = try {
        if (Telemetry.uploadNow(runAttemptCount)) Result.success() else Result.retry()
    } catch (_: Throwable) { Result.success() }
}
