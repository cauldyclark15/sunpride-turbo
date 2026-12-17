package com.sunpride.field.telemetry

import okhttp3.Interceptor
import okhttp3.Response
import org.json.JSONObject
import org.json.JSONTokener
import java.io.IOException

/**
 * SP-0277: `api_call` events for the app's shared HTTP client: only failed calls (status >= 400 or no answer) and slow
 * ones (> 3 s). The endpoint is a template (ids and tokens become `:id`); no query or header is recorded.
 * Bounded control envelopes may be inspected to distinguish expected sign-in refusals and completed cursor refreshes.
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
            // SP-0362: SP-0281 covered only the web. A confirmed incorrect password is not a failed save;
            // AuthClient still receives the refusal and FieldController records the form/process outcome.
            if (isIncorrectSignIn(response)) return response
            val endpoint = ApiEndpoints.template(request.method, path)
            val method = request.method
            val status = response.code
            val report = {
                val timing = if (method == "GET") MeCallTiming.read(response) else null
                if (timing != null && recordMeTiming != null) recordMeTiming.invoke(status, took, timing)
                else record(endpoint, method, status, took, false)
            }
            val deferred = runCatching {
                PhoneCheckRecovery.defer(response, report) || SyncPullRecovery.defer(response, report)
            }.getOrDefault(false)
            if (!deferred) runCatching { report() }
        }
        return response
    }
    /** Inspect a small copy, never consume/record the body or infer the reason from status alone.
     * Unknown, expired-password, oversized and unreadable responses keep the original failed-call event.
     */
    private fun isIncorrectSignIn(response: Response): Boolean {
        if (response.request.method != "POST" || response.request.url.encodedPath != "/api/auth/sign-in" || response.code != 401) return false
        return runCatching {
            val copy = response.peekBody(MAX_SIGN_IN_ERROR_BYTES + 1)
            if (copy.contentLength() > MAX_SIGN_IN_ERROR_BYTES) return false
            val json = JSONTokener(copy.string())
            val body = JSONObject(json)
            json.nextClean() == '\u0000' && body.opt("version") == 2 &&
                body.optJSONObject("error")?.opt("code") == "invalid_credentials"
        }.getOrDefault(false)
    }

    companion object {
        const val SLOW_MS = 3_000L
        private const val MAX_SIGN_IN_ERROR_BYTES = 4096L
    }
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
