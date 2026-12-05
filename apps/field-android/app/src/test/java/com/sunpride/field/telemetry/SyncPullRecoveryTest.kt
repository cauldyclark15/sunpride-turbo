package com.sunpride.field.telemetry

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Test

class SyncPullRecoveryTest {
    private val server = MockWebServer().apply { start() }
    private val calls = java.util.Collections.synchronizedList(mutableListOf<Int>())
    private val client = OkHttpClient.Builder().addInterceptor(ApiCallInterceptor({ _, _, status, _, _ -> calls += status })).build()
    @After fun stop() { server.shutdown() }

    private fun error(code: String = "rebootstrap_required", action: String = "rebootstrap") = JSONObject()
        .put("version", 2).put("error", JSONObject().put("code", code).put("action", action)).toString()
    private fun request(body: String = error(), path: String = "/api/sync/pull", status: Int = 409, method: String = "POST"): String {
        server.enqueue(MockResponse().setResponseCode(status).setBody(body))
        val request = Request.Builder().url(server.url(path)).method(method, if (method == "GET") null else "{}".toRequestBody()).build()
        return client.newCall(request).execute().use { it.body!!.string() }
    }

    @Test fun onlyACompletedRecoverySuppressesTheIntermediateFailureAndLeavesTheBodyIntact() = runBlocking {
        for (code in listOf("cursor_invalid", "cursor_expired", "scope_changed", "snapshot_changed", "rebootstrap_required")) {
            SyncPullRecovery.track { recovery ->
                withContext(Dispatchers.IO) { assertEquals(error(code), request(error(code))) }
                assertTrue(calls.isEmpty())
                recovery.recovered()
            }
            assertTrue(calls.isEmpty())
        }
        // No recovery window: other readers of the very same endpoint still report the failure.
        request()
        assertEquals(listOf(409), calls)
    }

    @Test fun unfinishedThrownAndCancelledRecoveriesKeepTheirOriginalFailures() = runBlocking {
        SyncPullRecovery.track { request(); assertTrue(calls.isEmpty()) }
        assertEquals(listOf(409), calls)
        for (failure in listOf(IllegalStateException("refresh failed"), CancellationException("cancelled"))) {
            calls.clear()
            try {
                SyncPullRecovery.track { recovery ->
                    request()
                    recovery.recovered() // Even a later exception must not certify recovery.
                    throw failure
                }
            } catch (e: Exception) {
                // Coroutine stack-trace recovery may copy the exception across withContext.
                assertEquals(failure.javaClass, e.javaClass)
                assertEquals(failure.message, e.message)
            }
            assertEquals(listOf(409), calls)
        }
    }

    @Test fun realRefusalsUnknownConflictsAndMalformedBodiesAreNeverHidden() = runBlocking {
        val cases = listOf(
            Triple(error(), "/api/sync/push", 409),
            Triple(error("device_revoked", "hold"), "/api/sync/pull", 409),
            Triple(error("unknown", "rebootstrap"), "/api/sync/pull", 409),
            Triple(error(action = "hold"), "/api/sync/pull", 409),
            Triple("{bad json", "/api/sync/pull", 409),
            Triple(" ".repeat(4096) + error(), "/api/sync/pull", 409),
            Triple(error(), "/api/sync/pull", 403),
            Triple(error(), "/api/sync/pull", 500),
        )
        for ((body, path, status) in cases) {
            calls.clear()
            SyncPullRecovery.track { recovery ->
                assertEquals(body, request(body, path, status))
                assertEquals(listOf(status), calls) // immediate, not merely flushed at the end
                recovery.recovered()
            }
            assertEquals(listOf(status), calls)
        }
        calls.clear()
        SyncPullRecovery.track { recovery -> request(method = "GET"); recovery.recovered() }
        assertEquals(listOf(409), calls)
    }

    @Test fun concurrentRunsDoNotCertifyEachOthersRecovery() = runBlocking {
        val waiting = CompletableDeferred<Unit>(); val release = CompletableDeferred<Unit>()
        val failed = async(Dispatchers.IO) {
            SyncPullRecovery.track { request(); waiting.complete(Unit); release.await() }
        }
        waiting.await()
        SyncPullRecovery.track { recovery -> withContext(Dispatchers.IO) { request() }; recovery.recovered() }
        assertTrue(calls.isEmpty())
        release.complete(Unit); failed.await()
        assertEquals(listOf(409), calls)
    }

    @Test fun bufferingIsBoundedAndNeverDropsOverflow() = runBlocking {
        SyncPullRecovery.track {
            repeat(5) { request() }
            assertEquals(listOf(409), calls)
        }
        assertEquals(List(5) { 409 }, calls)
    }
}
