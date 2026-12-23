package com.sunpride.field.auth

import com.sunpride.field.AppEnvironment
import kotlinx.coroutines.CancellationException
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.TimeUnit

/** SP-0345: real AuthClient and shared biometric-vault bodies; sample HTTP replies, no phone or live account. */
class AuthSessionRaceTest {
    private val server = MockWebServer().apply { start(System.getenv("SP_TEST_HTTP_PORT")?.toInt() ?: 0) }
    private val environment = AppEnvironment(server.url("/").toString().trimEnd('/'))
    private val plain = InMemorySessionVault()
    private val sealed = InMemorySealedTokenStore()
    private val memory = SessionMemory()
    // SessionVaults.app constructs separate wrappers sharing this memory and the same stored values.
    private fun vault() = LockableSessionVault(plain, sealed, memory)
    private val firstVault = vault()
    private val secondVault = vault()
    private val now = 1_780_000_000_000L
    private fun client(vault: SessionVault) = AuthClient(environment, vault, clock = { now }, phoneHeaders = { emptyMap() })
    private val first = client(firstVault)
    private val second = client(secondVault)
    private val executor = Executors.newSingleThreadExecutor()
    private val started = CountDownLatch(1)
    private val release = CountDownLatch(1)

    @After fun stop() {
        release.countDown()
        executor.shutdownNow()
        server.shutdown()
    }

    private fun tokens(session: String = "sps_new", access: String = "spa_new") = JSONObject()
        .put("version", 2).put("serverTime", now).put("sessionToken", session)
        .put("sessionExpiresAt", now + 604_800_000).put("accessToken", access)
        .put("accessExpiresAt", now + 900_000).toString()

    private fun delayOld(path: String, status: Int, body: String, bearer: String = "sps_old") {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                if (request.path == path && request.getHeader("Authorization") == "Bearer $bearer") {
                    started.countDown()
                    check(release.await(5, TimeUnit.SECONDS)) { "Sample reply was not released" }
                    return MockResponse().setResponseCode(status).setBody(body)
                }
                return MockResponse().setBody(tokens())
            }
        }
    }

    private fun assertRetired(pending: Future<String>) {
        val failure = try { pending.get(5, TimeUnit.SECONDS); null } catch (e: ExecutionException) { e.cause }
        assertTrue("An old request must stop without ending the new sign-in: $failure", failure is CancellationException)
    }

    @Test fun cachedAccessBelongsToTheSessionThatObtainedIt() {
        firstVault.saveSession("sps_old")
        server.enqueue(MockResponse().setBody(tokens("sps_old", "spa_old")))
        assertEquals("spa_old", first.accessToken())
        secondVault.saveSession("sps_new")
        server.enqueue(MockResponse().setBody(tokens()))
        assertEquals("spa_new", first.accessToken())
        assertEquals(2, server.requestCount)
        server.takeRequest()
        assertEquals("Bearer sps_new", server.takeRequest().getHeader("Authorization"))
    }

    @Test fun delayedUnauthorizedRefreshCannotEraseANewerPasswordSignIn() = delayedRefusal(401)
    @Test fun delayedForbiddenRefreshCannotEraseANewerPasswordSignIn() = delayedRefusal(403)

    private fun delayedRefusal(status: Int) {
        firstVault.saveSession("sps_old")
        val ended = mutableListOf<Boolean>()
        first.onSessionEnded = { ended += it }
        delayOld(AuthClient.REFRESH_PATH, status, """{"version":2,"error":{"code":"device_revoked"}}""")
        val pending = executor.submit<String> { first.accessToken(true) }
        assertTrue(started.await(5, TimeUnit.SECONDS))
        try {
            second.signIn("sample@example.test", "sample-password")
            assertEquals("sps_new", secondVault.readSession())
        } finally { release.countDown() }
        assertRetired(pending)
        assertEquals("sps_new", secondVault.readSession())
        assertEquals("spa_new", second.accessToken())
        assertTrue(ended.isEmpty())
    }

    @Test fun delayedRefreshSuccessCannotSurviveSignOutAndSameTokenRenewal() {
        firstVault.saveSession("sps_old")
        delayOld(AuthClient.REFRESH_PATH, 200, tokens("sps_old", "spa_old"))
        val pending = executor.submit<String> { first.accessToken() }
        assertTrue(started.await(5, TimeUnit.SECONDS))
        // Returning to the same value must not make the earlier request current again.
        secondVault.wipe()
        secondVault.saveSession("sps_old")
        release.countDown()
        assertRetired(pending)
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest) = MockResponse().setBody(tokens("sps_old", "spa_current"))
        }
        assertEquals("spa_current", first.accessToken())
    }

    @Test fun delayedSignOutRefusalCannotEraseANewerPasswordSignIn() {
        firstVault.saveSession("sps_old")
        val ended = mutableListOf<Boolean>()
        first.onSessionEnded = { ended += it }
        delayOld(AuthClient.SIGN_OUT, 401, """{"version":2,"error":{"code":"session_invalid"}}""")
        val pending = executor.submit<Boolean> { first.signOut() }
        assertTrue(started.await(5, TimeUnit.SECONDS))
        assertNull(firstVault.readSession())
        try { second.signIn("sample@example.test", "sample-password") }
        finally { release.countDown() }
        assertFalse(pending.get(5, TimeUnit.SECONDS))
        assertEquals("sps_new", secondVault.readSession())
        assertEquals("spa_new", second.accessToken())
        assertTrue(ended.isEmpty())
    }

    @Test fun delayedPasswordReplyCannotRestoreAnOlderSignIn() {
        server.enqueue(MockResponse().setBody(tokens("sps_old", "spa_old")))
        first.signIn("sample@example.test", "sample-password")
        delayOld(PasswordChange.PATH, 200, """{"ok":true}""", bearer = "spa_old")
        val pending = executor.submit<String> {
            first.changePassword("sample-password", "sample-next-password", "sample-next-password")
            "saved"
        }
        assertTrue(started.await(5, TimeUnit.SECONDS))
        try { second.signIn("sample@example.test", "sample-password") }
        finally { release.countDown() }
        assertRetired(pending)
        assertEquals("sps_new", secondVault.readSession())
        assertEquals("spa_new", second.accessToken())
    }

    @Test fun aCurrentRefusalStillEndsSignInOnceAndNeverRetriesTheRejectedSession() {
        firstVault.saveSession("sps_old")
        firstVault.deviceId = "sample-phone"
        val ended = mutableListOf<Boolean>()
        first.onSessionEnded = { ended += it }
        server.enqueue(MockResponse().setResponseCode(401)
            .setBody("""{"version":2,"error":{"code":"session_invalid"}}"""))
        repeat(2) { AuthClientTest.expect(AuthFailure.Kind.SESSION_EXPIRED) { first.accessToken() } }
        assertNull(firstVault.readSession())
        assertNull(firstVault.deviceId)
        assertEquals(listOf(false), ended)
        assertEquals(1, server.requestCount)
    }
}
