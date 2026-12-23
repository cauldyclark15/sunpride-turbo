package com.sunpride.field.telemetry

import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class MeCallTimingTest {
    private val trace = "e6390837-5e47-45da-bdfc-70e7467b0b8f"
    private fun response(timing: String?, id: String? = trace): Response = Response.Builder()
        .request(Request.Builder().url("https://example.test/api/me").build()).protocol(Protocol.HTTP_1_1)
        .code(200).message("OK").apply {
            timing?.let { header("server-timing", it) }; id?.let { header("x-me-trace-id", it) }
            header("set-cookie", "SAMPLE-secret"); header("x-profile-id", "SAMPLE-person")
        }.build()

    @Test fun onlyFixedNumericTimingsAndAnUnrelatedTraceAreRecorded() {
        val timing = MeCallTiming.read(response("app;dur=22.1, auth;dur=12.2, access;dur=1.1, profile;dur=8.8, email;dur=99"))!!
        val p = timing.toProps(200, 13_393)
        assertEquals(setOf("endpoint", "method", "status", "duration_ms", "offline", "request_id", "app_ms", "auth_ms", "access_ms", "profile_ms"), p.keys().asSequence().toSet())
        assertEquals(trace, p.getString("request_id")); assertEquals(22.1, p.getDouble("app_ms"), 0.0)
        assertEquals(13_393L, p.getLong("duration_ms")); assertFalse(p.getBoolean("offline"))
        assertFalse(p.toString().contains("SAMPLE"))
    }

    @Test fun absentOversizedInvalidOrDuplicateTotalTimingFallsBackToTheOriginalEvent() {
        listOf(null, "", "app;dur=NaN", "app;dur=Infinity", "app;dur=-1", "app;dur=300001", "app;dur=1,app;dur=2", "x".repeat(4097))
            .forEach { assertNull(MeCallTiming.read(response(it))) }
        val p = MeCallTiming.read(response("app;dur=2, auth;dur=-1, profile;dur=Infinity", "SAMPLE-secret"))!!.toProps(403, 4000)
        assertFalse(p.has("request_id")); assertFalse(p.has("auth_ms")); assertFalse(p.has("profile_ms"))
        assertEquals(403, p.getInt("status"))
    }

    @Test fun slowAccountResponseIsEnrichedOnceAndFastSuccessOtherRoutesAndOldServersAreUnchanged() {
        val server = MockWebServer()
        server.start(System.getenv("SP_TEST_HTTP_PORT")?.toInt() ?: 0)
        try {
            var clock = 0L
            var step = 4000L
            val original = mutableListOf<List<Any>>()
            val enriched = mutableListOf<JSONObject>()
            val client = OkHttpClient.Builder().addInterceptor(ApiCallInterceptor(
                { e, m, s, d, o -> original += listOf(e, m, s, d, o) },
                { clock.also { clock += step } },
                { s, d, t -> enriched += t.toProps(s, d) })).build()
            fun get(path: String, diagnostics: Boolean = true, status: Int = 200) {
                server.enqueue(MockResponse().setResponseCode(status).setBody("unchanged").apply {
                    if (diagnostics) { setHeader("server-timing", "app;dur=12.5, auth;dur=8.0"); setHeader("x-me-trace-id", trace) }
                })
                client.newCall(Request.Builder().url(server.url(path)).build()).execute().use {
                    assertEquals(status, it.code); assertEquals("unchanged", it.body!!.string())
                }
            }
            get("/api/me")
            assertEquals(1, enriched.size); assertTrue(original.isEmpty())
            assertEquals(4000L, enriched.single().getLong("duration_ms")); assertEquals(12.5, enriched.single().getDouble("app_ms"), 0.0)
            get("/api/me", diagnostics = false)
            get("/api/v1/customers")
            assertEquals(2, original.size)
            step = 10L
            get("/api/me")
            assertEquals(1, enriched.size); assertEquals(2, original.size)
            get("/api/me", status = 403)
            assertEquals(2, enriched.size); assertEquals(403, enriched.last().getInt("status"))
        } finally { server.shutdown() }
    }

    @Test fun diagnosticRecorderFailureDoesNotBreakAnAccountResponse() {
        val server = MockWebServer()
        server.start(System.getenv("SP_TEST_HTTP_PORT")?.toInt() ?: 0)
        try {
            var clock = 0L
            val client = OkHttpClient.Builder().addInterceptor(ApiCallInterceptor({ _, _, _, _, _ -> },
                { clock.also { clock += 4000 } }, { _, _, _ -> error("SAMPLE sink unavailable") })).build()
            server.enqueue(MockResponse().setBody("unchanged").setHeader("server-timing", "app;dur=1.0"))
            client.newCall(Request.Builder().url(server.url("/api/me")).build()).execute().use {
                assertEquals("unchanged", it.body!!.string())
            }
        } finally { server.shutdown() }
    }
}
