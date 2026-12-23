package com.sunpride.field.auth

import com.sunpride.field.AppEnvironment
import com.sunpride.field.telemetry.ApiCallInterceptor
import kotlinx.coroutines.CancellationException
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Collections
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.TimeUnit

/** SP-0365: production auth/vault/interceptor, sample HTTP only; no phone or live account. */
class AuthRefreshConcurrencyTest {
    private val server = MockWebServer().apply { start(System.getenv("SP_TEST_HTTP_PORT")?.toInt() ?: 0) }
    private val environment = AppEnvironment(server.url("/").toString().trimEnd('/'))
    private val plain = InMemorySessionVault()
    private val sealed = InMemorySealedTokenStore()
    private val memory = SessionMemory()
    private fun vault() = LockableSessionVault(plain, sealed, memory)
    private val firstVault = vault()
    private val secondVault = vault()
    private val failures = Collections.synchronizedList(mutableListOf<Int>())
    private val ended = Collections.synchronizedList(mutableListOf<Boolean>())
    private val http = OkHttpClient.Builder().addInterceptor(ApiCallInterceptor({ _, _, status, _, _ -> failures += status })).build()
    private val now = 1_780_000_000_000L
    private fun client(vault: SessionVault) = AuthClient(environment, vault, http, clock = { now }, phoneHeaders = { emptyMap() })
        .also { it.onSessionEnded = { removed -> ended += removed } }
    private val first = client(firstVault)
    private val second = client(secondVault)
    private val executor = Executors.newFixedThreadPool(2)
    private val started = CountDownLatch(1)
    private val release = CountDownLatch(1)

    @After fun stop() {
        release.countDown()
        executor.shutdownNow()
        executor.awaitTermination(5, TimeUnit.SECONDS)
        server.shutdown()
    }

    private fun tokens(access: String = "spa_shared") = JSONObject()
        .put("version", 2).put("serverTime", now).put("sessionToken", "sps_sample")
        .put("sessionExpiresAt", now + 604_800_000).put("accessToken", access)
        .put("accessExpiresAt", now + 900_000).toString()

    private fun holdRefresh(status: Int = 200, body: String = tokens()) {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                if (request.path == AuthClient.REFRESH_PATH) {
                    started.countDown()
                    check(release.await(5, TimeUnit.SECONDS)) { "Sample refresh was not released" }
                    return MockResponse().setResponseCode(status).setBody(body)
                }
                return MockResponse().setBody(tokens("spa_new_sign_in"))
            }
        }
    }

    /** Wait until the other caller has either joined the flight or reproduced a duplicate HTTP request. */
    private fun overlap(action: () -> String): Future<Result<String>> {
        val entered = CountDownLatch(1)
        var thread: Thread? = null
        val pending = executor.submit<Result<String>> {
            thread = Thread.currentThread()
            entered.countDown()
            runCatching(action)
        }
        assertTrue(entered.await(2, TimeUnit.SECONDS))
        val until = System.nanoTime() + TimeUnit.SECONDS.toNanos(2)
        while (System.nanoTime() < until) {
            if (server.requestCount >= 2 || thread?.stackTrace?.any { it.className == "com.sunpride.field.auth.SessionRefresh" } == true)
                return pending
            Thread.sleep(5)
        }
        throw AssertionError("The second auth caller did not reach refresh")
    }

    @Test fun overlappingClientsShareOneRefreshAndEachCachesTheReply() {
        firstVault.saveSession("sps_sample")
        holdRefresh()
        val owner = executor.submit<String> { first.accessToken() }
        assertTrue(started.await(2, TimeUnit.SECONDS))
        val waiter = overlap { second.accessToken() }
        release.countDown()
        assertEquals("spa_shared", owner.get(5, TimeUnit.SECONDS))
        assertEquals("spa_shared", waiter.get(5, TimeUnit.SECONDS).getOrThrow())
        assertEquals("spa_shared", first.accessToken())
        assertEquals("spa_shared", second.accessToken())
        assertEquals(1, server.requestCount)
        assertTrue(failures.isEmpty())
    }

    @Test fun overlappingForcedRefreshesAlsoShareOneExchange() {
        firstVault.saveSession("sps_sample")
        holdRefresh()
        val owner = executor.submit<String> { first.accessToken(true) }
        assertTrue(started.await(2, TimeUnit.SECONDS))
        val waiter = overlap { second.accessToken(true) }
        release.countDown()
        assertEquals("spa_shared", owner.get(5, TimeUnit.SECONDS))
        assertEquals("spa_shared", waiter.get(5, TimeUnit.SECONDS).getOrThrow())
        assertEquals(1, server.requestCount)
    }

    @Test fun concurrentUnauthorizedRefreshIsSentAndReportedOnce() = refusal(401, "session_invalid", false)
    @Test fun concurrentRemovedPhoneRefreshStillEndsSignInAndNamesRemoval() = refusal(403, "device_revoked", true)

    private fun refusal(status: Int, code: String, removed: Boolean) {
        firstVault.saveSession("sps_sample")
        firstVault.deviceId = "sample-phone"
        holdRefresh(status, """{"version":2,"error":{"code":"$code"}}""")
        val owner = executor.submit<Result<String>> { runCatching { first.accessToken() } }
        assertTrue(started.await(2, TimeUnit.SECONDS))
        val waiter = overlap { second.accessToken() }
        release.countDown()
        val failure = owner.get(5, TimeUnit.SECONDS).exceptionOrNull() as AuthFailure
        assertEquals(AuthFailure.Kind.SESSION_EXPIRED, failure.kind)
        assertEquals(removed, failure.removed)
        val other = waiter.get(5, TimeUnit.SECONDS).exceptionOrNull()
        assertTrue(other is CancellationException || other is AuthFailure)
        assertNull(firstVault.readSession())
        assertNull(secondVault.deviceId)
        assertEquals(listOf(removed), ended)
        assertEquals(listOf(status), failures) // Real refusals are not suppressed.
        assertEquals(1, server.requestCount)
        AuthClientTest.expect(AuthFailure.Kind.SESSION_EXPIRED) { second.accessToken() }
        assertEquals(1, server.requestCount)
    }

    @Test fun aReplacementSignInDoesNotWaitForOrReuseAnOlderFlight() {
        firstVault.saveSession("sps_sample")
        holdRefresh(401, """{"version":2,"error":{"code":"session_invalid"}}""")
        val owner = executor.submit<Result<String>> { runCatching { first.accessToken() } }
        assertTrue(started.await(2, TimeUnit.SECONDS))
        second.signIn("sample@example.test", "sample-password")
        assertEquals("spa_new_sign_in", second.accessToken())
        release.countDown()
        assertTrue(owner.get(5, TimeUnit.SECONDS).exceptionOrNull() is CancellationException)
        assertEquals("sps_sample", secondVault.readSession())
        assertEquals("spa_new_sign_in", second.accessToken())
        assertTrue(ended.isEmpty())
        assertEquals(listOf(401), failures)
    }

    @Test fun signOutOnTheSameClientDoesNotWaitForARefreshReply() {
        firstVault.saveSession("sps_sample")
        holdRefresh()
        val owner = executor.submit<Result<String>> { runCatching { first.accessToken() } }
        assertTrue(started.await(2, TimeUnit.SECONDS))
        try {
            assertTrue(executor.submit<Boolean> { first.signOut() }.get(2, TimeUnit.SECONDS))
            assertNull(firstVault.readSession())
        } finally { release.countDown() }
        assertTrue(owner.get(5, TimeUnit.SECONDS).exceptionOrNull() is CancellationException)
        assertNull(secondVault.readSession())
    }

    @Test fun aNewEpochWithTheSameTokenCanRefreshWhileTheOldFlightAndItsWaiterArePending() {
        firstVault.saveSession("sps_sample")
        val requests = java.util.concurrent.atomic.AtomicInteger()
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                if (requests.incrementAndGet() == 1) {
                    started.countDown()
                    check(release.await(5, TimeUnit.SECONDS))
                    return MockResponse().setBody(tokens("spa_old"))
                }
                return MockResponse().setBody(tokens("spa_current"))
            }
        }
        val owner = executor.submit<Result<String>> { runCatching { first.accessToken() } }
        assertTrue(started.await(2, TimeUnit.SECONDS))
        val waiter = overlap { second.accessToken() }
        secondVault.wipe()
        secondVault.saveSession("sps_sample")
        val renewed = client(vault())
        try { assertEquals("spa_current", renewed.accessToken()) }
        finally { release.countDown() }
        assertTrue(owner.get(5, TimeUnit.SECONDS).exceptionOrNull() is CancellationException)
        assertTrue(waiter.get(5, TimeUnit.SECONDS).exceptionOrNull() is CancellationException)
        assertEquals("spa_current", renewed.accessToken())
        assertEquals("sps_sample", secondVault.readSession())
        assertEquals(2, server.requestCount)
        assertTrue(ended.isEmpty())
    }

    @Test fun interruptingAWaiterDoesNotCancelOrForgetTheOwnersFlight() {
        firstVault.saveSession("sps_sample")
        holdRefresh()
        val owner = executor.submit<String> { first.accessToken() }
        assertTrue(started.await(2, TimeUnit.SECONDS))
        val waiter = overlap { second.accessToken() }
        assertTrue(waiter.cancel(true))
        val replacement = overlap { client(vault()).accessToken() }
        release.countDown()
        assertEquals("spa_shared", owner.get(5, TimeUnit.SECONDS))
        assertEquals("spa_shared", replacement.get(5, TimeUnit.SECONDS).getOrThrow())
        assertEquals(1, server.requestCount)
        assertEquals("sps_sample", firstVault.readSession())
        assertTrue(ended.isEmpty())
    }

    @Test fun failedTransportResponseIsSharedButANewAttemptCanRetry() {
        firstVault.saveSession("sps_sample")
        holdRefresh(503, "sample unavailable")
        val owner = executor.submit<Result<String>> { runCatching { first.accessToken() } }
        assertTrue(started.await(2, TimeUnit.SECONDS))
        val waiter = overlap { second.accessToken() }
        release.countDown()
        for (result in listOf(owner.get(5, TimeUnit.SECONDS), waiter.get(5, TimeUnit.SECONDS)))
            assertEquals(AuthFailure.Kind.SERVER, (result.exceptionOrNull() as AuthFailure).kind)
        assertEquals(1, server.requestCount)
        assertEquals(listOf(503), failures)
        assertEquals("sps_sample", firstVault.readSession())
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest) = MockResponse().setBody(tokens("spa_retry"))
        }
        assertEquals(1, server.requestCount)
        AuthClientTest.expect(AuthFailure.Kind.SERVER) { second.accessToken() }
        assertEquals(1, server.requestCount) // A bad connection is not hammered by the next reader.
        Thread.sleep(2_100) // The first shared transport backoff, not a changed HTTP timeout.
        assertEquals("spa_retry", second.accessToken())
        assertEquals(2, server.requestCount)
        assertTrue(ended.isEmpty())
    }
}
