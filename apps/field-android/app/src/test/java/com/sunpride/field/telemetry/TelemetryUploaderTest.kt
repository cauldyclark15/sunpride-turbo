package com.sunpride.field.telemetry

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** SP-0277: batches of at most 200, drop on 400, keep and back off on 404/429/5xx/offline, anonymous after 401. */
class TelemetryUploaderTest {
    @get:Rule val folder = TemporaryFolder()
    private var now = 1_000_000_000_000L
    private var nextAt = 0L
    private var failures = 0
    private val sent = mutableListOf<Pair<JSONObject, Boolean>>()

    private fun queue(count: Int, session: (Int) -> String = { "s1" }) = TelemetryQueue(folder.newFile(), clock = { now }).apply {
        (1..count).forEach { append(TelemetryEvent("e$it", now, "screen_view", "home", JSONObject(), session(it), "1.0.0-beta.9", "9")) }
    }
    private fun uploader(q: TelemetryQueue, answer: (Boolean) -> Int) = TelemetryUploader(q,
        { first -> JSONObject().put("app", Telemetry.APP).put("app_version", first.appVersion).put("build", first.build)
            .put("install_id", "i").put("session_id", first.sessionId).put("platform", JSONObject().put("os", "Android")) },
        { body, auth -> sent += JSONObject(body) to auth; answer(auth) }, { now }, { nextAt to failures }, { at, f -> nextAt = at; failures = f })

    @Test fun sendsEverythingInBatchesOfAtMostTwoHundred() {
        val q = queue(450)
        assertEquals(TelemetryUploader.Result.DONE, uploader(q) { 200 }.run())
        assertEquals(listOf(200, 200, 50), sent.map { it.first.getJSONArray("events").length() })
        assertEquals(0, q.size())
        val body = sent[0].first
        assertEquals("field_android", body.getString("app")); assertEquals("s1", body.getString("session_id"))
        assertFalse(body.getJSONArray("events").getJSONObject(0).has("session_id"))
    }

    @Test fun aBatchHoldsOneSession() {
        val q = queue(4) { if (it <= 2) "a" else "b" }
        uploader(q) { 200 }.run()
        assertEquals(listOf("a", "b"), sent.map { it.first.getString("session_id") })
    }

    @Test fun aMalformedBatchIsDroppedNotRetried() {
        val q = queue(3)
        assertEquals(TelemetryUploader.Result.DONE, uploader(q) { 400 }.run())
        assertEquals(0, q.size()); assertEquals(0, failures)
    }

    @Test fun rateLimitServerErrorsMissingEndpointAndOfflineKeepTheEventsAndBackOff() {
        for (status in listOf(429, 500, 503, 404, UploadPolicy.OFFLINE)) {
            sent.clear(); nextAt = 0; failures = 0
            val q = queue(5)
            assertEquals("status $status", TelemetryUploader.Result.RETRY, uploader(q) { status }.run())
            assertEquals(5, q.size()); assertEquals(1, failures); assertEquals(now + 30_000, nextAt)
            assertEquals("waits until the backoff ends", TelemetryUploader.Result.WAIT, uploader(q) { 200 }.run())
            now += 30_000
            assertEquals(TelemetryUploader.Result.RETRY, uploader(q) { status }.run())
            assertEquals(2, failures); assertEquals(now + 60_000, nextAt)
        }
    }

    @Test fun aRefusedBearerIsRetriedOnceAnonymously() {
        val q = queue(2)
        assertEquals(TelemetryUploader.Result.DONE, uploader(q) { auth -> if (auth) 401 else 200 }.run())
        assertEquals(listOf(true, false), sent.map { it.second })
        assertEquals(0, q.size())
    }

    @Test fun backoffDoublesAndIsCapped() {
        assertEquals(0, UploadPolicy.backoffMs(0))
        assertEquals(30_000, UploadPolicy.backoffMs(1))
        assertEquals(120_000, UploadPolicy.backoffMs(3))
        assertEquals(6 * 60 * 60_000L, UploadPolicy.backoffMs(40))
        assertTrue(UploadPolicy.decide(204) == UploadPolicy.Decision.SENT)
    }
}
