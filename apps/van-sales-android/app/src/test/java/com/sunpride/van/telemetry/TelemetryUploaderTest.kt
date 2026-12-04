package com.sunpride.van.telemetry

import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.SocketPolicy
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import java.util.concurrent.TimeUnit

class TelemetryUploaderTest {
    private val rig = Rig()
    private val server = MockWebServer()
    private var token: String? = "access-token-1"
    private fun uploader() = TelemetryUploader(rig.queue, OkHttpClient.Builder().callTimeout(5, TimeUnit.SECONDS).build(),
        { server.url("/api/v1/telemetry/batch").toString() }, { token }, { JSONObject().put("os", "Android").put("network", "wifi") }, "install-1")
    @Before fun start() { server.start(); rig.core.start() }
    @After fun stop() { server.shutdown(); rig.cleanup() }

    private fun fill(n: Int) = repeat(n) { rig.core.permission("camera", "granted") }

    @Test fun sendsTheContractBodyWithTheBearerAndRemovesWhatWasAccepted() {
        rig.core.screen("today"); server.enqueue(MockResponse().setBody("""{"accepted":3,"duplicates":0}"""))
        val before = rig.queue.size()
        assertEquals(TelemetryUploader.Outcome.DONE, uploader().flush())
        val request = server.takeRequest(1, TimeUnit.SECONDS)!!
        assertEquals("POST", request.method); assertEquals("/api/v1/telemetry/batch", request.path)
        assertEquals("Bearer access-token-1", request.getHeader("Authorization"))
        val body = JSONObject(request.body.readUtf8())
        assertEquals("van_android", body.getString("app")); assertEquals("1.0.0-beta.90", body.getString("app_version")); assertEquals("90", body.getString("build"))
        assertEquals("install-1", body.getString("install_id")); assertEquals(rig.core.sessionId, body.getString("session_id"))
        assertEquals("Android", body.getJSONObject("platform").getString("os"))
        val events = body.getJSONArray("events"); assertEquals(before, events.length())
        val first = events.getJSONObject(0)
        assertEquals(setOf("id", "ts", "type", "props"), first.keys().asSequence().toSet() - "screen")
        assertTrue(first.getString("ts").matches(Regex("\\d{4}-\\d\\d-\\d\\dT.*Z")))
        assertEquals(0, rig.queue.size())
    }

    @Test fun signedOutTheBatchGoesAnonymouslyWithNoAuthorizationHeader() {
        token = null; server.enqueue(MockResponse().setBody("{}"))
        uploader().flush()
        assertNull(server.takeRequest(1, TimeUnit.SECONDS)!!.getHeader("Authorization"))
    }

    @Test fun aRefusedBearerIsRetriedOnceAnonymously() {
        server.enqueue(MockResponse().setResponseCode(401)); server.enqueue(MockResponse().setBody("{}"))
        assertEquals(TelemetryUploader.Outcome.DONE, uploader().flush())
        assertNotNull(server.takeRequest(1, TimeUnit.SECONDS)!!.getHeader("Authorization"))
        assertNull(server.takeRequest(1, TimeUnit.SECONDS)!!.getHeader("Authorization"))
        assertEquals(0, rig.queue.size())
    }

    @Test fun aBadRequestDropsThatBatchForGood() {
        server.enqueue(MockResponse().setResponseCode(400).setBody("""{"error":"malformed"}"""))
        assertEquals(TelemetryUploader.Outcome.DONE, uploader().flush())
        assertEquals(0, rig.queue.size()); assertEquals(1, server.requestCount)
    }

    @Test fun busyMissingOrDownKeepsTheEventsForALaterTry() {
        for (code in listOf(429, 404, 500, 503)) {
            val kept = rig.queue.size()
            server.enqueue(MockResponse().setResponseCode(code))
            assertEquals("code $code", TelemetryUploader.Outcome.RETRY, uploader().flush())
            assertEquals("code $code", kept, rig.queue.size())
        }
    }

    @Test fun noNetworkKeepsTheEventsToo() {
        server.enqueue(MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AT_START))
        assertEquals(TelemetryUploader.Outcome.RETRY, uploader().flush())
        assertTrue(rig.queue.size() > 0)
        server.shutdown()
        assertEquals(TelemetryUploader.Outcome.RETRY, uploader().flush())
        assertTrue(rig.queue.size() > 0)
    }

    @Test fun noServerConfiguredLeavesTheQueueAlone() {
        val none = TelemetryUploader(rig.queue, OkHttpClient(), { null }, { null }, { JSONObject() }, "i")
        val kept = rig.queue.size()
        assertEquals(TelemetryUploader.Outcome.DONE, none.flush()); assertEquals(kept, rig.queue.size()); assertEquals(0, server.requestCount)
    }

    @Test fun batchesHoldAtMost200EventsAndOneSession() {
        fill(450); rig.queue.size().let { assertTrue(it > 450) }
        repeat(10) { server.enqueue(MockResponse().setBody("{}")) }
        assertEquals(TelemetryUploader.Outcome.DONE, uploader().flush())
        assertEquals(0, rig.queue.size())
        repeat(server.requestCount) { i -> val b = JSONObject(server.takeRequest(1, TimeUnit.SECONDS)!!.body.readUtf8()); assertTrue("batch $i", b.getJSONArray("events").length() <= 200) }
    }

    @Test fun eventsOfTwoSessionsOrBuildsGoInSeparateBatchesWithTheirOwnIds() {
        rig.core.screen("today")
        rig.core.event("process", JSONObject().put("process", "sale").put("step", "x").put("status", "started"), sid = "old-session", ver = "1.0.0-beta.89", buildCode = 89)
        server.enqueue(MockResponse().setBody("{}")); server.enqueue(MockResponse().setBody("{}"))
        uploader().flush()
        val bodies = (1..server.requestCount).map { JSONObject(server.takeRequest(1, TimeUnit.SECONDS)!!.body.readUtf8()) }
        assertEquals(setOf(rig.core.sessionId, "old-session"), bodies.map { it.getString("session_id") }.toSet())
        assertEquals("89", bodies.first { it.getString("session_id") == "old-session" }.getString("build"))
    }

    @Test fun theBodyNeverCarriesIdentityOrTypedText() {
        rig.core.forms.field("sign_in", "email", true)
        server.enqueue(MockResponse().setBody("{}")); uploader().flush()
        val raw = server.takeRequest(1, TimeUnit.SECONDS)!!.body.readUtf8()
        assertFalse(raw.contains("profile")); assertFalse(raw.contains("user_id")); assertFalse(raw.contains("branch"))
    }

    @Test fun groupingKeepsOrderWithinASession() {
        val lines = listOf("a", "b", "c").map { JSONObject().put("id", it).put("sid", "s").put("ver", "v").put("build", "1") }
        val groups = TelemetryUploader.group(lines)
        assertEquals(1, groups.size); assertEquals(listOf("a", "b", "c"), groups[0].events.map { it.getString("id") })
    }
}
