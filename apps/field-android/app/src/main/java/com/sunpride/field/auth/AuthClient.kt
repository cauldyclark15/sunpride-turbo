package com.sunpride.field.auth

import com.sunpride.field.AppEnvironment
import com.sunpride.field.device.DeviceSigner
import com.sunpride.field.device.RequestSigner
import kotlinx.coroutines.CancellationException
import okhttp3.CookieJar
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONException
import org.json.JSONObject
import java.io.IOException
import java.util.Base64
import java.util.concurrent.TimeUnit

internal val JSON_MEDIA = "application/json".toMediaType()
// One cookie-free connection pool per process. Foreground sync, photos and location workers
// reuse TLS/HTTP2 connections instead of opening several clients on every backend instance.
private val sharedHttpClient: OkHttpClient by lazy {
    OkHttpClient.Builder()
        .cookieJar(CookieJar.NO_COOKIES).followRedirects(false).followSslRedirects(false)
        .connectTimeout(15, TimeUnit.SECONDS).readTimeout(20, TimeUnit.SECONDS)
        .callTimeout(30, TimeUnit.SECONDS)
        // SP-0277: failed and slow API calls become telemetry (endpoint template, status, time; never a body).
        .addInterceptor(com.sunpride.field.telemetry.ApiCallInterceptor(
            com.sunpride.field.telemetry.Telemetry::apiCall,
            recordMeTiming = com.sunpride.field.telemetry.Telemetry::meApiCall)).build()
}
fun defaultHttpClient(): OkHttpClient = sharedHttpClient

/** Stable v2 session in the existing biometric-aware vault; opaque access credential in memory only. */
class AuthClient(private val environment: AppEnvironment, private val vault: SessionVault,
    // The cached screen needs no HTTP client or TLS-provider initialization.
    private val http: OkHttpClient? = null, private val clock: () -> Long = System::currentTimeMillis,
    private val signer: (() -> DeviceSigner)? = null,
    private val phoneHeaders: () -> Map<String, String> = { com.sunpride.integrity.PhoneHardware.headers() },
    private val phoneReceipt: SessionVault = InMemorySessionVault()) {
    private var access: String? = null
    private var refreshAt = 0L
    private data class SessionStamp(val token: String, val epoch: Long)
    private var accessSession: SessionStamp? = null
    private val refreshes = SessionRefresh.forVault(vault.sessionLock)
    /** Read/check/publication share the vault's lock across foreground, chat and worker clients. */
    private fun sessionStamp(): SessionStamp? = vault.readSession()?.takeIf { it.startsWith("sps_") }
        ?.let { SessionStamp(it, vault.epoch) }
    private fun <T> withSession(stamp: SessionStamp, action: () -> T): T = synchronized(vault.sessionLock) {
        if (sessionStamp() != stamp) throw CancellationException("Sign-in changed")
        action()
    }
    private fun saveSignIn(session: String, token: String, expiry: Long) = synchronized(vault.sessionLock) {
        invalidateAccessToken()
        vault.saveSession(session)
        accessSession = sessionStamp()
        access = token; refreshAt = expiry - REFRESH_MARGIN_MS
    }
    /** FLD-014/171: told why the server ended the session (true = the office removed/paused this phone). */
    @Volatile var onSessionEnded: ((removed: Boolean) -> Unit)? = null
    val isSignedIn: Boolean get() = vault.readSession()?.startsWith("sps_") == true
    fun deviceKeyId(): String? = signer?.invoke()?.let {
        RequestSigner.bodyDigest(Base64.getDecoder().decode(it.publicKeyBase64))
    }
    /** SP-0186: returns true when the server says this account must set a new password first. */
    @Synchronized fun signIn(email: String, password: String): Boolean {
        if (!environment.isReady) throw AuthFailure(AuthFailure.Kind.NOT_CONFIGURED)
        val body = JSONObject().put("version", 2).put("app", NativeApi.APP)
            .put("email", email.trim()).put("password", password)
            .put("passwordChange", "supported") // SP-0186: this build shows the Set a new password screen
            .put("integrity", com.sunpride.integrity.DeviceIntegrity.report())
        signer?.invoke()?.let { body.put("deviceKey", JSONObject().put("keyId", deviceKeyId())
            .put("publicKeySpki", it.publicKeyBase64)) }
        val o = exchange(SIGN_IN, body, null, signingIn = true)
        val session = credential(o, "sessionToken", "sps_")
        val token = credential(o, "accessToken", "spa_")
        val expiry = o.getLong("accessExpiresAt")
        requireExpiry(o, expiry)
        saveSignIn(session, token, localExpiry(o, expiry))
        val mustChange = o.optBoolean("mustChangePassword", false)
        PasswordChange.notifyRequired(mustChange)
        return mustChange
    }
    /** F-007: accept only the install-bound exchange, through the same encrypted session vault. */
    @Synchronized fun acceptCompanySession(o: JSONObject) {
        if (o.optInt("version") != 2 || o.optString("status") != "signed_in") throw AuthFailure(AuthFailure.Kind.SERVER)
        val session = credential(o,"sessionToken","sps_")
        val token = credential(o,"accessToken","spa_")
        val expiry = o.getLong("accessExpiresAt"); requireExpiry(o,expiry)
        if(o.getLong("sessionExpiresAt") <= o.getLong("serverTime")) throw AuthFailure(AuthFailure.Kind.SERVER)
        saveSignIn(session, token, localExpiry(o, expiry))
    }
    /** The short-lived opaque access token, held in memory and refreshed from the stored session. */
    fun accessToken(forceRefresh: Boolean = false): String {
        val stamp = synchronized(vault.sessionLock) {
            val current = sessionStamp() ?: run {
                invalidateAccessToken()
                throw AuthFailure(AuthFailure.Kind.SESSION_EXPIRED)
            }
            access?.let { if (!forceRefresh && clock() < refreshAt && accessSession == current) return it }
            invalidateAccessToken()
            current
        }
        if (!environment.isReady) throw AuthFailure(AuthFailure.Kind.NOT_CONFIGURED)
        val keyId = deviceKeyId()
        val key = SessionRefresh.Key(stamp.token, stamp.epoch, environment.apiOrigin.trimEnd('/'), keyId)
        val result = refreshes.run(key, { withSession(stamp) {} }) {
            val o = exchange(REFRESH_PATH, JSONObject().put("version", 2).put("app", NativeApi.APP)
                .put("deviceKeyId", keyId ?: JSONObject.NULL)
                .put("integrity", com.sunpride.integrity.DeviceIntegrity.report()), stamp.token, expectedSession = stamp)
            val token = credential(o, "accessToken", "spa_")
            val expiry = o.getLong("accessExpiresAt"); requireExpiry(o, expiry)
            SessionRefresh.Access(token, localExpiry(o, expiry))
        }
        return withSession(stamp) {
            accessSession = stamp
            access = result.token; refreshAt = result.expiresAt - REFRESH_MARGIN_MS
            result.token
        }
    }
    /** Keep this phone's session; the server revokes every other session atomically. */
    @Synchronized fun changePassword(current: String, next: String, confirm: String) {
        PasswordChange.validate(current, next, confirm)?.let { throw PasswordChangeFailure(it) }
        if (!environment.isReady) throw AuthFailure(AuthFailure.Kind.NOT_CONFIGURED)
        val stamp = synchronized(vault.sessionLock) { sessionStamp() }
            ?: throw AuthFailure(AuthFailure.Kind.SESSION_EXPIRED)
        for (attempt in 0..1) {
            val token = accessToken(attempt > 0)
            withSession(stamp) {}
            val request = Request.Builder().url(environment.apiOrigin.trimEnd('/') + PasswordChange.PATH)
                .header("Authorization", "Bearer $token")
                .post(JSONObject().put("currentPassword", current).put("newPassword", next)
                    .toString().toRequestBody(JSON_MEDIA)).build()
            try {
                (http ?: defaultHttpClient()).newCall(request).execute().use { response ->
                    val raw = response.body?.string().orEmpty()
                    withSession(stamp) {}
                    if (response.code == 401) {
                        invalidateAccessToken()
                        if (attempt == 0) return@use
                        throw AuthFailure(AuthFailure.Kind.SESSION_EXPIRED)
                    }
                    if (response.code == 429) throw AuthFailure(AuthFailure.Kind.RATE_LIMITED, AuthFailure.retryAfter(raw))
                    val body = runCatching { JSONObject(raw) }.getOrNull()
                    if (response.code !in 200..299 || body?.optBoolean("ok") != true)
                        throw PasswordChangeFailure(PasswordChange.error(body?.optJSONObject("error")?.optString("code")))
                    // Replacing even the same token retires pending biometric callbacks and deletes the old
                    // biometric key/blob. Device binding, scope index and queued work stay unchanged.
                    withSession(stamp) {
                        try { vault.saveSession(stamp.token) }
                        catch (_: Exception) {
                            invalidateAccessToken(); runCatching { vault.wipe() }
                            throw PasswordChangeFailure(PasswordChangeFailure.Kind.LOCAL_SESSION)
                        }
                        invalidateAccessToken()
                    }
                    PasswordChange.notifyRequired(false)
                    return
                }
            } catch (_: IOException) { throw AuthFailure(AuthFailure.Kind.OFFLINE) }
        }
        throw AuthFailure(AuthFailure.Kind.SESSION_EXPIRED)
    }
    val hasPhoneReceipts: Boolean get() = phoneReceipt.readSession() != null
    /** Office commands use the stored session directly, including the one the office just ended. */
    fun phoneCommands(unsent: () -> Int, apply: (String) -> Unit): Boolean {
        val key = deviceKeyId() ?: return false
        return com.sunpride.field.telemetry.PhoneCheckRecovery.track { recovery ->
            com.sunpride.integrity.PhoneCommands.runSession(
                { session, acks -> recovery.check({ vault.readSession() != session }) {
                    com.sunpride.integrity.PhoneCommands.check(http ?: defaultHttpClient(),environment.apiOrigin,session,NativeApi.APP,key,
                        com.sunpride.field.BuildConfig.VERSION_NAME,unsent(),acks,phoneHeaders())
                } },
                vault::readSession, phoneReceipt::readSession,
                { value -> if(value == null) phoneReceipt.wipe() else phoneReceipt.saveSession(value) }, { kind ->
                    if(kind == "remove") vault.readSession()?.let { runCatching { beforeSessionEndsSink?.invoke(it) } }
                    apply(kind)
                },
                { session -> rejectPhoneSession(session, apply) })
        }
    }
    /** SP-0344: stop polling an ended sign-in, but never retire a newer one after a delayed reply. */
    @Synchronized private fun rejectPhoneSession(session: String, apply: (String) -> Unit): Boolean {
        if (vault.readSession() != session) return false
        runCatching { beforeSessionEndsSink?.invoke(session) }
        invalidateAccessToken()
        try {
            // Keep the old scope readable until the ordinary effect has stopped sharing
            // and held unsent work. Sign-out is idempotent even for an ended credential.
            apply("sign_out")
        } finally {
            if (vault.readSession() == session) vault.wipe()
            notifyEnded(false)
        }
        return true
    }
    fun invalidateAccessToken() = synchronized(vault.sessionLock) { access = null; accessSession = null; refreshAt = 0 }
    @Synchronized fun signOut(): Boolean {
        val session = synchronized(vault.sessionLock) {
            val stored = vault.readSession()
            // Local lockout precedes the fallible network request, including biometric callback retirement.
            invalidateAccessToken(); vault.wipe()
            stored
        }
        return try {
            if (session == null || !environment.isReady) false
            else { exchange(SIGN_OUT, JSONObject().put("version", 2), session); true }
        } catch (_: AuthFailure) { false }
    }
    private fun exchange(path: String, body: JSONObject, session: String?, signingIn: Boolean = false,
        expectedSession: SessionStamp? = null): JSONObject {
        val request = Request.Builder().url(environment.apiOrigin.trimEnd('/') + path)
            .apply { phoneHeaders().forEach { (k, v) -> header(k, v) }; session?.let { header("Authorization", "Bearer $it") } }
            .post(body.toString().toRequestBody(JSON_MEDIA)).build()
        return try {
            (http ?: defaultHttpClient()).newCall(request).execute().use { r ->
                val raw = r.body?.string().orEmpty()
                // A reply can arrive after another client signs out or signs in. Never retry it with
                // the new person's credential, publish its token, or end that newer sign-in.
                expectedSession?.let { withSession(it) {} }
                when {
                    signingIn && r.code in setOf(400, 401) -> {
                        if (PasswordChange.errorCode(raw) == PasswordChange.EXPIRED_CODE)
                            throw AuthFailure(AuthFailure.Kind.TEMPORARY_PASSWORD_EXPIRED)
                        throw AuthFailure(AuthFailure.Kind.INVALID_CREDENTIALS)
                    }
                    // FLD-014/E2E-004: the office revoked this phone; sign-in is refused and says so plainly.
                    signingIn && r.code == 403 -> {
                        val code = runCatching { JSONObject(raw).optJSONObject("error")?.optString("code") }.getOrNull()
                        if (code == PasswordChange.REQUIRED_CODE) throw AuthFailure(AuthFailure.Kind.PASSWORD_CHANGE_REQUIRED)
                        if (code in AuthFailure.REMOVED_CODES) {
                            notifyEnded(true)
                            throw AuthFailure(AuthFailure.Kind.REFUSED, removed = true)
                        }
                        throw AuthFailure(AuthFailure.Kind.REFUSED)
                    }
                    !signingIn && r.code in setOf(401, 403) -> {
                        // Sign-out already cleared its own credential before sending. A late refusal
                        // must not clear whatever another client has since saved.
                        if (path == SIGN_OUT) throw AuthFailure(AuthFailure.Kind.SESSION_EXPIRED)
                        val stamp = checkNotNull(expectedSession)
                        val code = runCatching { JSONObject(raw).optJSONObject("error")?.optString("code") }.getOrNull()
                        // SP-0186: a required new password is not an ended session; the session stays.
                        if (r.code == 403 && code == PasswordChange.REQUIRED_CODE) {
                            withSession(stamp) { PasswordChange.notifyRequired(true) }
                            throw AuthFailure(AuthFailure.Kind.PASSWORD_CHANGE_REQUIRED)
                        }
                        val removed = code in AuthFailure.REMOVED_CODES
                        runCatching { beforeSessionEndsSink?.invoke(stamp.token) }
                        withSession(stamp) { invalidateAccessToken(); vault.wipe() }
                        notifyEnded(removed)
                        throw AuthFailure(AuthFailure.Kind.SESSION_EXPIRED, removed = removed)
                    }
                    r.code == 403 -> throw AuthFailure(AuthFailure.Kind.REFUSED)
                    r.code == 429 -> throw AuthFailure(AuthFailure.Kind.RATE_LIMITED, AuthFailure.retryAfter(raw))
                    r.code !in 200..299 -> throw AuthFailure(AuthFailure.Kind.SERVER)
                }
                JSONObject(raw).also {
                    if (it.optInt("version") != 2) throw AuthFailure(AuthFailure.Kind.SERVER)
                }
            }
        } catch (_: IOException) { throw AuthFailure(AuthFailure.Kind.OFFLINE) }
        catch (_: JSONException) { throw AuthFailure(AuthFailure.Kind.SERVER) }
    }
    /** Every client in the process (main, chat, workers) records why the session ended, not only the one that saw it. */
    private fun notifyEnded(removed: Boolean) {
        runCatching { onSessionEnded?.invoke(removed) }
        runCatching { sessionEndedSink?.invoke(removed) }
    }
    private fun credential(o: JSONObject, name: String, prefix: String): String =
        (o.opt(name) as? String)?.takeIf { it.startsWith(prefix) && it.length in 5..MAX_SESSION_TOKEN_LENGTH &&
            it.none { c -> c.isWhitespace() || c.isISOControl() } } ?: throw AuthFailure(AuthFailure.Kind.SERVER)
    private fun requireExpiry(o: JSONObject, expiry: Long) {
        if (expiry <= o.getLong("serverTime")) throw AuthFailure(AuthFailure.Kind.SERVER)
    }
    // Use the received lifetime, not the difference between phone and server clocks.
    private fun localExpiry(o: JSONObject, expiry: Long): Long = Math.addExact(clock(), expiry - o.getLong("serverTime"))
    companion object {
        const val SIGN_IN = "/api/auth/sign-in"
        const val REFRESH_PATH = "/api/auth/refresh"
        const val SIGN_OUT = "/api/auth/sign-out"
        const val SESSION_HEADER = "set-auth-token" // legacy test fixture only; never read
        const val MAX_SESSION_TOKEN_LENGTH = 4096
        const val REFRESH_MARGIN_MS = 60_000L
        const val DEFAULT_LIFETIME_MS = 15 * 60_000L
        /**
         * FLD-014/E2E-004: process-wide record of why the session ended. The chat client keeps its own AuthClient; when
         * its refresh was the one the server refused with `device_revoked`, the reason was lost and the app said only
         * "Your session has ended". The app sets this once so whichever client sees the refusal records it.
         */
        @Volatile var beforeSessionEndsSink: ((String) -> Unit)? = null
        @Volatile var sessionEndedSink: ((removed: Boolean) -> Unit)? = null
        /** Legacy fixture utility, not used for v2 identity or access expiry. */
        fun expiryMillis(token: String): Long? = try {
            val claims = JSONObject(String(Base64.getUrlDecoder().decode(token.split('.')[1]), Charsets.UTF_8))
            if (claims.has("exp")) claims.getLong("exp") * 1000 else null
        } catch (_: Exception) { null }
    }
}
