package com.sunpride.field.auth

import com.sunpride.field.AppEnvironment
import com.sunpride.field.device.DeviceSigner
import com.sunpride.field.device.RequestSigner
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.IOException

/** Cookie-free v2 HTTP. Session credentials never leave AuthClient; only access tokens reach this seam. */
class NativeApi(private val environment: AppEnvironment, private val auth: AuthClient,
    private val http: OkHttpClient? = null) {
    private val catalogueImages by lazy { com.sunpride.catalogue.CatalogueHttp(http ?: defaultHttpClient()) }
    fun image(image:com.sunpride.catalogue.CatalogueImage):ByteArray? =
        if(!environment.isReady)null else catalogueImages.fetch(environment.apiOrigin,image,auth::accessToken,auth::invalidateAccessToken)
    var onDeviceControl: ((JSONObject) -> Unit)? = null
    fun me(publicKey: String? = null): JSONObject = request("GET", "/api/me", null, publicKey = publicKey)
    fun post(path: String, body: JSONObject): JSONObject {
        val timing = if(path == "/api/devices/challenge") com.sunpride.field.storage.SaveTiming.started() else null
        val response = request("POST", path, JSONObject(body.toString()).apply {
            if(path == "/api/devices/challenge") { put("integrity",com.sunpride.integrity.DeviceIntegrity.report()); if(timing!=null)put("saveTiming",true) }
        }.toString().toByteArray())
        if(path == "/api/devices/challenge") runCatching { com.sunpride.field.storage.SaveTiming.observed(body.optString("deviceId"),response,timing) }
        return response
    }
    fun get(path: String): JSONObject = request("GET", path, null)
    fun signed(path: String, body: JSONObject, signer: DeviceSigner, deviceId: String): JSONObject =
        request("POST", path, body.toString().toByteArray(Charsets.UTF_8), signer, deviceId)

    private fun request(method: String, path: String, bytes: ByteArray?, signer: DeviceSigner? = null,
        deviceId: String? = null, publicKey: String? = null): JSONObject {
        if (!environment.isReady) throw AuthFailure(AuthFailure.Kind.NOT_CONFIGURED)
        for (attempt in 0..1) {
            val token = auth.accessToken(attempt > 0)
            val proof = if (signer == null) emptyMap() else {
                val ch = post("/api/devices/challenge", JSONObject().put("version", 2).put("deviceId", deviceId))
                RequestSigner.headers(signer, requireNotNull(deviceId), path, requireNotNull(bytes),
                    ch.getString("nonce"), ch.getLong("serverTime"))
            }
            val request = Request.Builder().url(environment.apiOrigin.trimEnd('/') + path)
                .header("Authorization", "Bearer $token").header("X-App", APP)
                .apply { auth.deviceKeyId()?.let { header("X-Device-Key-Id", it) }; proof.forEach { (k, v) -> header(k, v) } }
                .apply { publicKey?.let { header("X-Device-Public-Key", it) } }
                .method(method, bytes?.toRequestBody(JSON_MEDIA)).build()
            try {
                (http ?: defaultHttpClient()).newCall(request).execute().use { response ->
                    if (response.code == 401) {
                        auth.invalidateAccessToken()
                        if (attempt == 1) throw AuthFailure(AuthFailure.Kind.SESSION_EXPIRED)
                    } else {
                        val o = runCatching { JSONObject(response.body?.string().orEmpty()) }.getOrNull()
                            ?: throw AuthFailure(AuthFailure.Kind.SERVER)
                        if (response.code !in 200..299) {
                            if (response.code == 429) throw AuthFailure(AuthFailure.Kind.RATE_LIMITED, AuthFailure.retryAfter(response.body?.string()))
                            if (response.code >= 500) throw AuthFailure(AuthFailure.Kind.SERVER)
                            // SP-0186: any call refused for a required new password routes to that screen.
                            if (response.code == 403 && o.optJSONObject("error")?.optString("code") == PasswordChange.REQUIRED_CODE) {
                                PasswordChange.notifyRequired(true)
                                throw AuthFailure(AuthFailure.Kind.PASSWORD_CHANGE_REQUIRED)
                            }
                            throw ServerError(o.optJSONObject("error")?.optString("code"))
                        }
                        if (o.optInt("version") != 2 && path.startsWith("/api/v1/").not())
                            throw AuthFailure(AuthFailure.Kind.SERVER)
                        if (path == "/api/me") {
                            // SP-0186: /api/me stays open while a new password is required; it carries the flag.
                            val mustChange = o.optBoolean("mustChangePassword", false)
                            PasswordChange.notifyRequired(mustChange)
                            if (mustChange) throw AuthFailure(AuthFailure.Kind.PASSWORD_CHANGE_REQUIRED)
                        }
                        if (path == "/api/me" && o.optJSONObject("deviceControl") != null) onDeviceControl?.invoke(o)
                        return o
                    }
                }
            } catch (_: IOException) { throw AuthFailure(AuthFailure.Kind.OFFLINE) }
        }
        throw AuthFailure(AuthFailure.Kind.SESSION_EXPIRED)
    }
    companion object { const val APP = "field-android" }
}
