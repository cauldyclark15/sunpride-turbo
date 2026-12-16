package com.sunpride.field.telemetry

import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

/** SP-0277: only failed or slow API calls are recorded, as templates; the telemetry upload never reports itself. */
class ApiCallInterceptorTest {
    private val server = MockWebServer().apply { start() }
    private val calls = mutableListOf<List<Any>>()
    private var clock = 0L
    private val client = OkHttpClient.Builder().addInterceptor(ApiCallInterceptor({ e, m, s, d, o -> calls += listOf(e, m, s, d, o) },
        { clock.also { clock += 10 } })).build()
    @After fun stop() { runCatching { server.shutdown() } }

    private fun get(path: String) = client.newCall(Request.Builder().url(server.url(path)).build()).execute().close()

    private fun refusal(code: String = "invalid_credentials") = JSONObject().put("version", 2)
        .put("error", JSONObject().put("code", code).put("action", "reauthenticate")).toString()

    private fun respond(body: String, status: Int = 401, path: String = "/api/auth/sign-in", method: String = "POST",
        http: OkHttpClient = client): String {
        server.enqueue(MockResponse().setResponseCode(status).setBody(body))
        val request = Request.Builder().url(server.url(path))
            .method(method, if (method == "GET") null else "{}".toRequestBody()).build()
        return http.newCall(request).execute().use { response ->
            assertEquals(status, response.code)
            response.body!!.string()
        }
    }

    @Test fun incorrectCredentialsAreNotFailedSavesAndTheirResponseIsUnchanged() {
        val body = refusal()
        assertEquals(body, respond(body))
        assertEquals(body, respond(body, path = "/api/auth/sign-in?retry=1"))
        assertTrue(calls.isEmpty())
    }

    @Test fun aSlowIncorrectPasswordStillIsNotAFailedSave() {
        val slow = OkHttpClient.Builder().addInterceptor(ApiCallInterceptor({ e, m, s, d, o -> calls += listOf(e, m, s, d, o) },
            { clock.also { clock += 3_500 } })).build()
        assertEquals(refusal(), respond(refusal(), http = slow))
        assertTrue(calls.isEmpty())
    }

    @Test fun onlyConfirmedIncorrectSignInDetailsAreExcluded() {
        val cases = listOf(
            Triple(refusal("unauthenticated"), 401, "/api/auth/sign-in"),
            Triple(refusal("session_invalid"), 401, "/api/auth/sign-in"),
            Triple(refusal("temporary_password_expired"), 401, "/api/auth/sign-in"),
            Triple(refusal("device_revoked"), 403, "/api/auth/sign-in"),
            Triple(refusal("rate_limited"), 429, "/api/auth/sign-in"),
            Triple(refusal(), 400, "/api/auth/sign-in"),
            Triple(refusal(), 403, "/api/auth/sign-in"),
            Triple(refusal(), 500, "/api/auth/sign-in"),
            Triple(refusal(), 401, "/api/auth/refresh"),
            Triple(refusal(), 401, "/api/auth/sign-in/other"),
        )
        for ((body, status, path) in cases) {
            calls.clear()
            assertEquals(body, respond(body, status, path))
            assertEquals(listOf(listOf<Any>("POST $path", "POST", status, 10L, false)), calls)
        }
        calls.clear()
        assertEquals(refusal(), respond(refusal(), method = "GET"))
        assertEquals(listOf(listOf<Any>("GET /api/auth/sign-in", "GET", 401, 10L, false)), calls)
    }

    @Test fun unreadableMissingUnknownAndOversizedRefusalsAreStillRecordedWithoutTheirContents() {
        val bodies = listOf(
            "", "not json", "{", "{}", "[]", refusal() + "unreadable tail",
            """{"version":"2","error":{"code":"invalid_credentials"}}""",
            """{"error":{"code":"invalid_credentials"}}""",
            """{"version":1,"error":{"code":"invalid_credentials"}}""",
            """{"version":2,"error":{}}""",
            """{"version":2,"error":{"code":null}}""",
            """{"version":2,"error":{"code":"unknown_refusal"}}""",
            " ".repeat(4096) + refusal(),
            refusal() + " ".repeat(4096),
            JSONObject().put("version", 2).put("error", JSONObject().put("code", "invalid_credentials")
                .put("message", "private@example.test".repeat(300))).toString(),
        )
        for (body in bodies) {
            calls.clear()
            assertEquals(body, respond(body))
            assertEquals(listOf(listOf<Any>("POST /api/auth/sign-in", "POST", 401, 10L, false)), calls)
        }
    }

    @Test fun telemetryCallbackFailureCannotChangeTheResponse() {
        val broken = OkHttpClient.Builder().addInterceptor(ApiCallInterceptor({ _, _, _, _, _ -> error("telemetry unavailable") })).build()
        assertEquals(refusal("session_invalid"), respond(refusal("session_invalid"), http = broken))
    }

    @Test fun failuresAreRecordedAndFastSuccessesAreNot() {
        server.enqueue(MockResponse().setResponseCode(200))
        server.enqueue(MockResponse().setResponseCode(503))
        server.enqueue(MockResponse().setResponseCode(500))
        get("/api/me"); get("/api/v1/customers/12345/amend"); get(Telemetry.PATH)
        assertEquals(listOf(listOf<Any>("GET /api/v1/customers/:id/amend", "GET", 503, 10L, false)), calls)
    }

    @Test fun aSlowCallIsRecorded() {
        server.enqueue(MockResponse().setResponseCode(200))
        val slow = OkHttpClient.Builder().addInterceptor(ApiCallInterceptor({ e, _, s, d, _ -> calls += listOf(e, s, d) },
            { clock.also { clock += 3_500 } })).build()
        slow.newCall(Request.Builder().url(server.url("/api/sync/pull")).build()).execute().close()
        assertEquals(listOf(listOf<Any>("GET /api/sync/pull", 200, 3_500L)), calls)
    }

    @Test fun noConnectionIsRecordedAsOfflineAndStillThrows() {
        server.shutdown()
        val thrown = runCatching { get("/api/me") }.exceptionOrNull()
        assertTrue(thrown is IOException)
        assertEquals(true, calls.single()[4]); assertEquals(0, calls.single()[2])
    }
}
