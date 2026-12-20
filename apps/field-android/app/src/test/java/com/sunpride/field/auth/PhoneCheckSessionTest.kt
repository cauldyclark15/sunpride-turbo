package com.sunpride.field.auth

import com.sunpride.field.AppEnvironment
import com.sunpride.field.device.CryptoVectors
import com.sunpride.field.device.JcaDeviceSigner
import com.sunpride.field.device.KeyProtection
import com.sunpride.integrity.PhoneCommands
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** SP-0344: local HTTP fixtures and memory vaults, not physical-phone or live-account evidence. */
class PhoneCheckSessionTest {
    private lateinit var server: MockWebServer
    private val vault = InMemorySessionVault()
    private val receipts = InMemorySessionVault()
    private lateinit var auth: AuthClient
    private val now = 1_780_000_000_000L

    @Before fun setUp() {
        server = MockWebServer().apply { start(System.getenv("SP_TEST_PORT")?.toInt() ?: 5002) }
        val signer = JcaDeviceSigner(CryptoVectors.privateKey, CryptoVectors.publicKey, KeyProtection.TEE)
        auth = AuthClient(AppEnvironment(server.url("/").toString()), vault, http = OkHttpClient(),
            clock = { now }, signer = { signer }, phoneReceipt = receipts)
    }
    @After fun tearDown() { server.shutdown() }
    private fun tokens(session: String) = JSONObject().put("version",2).put("serverTime",now)
        .put("sessionToken",session).put("sessionExpiresAt",now+604800000)
        .put("accessToken","spa_${session}").put("accessExpiresAt",now+900000).toString()
    private fun signIn(session: String = "sps_old") {
        server.enqueue(MockResponse().setBody(tokens(session)))
        auth.signIn("sample@example.test","SAMPLE password")
        assertEquals(AuthClient.SIGN_IN,server.takeRequest(1,TimeUnit.SECONDS)!!.path)
    }
    private fun emptyCheck() = MockResponse().setBody("""{"version":2,"commands":[]}""")
    private fun endedCheck() = MockResponse().setResponseCode(401).setBody(
        """{"version":2,"error":{"code":"unauthenticated","action":"reauthenticate"}}""")
    private fun recordCalls(calls: MutableList<List<Any>>) {
        val http = OkHttpClient.Builder().addInterceptor(com.sunpride.field.telemetry.ApiCallInterceptor(
            { e, m, s, d, o -> calls += listOf(e, m, s, d, o) }, { 0L })).build()
        val signer = JcaDeviceSigner(CryptoVectors.privateKey, CryptoVectors.publicKey, KeyProtection.TEE)
        auth = AuthClient(AppEnvironment(server.url("/").toString()), vault, http = http,
            clock = { now }, signer = { signer }, phoneReceipt = receipts)
    }

    @Test fun handledSessionEndIsNotAFailedSaveButStillEndsAccessAndStopsPolling() {
        val calls = mutableListOf<List<Any>>(); recordCalls(calls); signIn()
        server.enqueue(endedCheck())
        var holds = 0
        assertTrue(auth.phoneCommands({3}) { kind ->
            assertEquals("sign_out", kind)
            assertEquals("sps_old", vault.readSession())
            holds++
        })
        assertEquals(1, holds); assertFalse(auth.isSignedIn)
        assertEquals(AuthFailure.Kind.SESSION_EXPIRED,
            (runCatching { auth.accessToken() }.exceptionOrNull() as AuthFailure).kind)
        assertFalse(auth.phoneCommands({3}) { fail("Must not poll again") })
        assertEquals(2, server.requestCount)
        assertTrue("An ended background check is not a failed business save", calls.isEmpty())
    }

    @Test fun refusedOldReceiptIsRetiredWithoutReportingANewPersonsSaveFailure() {
        val calls = mutableListOf<List<Any>>(); recordCalls(calls); signIn("sps_new")
        receipts.saveSession(JSONArray().put(JSONObject().put("id", UUID.randomUUID().toString())
            .put("kind", "remove").put("session", "sps_old")).toString())
        server.enqueue(endedCheck()); server.enqueue(emptyCheck())
        assertFalse(auth.phoneCommands({3}) { fail("Keep the replacement sign-in") })
        assertFalse(auth.hasPhoneReceipts)
        assertEquals("sps_new", vault.readSession()); assertEquals("spa_sps_new", auth.accessToken())
        assertEquals(3, server.requestCount)
        assertTrue("An obsolete receipt is not a failed business save", calls.isEmpty())
    }

    @Test fun failedTeardownKeepsTheOriginalFailureVisibleEvenWhenTheCredentialIsRetired() {
        val calls = mutableListOf<List<Any>>(); recordCalls(calls); signIn()
        server.enqueue(endedCheck())
        assertTrue(runCatching { auth.phoneCommands({3}) { error("SAMPLE cache busy") } }.isFailure)
        assertFalse(auth.isSignedIn)
        assertEquals(listOf(listOf<Any>("POST ${PhoneCommands.PATH}", "POST", 401, 0L, false)), calls)
    }

    @Test fun refusedCurrentSessionEndsOnceThroughTheNormalEffectAndStopsPolling() {
        signIn()
        val ends=mutableListOf<Boolean>();auth.onSessionEnded={ends+=it}
        server.enqueue(MockResponse().setResponseCode(401))
        server.enqueue(MockResponse().setBody("""{"version":2,"revoked":true}"""))
        var heldWork=0
        assertTrue(auth.phoneCommands({3}) { kind ->
            assertEquals("sign_out",kind)
            assertEquals("sps_old",vault.readSession()) // scope still readable during teardown
            heldWork=3
            auth.signOut()
        })
        assertFalse(auth.isSignedIn);assertNull(vault.readSession());assertEquals(3,heldWork)
        assertEquals(listOf(false),ends)
        assertEquals(PhoneCommands.PATH,server.takeRequest(1,TimeUnit.SECONDS)!!.path)
        assertEquals(AuthClient.SIGN_OUT,server.takeRequest(1,TimeUnit.SECONDS)!!.path)
        assertFalse(auth.phoneCommands({3}) { fail("Cannot repeat the effect") })
        val failure=runCatching { auth.accessToken() }.exceptionOrNull() as AuthFailure
        assertEquals(AuthFailure.Kind.SESSION_EXPIRED,failure.kind)
        assertEquals(3,server.requestCount) // sign-in, check, idempotent sign-out; no retry or refresh
    }
    @Test fun failedLocalTeardownStillRetiresTheRefusedCredential() {
        signIn();server.enqueue(MockResponse().setResponseCode(401))
        assertTrue(runCatching { auth.phoneCommands({3}) { error("SAMPLE cache busy") } }.isFailure)
        assertFalse(auth.isSignedIn)
        assertFalse(auth.phoneCommands({3}) { fail("No second teardown") })
        assertEquals(2,server.requestCount)
    }
    @Test fun rejectedOldReceiptIsForgottenButTheNewSessionAndItsAccessRemain() {
        signIn("sps_new")
        val id=UUID.randomUUID().toString()
        receipts.saveSession(JSONArray().put(JSONObject().put("id",id).put("kind","remove").put("session","sps_old")).toString())
        server.enqueue(MockResponse().setResponseCode(401));server.enqueue(emptyCheck());server.enqueue(emptyCheck())
        repeat(2) { assertFalse(auth.phoneCommands({3}) { fail("Must not sign out the new session") }) }
        val old=server.takeRequest(1,TimeUnit.SECONDS)!!
        assertEquals("Bearer sps_old",old.getHeader("Authorization"))
        assertEquals(id,JSONObject(old.body.readUtf8()).getJSONArray("acks").getString(0))
        repeat(2) { assertEquals("Bearer sps_new",server.takeRequest(1,TimeUnit.SECONDS)!!.getHeader("Authorization")) }
        assertFalse(auth.hasPhoneReceipts);assertEquals("sps_new",vault.readSession())
        assertEquals("spa_sps_new",auth.accessToken());assertEquals(4,server.requestCount)
    }
    @Test fun nonAuthenticationFailuresKeepTheSessionAndReceiptForRetry() {
        signIn()
        for(status in listOf(403,429,500,503)) {
            server.enqueue(MockResponse().setResponseCode(status))
            assertTrue(runCatching { auth.phoneCommands({3}) { fail("Not a sign-out") } }.isFailure)
            assertEquals("sps_old",vault.readSession())
        }
        val receipt=JSONArray().put(JSONObject().put("id",UUID.randomUUID().toString())
            .put("kind","sign_out").put("session","sps_retired")).toString()
        receipts.saveSession(receipt)
        server.enqueue(MockResponse().setResponseCode(503));server.enqueue(emptyCheck())
        assertFalse(auth.phoneCommands({3}) { fail("Not a sign-out") })
        assertEquals(receipt,receipts.readSession());assertEquals("sps_old",vault.readSession())
    }
    @Test fun delayedRefusalCannotSignOutAReplacementCreatedWhileTheRequestWasRunning() {
        signIn()
        val reached=CountDownLatch(1);val resume=CountDownLatch(1)
        val calls=mutableListOf<List<Any>>()
        // Pause only after the actual HTTP refusal, before AuthClient handles it.
        val client=OkHttpClient.Builder().addInterceptor { chain ->
            chain.proceed(chain.request()).also {
                reached.countDown();check(resume.await(5,TimeUnit.SECONDS))
            }
        }.addInterceptor(com.sunpride.field.telemetry.ApiCallInterceptor(
            { e, m, s, d, o -> calls += listOf(e, m, s, d, o) }, { 0L })).build()
        val signer=JcaDeviceSigner(CryptoVectors.privateKey,CryptoVectors.publicKey,KeyProtection.TEE)
        val checking=AuthClient(AppEnvironment(server.url("/").toString()),vault,http=client,
            clock={now},signer={signer},phoneReceipt=receipts)
        server.enqueue(endedCheck())
        val executor=Executors.newSingleThreadExecutor()
        val pending=executor.submit<Boolean> { checking.phoneCommands({3}) { fail("Old refusal must not end the new sign-in") } }
        try {
            assertTrue(reached.await(5,TimeUnit.SECONDS))
            assertEquals(PhoneCommands.PATH,server.takeRequest(1,TimeUnit.SECONDS)!!.path)
            signIn("sps_new")
            resume.countDown()
            assertFalse(pending.get(5,TimeUnit.SECONDS))
            assertEquals("sps_new",vault.readSession());assertEquals("spa_sps_new",auth.accessToken())
            assertTrue("A safely ignored old refusal is not a failed save", calls.isEmpty())
        } finally { resume.countDown();executor.shutdownNow() }
    }
}
