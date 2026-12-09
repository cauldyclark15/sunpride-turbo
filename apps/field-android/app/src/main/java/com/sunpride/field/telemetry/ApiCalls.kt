package com.sunpride.field.telemetry

import okhttp3.Interceptor
import okhttp3.Response
import java.io.IOException

/**
 * SP-0277: `api_call` events for the app's shared HTTP client: only failed calls (status >= 400 or no answer) and slow
 * ones (> 3 s). The endpoint is a template (ids and tokens become `:id`); no query or header is recorded.
 * A bounded sync control envelope may be inspected to distinguish a completed cursor refresh from a failed sync.
 * The telemetry upload itself is never reported (it would feed on itself).
 */
class ApiCallInterceptor(private val record: (endpoint: String, method: String, status: Int, durationMs: Long, offline: Boolean) -> Unit,
    private val clock: () -> Long = { System.nanoTime() / 1_000_000 },
    private val recordMeTiming: ((status: Int, durationMs: Long, timing: MeCallTiming) -> Unit)? = null) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        val path = request.url.encodedPath
        if (path == Telemetry.PATH) return chain.proceed(request)
        val started = clock()
        val response = try { chain.proceed(request) } catch (e: IOException) {
            runCatching { record(ApiEndpoints.template(request.method, path), request.method, 0, clock() - started, true) }
            throw e
        }
        val took = clock() - started
        if (response.code >= 400 || took > SLOW_MS) {
            val endpoint = ApiEndpoints.template(request.method, path)
            val method = request.method
            val status = response.code
            val report = {
                val timing = if (method == "GET" && path == "/api/me") MeCallTiming.read(response) else null
                if (timing != null && recordMeTiming != null) recordMeTiming.invoke(status, took, timing)
                else record(endpoint, method, status, took, false)
            }
            val deferred = runCatching { SyncPullRecovery.defer(response, report) }.getOrDefault(false)
            if (!deferred) runCatching { report() }
        }
        return response
    }
    companion object { const val SLOW_MS = 3_000L }
}

object ApiEndpoints {
    private val uuid = Regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
    /** `GET /api/v1/customers/:id`: any path segment that looks like an id, a number or a token is replaced. */
    fun template(method: String, path: String): String = method.uppercase() + " " + path.split('/').joinToString("/") { s ->
        when {
            s.isEmpty() -> s
            uuid.matches(s) -> ":id"
            s.all { it.isDigit() } -> ":id"
            s.length >= 12 && s.any { it.isDigit() } -> ":id"
            s.length > 40 -> ":id"
            else -> s
        }
    }.ifEmpty { "/" }
}
