package com.sunpride.field.ui

import com.sunpride.field.auth.AuthFailure
import com.sunpride.field.auth.EnrollmentState
import com.sunpride.field.device.CryptoVectors
import com.sunpride.field.device.DeviceSigner
import com.sunpride.field.device.JcaDeviceSigner
import com.sunpride.field.device.KeyProtection
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import kotlin.coroutines.EmptyCoroutineContext

class AccountControllerTest {
    private class Backend : FieldBackend {
        var signedIn = true
        var value: AccountProfile? = AccountProfile("Sample Ana Cruz", "ana@example.test", "sales")
        var read: (() -> AccountProfile?)? = null
        var cached: AccountProfile? = null
        override fun cachedAccountProfile() = cached
        override val isSignedIn get() = signedIn
        override fun loadSigner(): DeviceSigner = JcaDeviceSigner(CryptoVectors.privateKey, CryptoVectors.publicKey, KeyProtection.STRONGBOX)
        override fun signIn(email: String, password: String) { signedIn = true }
        override fun signOut() { signedIn = false }
        override fun refreshEnrollment(signer: DeviceSigner) = EnrollmentState.Unregistered
        override fun accountProfile(): AccountProfile? = read?.invoke() ?: value
    }

    @Test fun savedAccountIsVisibleWhileTheOnlineCheckIsStillWaitingAndSignOutRetiresIt() = runBlocking {
        val b = Backend().apply { cached = value }
        val executor = java.util.concurrent.Executors.newSingleThreadExecutor()
        val io = executor.asCoroutineDispatcher()
        val entered = java.util.concurrent.CountDownLatch(1)
        val release = java.util.concurrent.CountDownLatch(1)
        try {
            val c = FieldController(b, this, io, EmptyCoroutineContext)
            c.start().join()
            b.read = { entered.countDown(); check(release.await(5, java.util.concurrent.TimeUnit.SECONDS)); b.value }
            val load = c.loadAccount()
            kotlinx.coroutines.withContext(Dispatchers.IO) { check(entered.await(5, java.util.concurrent.TimeUnit.SECONDS)) }
            assertEquals(b.cached, c.accountProfile)
            assertTrue(c.accountLoading)
            assertFalse(c.busy)
            // Do not let sign-out wait for the single-thread IO executor occupied by this controlled check.
            val signOut = c.signOut()
            kotlinx.coroutines.yield()
            assertNull(c.accountProfile)
            release.countDown(); load.join(); signOut.join()
            assertEquals(EnrollmentState.SignedOut, c.state)
            assertNull(c.accountProfile)
        } finally { release.countDown(); io.close(); executor.shutdownNow() }
    }

    @Test fun accountWorksBeforePhoneRegistrationAndRefreshesTheCurrentIdentity() = runBlocking {
        val b = Backend()
        val c = FieldController(b, this, Dispatchers.Unconfined, EmptyCoroutineContext)
        c.start().join(); c.loadAccount().join()
        assertEquals(b.value, c.accountProfile)
        assertFalse(c.accountLoading)
        b.value = AccountProfile("Sample Ana Santos", "new@example.test", "manager")
        c.loadAccount().join()
        assertEquals(b.value, c.accountProfile)
        c.signOut().join()
        assertNull(c.accountProfile)
    }

    @Test fun failedReadShowsRetryCopyInsteadOfKeepingAPreviousAnswer() = runBlocking {
        val b = Backend()
        val c = FieldController(b, this, Dispatchers.Unconfined, EmptyCoroutineContext)
        c.start().join(); c.loadAccount().join()
        b.read = { throw IllegalStateException("Sample failure") }
        c.loadAccount().join()
        assertNull(c.accountProfile)
        assertEquals("Account didn't load. Tap Try again.", c.accountMessage)
        assertFalse(c.accountLoading)
    }

    @Test fun delayedAccountReadCannotReturnAfterSignOutAndAnotherSignIn() = runBlocking {
        val b = Backend()
        val c = FieldController(b, this, Dispatchers.Unconfined, EmptyCoroutineContext)
        c.start().join()
        b.read = {
            runBlocking { c.signOut().join(); c.signIn("other@example.test", "sample").join() }
            AccountProfile("Old person", "old@example.test", "sales")
        }
        c.loadAccount().join()
        assertNull(c.accountProfile)
    }

    @Test fun lateAccountAnswerCannotReplaceANewerReload() = runBlocking {
        val b = Backend()
        val c = FieldController(b, this, Dispatchers.Unconfined, EmptyCoroutineContext)
        c.start().join()
        b.read = {
            b.read = null
            b.value = AccountProfile("New answer", "new@example.test", "manager")
            runBlocking { c.loadAccount().join() }
            AccountProfile("Old answer", "old@example.test", "sales")
        }
        c.loadAccount().join()
        assertEquals(b.value, c.accountProfile)
    }

    @Test fun expiredSessionEndsTheAccountScreenAndClearsItsDetails() = runBlocking {
        val b = Backend()
        val c = FieldController(b, this, Dispatchers.Unconfined, EmptyCoroutineContext)
        c.start().join(); c.loadAccount().join()
        b.read = { throw AuthFailure(AuthFailure.Kind.SESSION_EXPIRED) }
        c.loadAccount().join()
        assertEquals(EnrollmentState.SignedOut, c.state)
        assertNull(c.accountProfile)
    }
}
