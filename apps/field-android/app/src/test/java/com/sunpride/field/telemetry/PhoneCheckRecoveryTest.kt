package com.sunpride.field.telemetry

import com.sunpride.integrity.PhoneCommands
import kotlinx.coroutines.CancellationException
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Test
import java.util.Collections
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** Local HTTP classification proof; no phone or live-user evidence. */
class PhoneCheckRecoveryTest {
    private val server = MockWebServer().apply { start(System.getenv("SP_TEST_HTTP_PORT")?.toInt() ?: 0) }
    private val calls = Collections.synchronizedList(mutableListOf<Int>())
    private val client = OkHttpClient.Builder().addInterceptor(ApiCallInterceptor(
        { _, _, status, _, _ -> calls += status }, { 0L })).build()
    @After fun stop() { server.shutdown() }

    private fun ended(code: String = "unauthenticated", action: String = "reauthenticate") = JSONObject()
        .put("version", 2).put("error", JSONObject().put("code", code).put("action", action)).toString()
    private fun request(body: String = ended(), status: Int = 401, path: String = PhoneCommands.PATH,
        method: String = "POST"): String {
        server.enqueue(MockResponse().setResponseCode(status).setBody(body))
        val request = Request.Builder().url(server.url(path))
            .method(method, if (method == "GET") null else "{}".toRequestBody()).build()
        return client.newCall(request).execute().use { response ->
            assertEquals(status, response.code)
            response.body!!.string()
        }
    }

    @Test fun handledEndsAreRetainedAsLifecycleOutcomesOnlyAfterTheHandlerReturns() {
        var retired = false; var handled = 0
        PhoneCheckRecovery.track({ handled++ }) { recovery ->
            recovery.check({ retired }) {
                assertEquals(ended(), request(path = PhoneCommands.PATH + "?private=not-recorded"))
            }
            assertEquals(0, handled); assertTrue(calls.isEmpty())
            retired = true
        }
        assertEquals(1, handled); assertTrue(calls.isEmpty())
    }

    @Test fun untrackedOrStillUsableCredentialsRemainFailures() {
        var handled = 0
        request() // No command handler owns this request.
        PhoneCheckRecovery.track({ handled++ }) { request() } // Not its scoped exchange.
        PhoneCheckRecovery.track({ handled++ }) { recovery ->
            recovery.check({ false }) { request() }
            assertEquals(2, calls.size)
        }
        PhoneCheckRecovery.track({ handled++ }) { recovery ->
            recovery.check({ error("SAMPLE vault unreadable") }) { request() }
        }
        assertEquals(List(4) { 401 }, calls); assertEquals(0, handled)
    }

    @Test fun failedOrCancelledHandlersFlushTheRefusalEvenIfTheCredentialWasRetired() {
        var handled = 0
        for (failure in listOf(IllegalStateException("SAMPLE teardown failed"), CancellationException("cancelled"))) {
            val thrown = runCatching {
                PhoneCheckRecovery.track({ handled++ }) { recovery ->
                    recovery.check({ true }) { request() }
                    throw failure
                }
            }.exceptionOrNull()
            assertSame(failure, thrown)
        }
        assertEquals(listOf(401, 401), calls); assertEquals(0, handled)
    }

    @Test fun unknownUnreadableOversizedAndUnrelatedResponsesReportImmediatelyAndAreUnchanged() {
        val bodies = listOf(
            "", "not json", "{", "{}", "[]", ended() + "unreadable tail",
            """{"version":"2","error":{"code":"unauthenticated","action":"reauthenticate"}}""",
            """{"error":{"code":"unauthenticated","action":"reauthenticate"}}""",
            """{"version":1,"error":{"code":"unauthenticated","action":"reauthenticate"}}""",
            """{"version":2,"error":{"code":null,"action":"reauthenticate"}}""",
            """{"version":2,"error":{"code":"unauthenticated"}}""",
            ended("unknown"), ended(action = "retry"), ended(action = "hold"),
            " ".repeat(4096) + ended(), ended() + " ".repeat(4096),
        )
        val cases = bodies.map { Triple(it, 401, PhoneCommands.PATH) } + listOf(
            Triple(ended(), 400, PhoneCommands.PATH), Triple(ended(), 403, PhoneCommands.PATH),
            Triple(ended(), 429, PhoneCommands.PATH), Triple(ended(), 500, PhoneCommands.PATH),
            Triple(ended(), 503, PhoneCommands.PATH), Triple(ended(), 401, "/api/auth/refresh"),
            Triple(ended(), 401, PhoneCommands.PATH + "/other"),
            Triple(ended(), 401, "/api/v1/customers/example"),
        )
        var handled = 0
        for ((body, status, path) in cases) {
            calls.clear()
            PhoneCheckRecovery.track({ handled++ }) { recovery ->
                recovery.check({ true }) { assertEquals(body, request(body, status, path)) }
                assertEquals(listOf(status), calls)
            }
            assertEquals(listOf(status), calls)
        }
        calls.clear()
        PhoneCheckRecovery.track({ handled++ }) { recovery ->
            recovery.check({ true }) { assertEquals(ended(), request(method = "GET")) }
            assertEquals(listOf(401), calls)
        }
        assertEquals(0, handled)
    }

    @Test fun overlappingChecksCannotCertifyEachOthersRetirement() {
        val waiting = CountDownLatch(1); val resume = CountDownLatch(1)
        val executor = Executors.newSingleThreadExecutor()
        var handled = 0
        val unresolved = executor.submit {
            PhoneCheckRecovery.track({ error("Must not mark this check handled") }) { recovery ->
                recovery.check({ false }) { request() }
                waiting.countDown(); check(resume.await(5, TimeUnit.SECONDS))
            }
        }
        try {
            assertTrue(waiting.await(5, TimeUnit.SECONDS))
            PhoneCheckRecovery.track({ handled++ }) { recovery -> recovery.check({ true }) { request() } }
            assertEquals(1, handled); assertTrue(calls.isEmpty())
            resume.countDown(); unresolved.get(5, TimeUnit.SECONDS)
            assertEquals(listOf(401), calls)
            // The exchange context must also be removed from the caller thread.
            request(); assertEquals(listOf(401, 401), calls)
        } finally { resume.countDown(); executor.shutdownNow() }
    }

    @Test fun boundedBufferAndFailedLifecycleRecordingNeverLoseAnOriginalFailure() {
        var handled = 0
        PhoneCheckRecovery.track({ handled++ }) { recovery ->
            repeat(22) { recovery.check({ true }) { request() } }
            assertEquals(listOf(401), calls)
        }
        assertEquals(21, handled); assertEquals(listOf(401), calls)
        PhoneCheckRecovery.track({ error("SAMPLE telemetry unavailable") }) { recovery ->
            recovery.check({ true }) { assertEquals(ended(), request()) }
        }
        assertEquals(listOf(401, 401), calls)
    }
}
