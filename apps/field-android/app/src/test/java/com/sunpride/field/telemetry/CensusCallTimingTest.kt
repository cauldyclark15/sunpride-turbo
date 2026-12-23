package com.sunpride.field.telemetry

import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.SocketPolicy
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.IOException

class CensusCallTimingTest {
    private val path = "/api/v1/masters/census/my-changes"
    private val trace = "e6390837-5e47-45da-bdfc-70e7467b0b8f"
    private fun response(timing: String, id: String = trace, route: String = path): Response = Response.Builder()
        .request(Request.Builder().url("https://example.test$route?ignored=SAMPLE-private").build())
        .protocol(Protocol.HTTP_1_1).code(200).message("OK")
        .header("server-timing", timing).header("x-census-trace-id", id)
        .header("x-me-trace-id", "SAMPLE-private").header("set-cookie", "SAMPLE-secret").build()

    @Test fun personalCustomerTimingsKeepTheExactEndpointAndOnlyItsOwnAllowlistedFields() {
        val p = MeCallTiming.read(response("app;dur=22.1, auth;dur=12.2, access;dur=1.1, edits;dur=0.2, states;dur=8.0, customers;dur=0.1, profile;dur=77, email;dur=99"))!!.toProps(200, 18_357)
        assertEquals(setOf("endpoint", "method", "status", "duration_ms", "offline", "request_id", "app_ms", "auth_ms", "access_ms", "edits_ms", "states_ms", "customers_ms"), p.keys().asSequence().toSet())
        assertEquals("GET $path", p.getString("endpoint")); assertEquals(trace, p.getString("request_id"))
        assertEquals(18_357L, p.getLong("duration_ms")); assertEquals(8.0, p.getDouble("states_ms"), 0.0)
        assertFalse(p.toString().contains("SAMPLE")); assertFalse(p.toString().contains("?"))
        assertNull(MeCallTiming.read(response("app;dur=1.0", route = "/api/v1/customers")))
        val account = MeCallTiming.read(response("app;dur=1.0, edits;dur=4.0", route = "/api/me"))!!.toProps(200, 4000)
        assertFalse(account.has("edits_ms")); assertFalse(account.has("request_id"))
    }

    @Test fun malformedCustomerDiagnosticsFallBackOrDropOnlyTheInvalidOptionalFields() {
        for (value in listOf("", "app;dur=NaN", "app;dur=-1", "app;dur=300001", "app;dur=1,app;dur=2", "x".repeat(4097)))
            assertNull(MeCallTiming.read(response(value)))
        val p = MeCallTiming.read(response("app;dur=2, states;dur=-1, edits;dur=Infinity, customers;dur=1,customers;dur=2", id = "SAMPLE-private"))!!.toProps(403, 4000)
        assertEquals(403, p.getInt("status")); assertFalse(p.has("request_id"))
        assertFalse(p.has("states_ms")); assertFalse(p.has("edits_ms")); assertFalse(p.has("customers_ms"))
    }

    @Test fun slowAndRefusedCustomerResponsesAreEnrichedOnceWithoutChangingFastOldOrNoResponseEvents() {
        val server = MockWebServer()
        server.start(System.getenv("SP_TEST_HTTP_PORT")?.toInt() ?: 0)
        try {
            var clock = 0L
            var step = 4000L
            val original = mutableListOf<List<Any>>()
            val enriched = mutableListOf<JSONObject>()
            val client = OkHttpClient.Builder().retryOnConnectionFailure(false).addInterceptor(ApiCallInterceptor(
                { e, m, s, d, o -> original += listOf(e, m, s, d, o) },
                { clock.also { clock += step } },
                { s, d, t -> enriched += t.toProps(s, d) })).build()
            fun get(diagnostics: Boolean = true, status: Int = 200) {
                server.enqueue(MockResponse().setResponseCode(status).setBody("unchanged").apply {
                    if (diagnostics) { setHeader("server-timing", "app;dur=12.5, states;dur=8.0"); setHeader("x-census-trace-id", trace) }
                })
                client.newCall(Request.Builder().url(server.url(path)).build()).execute().use {
                    assertEquals(status, it.code); assertEquals("unchanged", it.body!!.string())
                }
            }
            get()
            assertEquals(1, enriched.size); assertTrue(original.isEmpty())
            assertEquals("GET $path", enriched.single().getString("endpoint"))
            assertEquals(4000L, enriched.single().getLong("duration_ms")); assertEquals(12.5, enriched.single().getDouble("app_ms"), 0.0)
            get(diagnostics = false)
            assertEquals(1, original.size)
            step = 10L
            get()
            assertEquals(1, enriched.size); assertEquals(1, original.size)
            get(status = 403)
            assertEquals(2, enriched.size); assertEquals(403, enriched.last().getInt("status"))
            step = 4000L
            server.enqueue(MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST))
            try {
                client.newCall(Request.Builder().url(server.url(path)).build()).execute().close()
                fail("Expected a no-response transport failure")
            } catch (_: IOException) { }
            assertEquals(2, original.size); assertEquals(2, enriched.size)
            assertEquals(listOf("GET $path", "GET", 0, 4000L, true), original.last())
        } finally { server.shutdown() }
    }

    @Test fun aBrokenCustomerDiagnosticRecorderDoesNotChangeTheResponse() {
        val server = MockWebServer()
        server.start(System.getenv("SP_TEST_HTTP_PORT")?.toInt() ?: 0)
        try {
            var clock = 0L
            val client = OkHttpClient.Builder().addInterceptor(ApiCallInterceptor({ _, _, _, _, _ -> },
                { clock.also { clock += 4000 } }, { _, _, _ -> error("SAMPLE sink unavailable") })).build()
            server.enqueue(MockResponse().setBody("unchanged").setHeader("server-timing", "app;dur=1.0"))
            client.newCall(Request.Builder().url(server.url(path)).build()).execute().use {
                assertEquals(200, it.code); assertEquals("unchanged", it.body!!.string())
            }
        } finally { server.shutdown() }
    }
}
