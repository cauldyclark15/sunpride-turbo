package com.sunpride.field.telemetry

import okhttp3.OkHttpClient
import okhttp3.Request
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
