package com.sunpride.field.auth

import kotlinx.coroutines.CancellationException
import java.util.WeakHashMap
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ExecutionException

/** One in-flight exchange per exact session, shared by foreground, chat and worker vault wrappers. */
internal class SessionRefresh(private val clock: () -> Long = { System.nanoTime() / 1_000_000 }) {
    data class Key(val session: String, val epoch: Long, val origin: String, val deviceKeyId: String?)
    data class Access(val token: String, val expiresAt: Long)
    private val flights = mutableMapOf<Key, CompletableFuture<Access>>()

    private var failedKey: Key? = null
    private var retryAt = 0L
    private var failures = 0
    private var failureKind = AuthFailure.Kind.OFFLINE

    fun run(key: Key, checkCurrent: () -> Unit, refresh: () -> Access): Access {
        checkCurrent()
        val (flight, owner) = synchronized(flights) {
            if (failedKey == key && clock() < retryAt) throw AuthFailure(failureKind, retryAt - clock())
            flights[key]?.takeUnless { it.isDone }?.let { it to false }
                ?: (CompletableFuture<Access>() to true).also { flights[key] = it.first }
        }
        if (!owner) {
            // Never hold a credential/client lock while waiting. Sign-out and a new sign-in stay independent.
            val result = try { flight.get() }
            catch (e: ExecutionException) {
                checkCurrent() // A refused/retired flight must not end a newer sign-in through its caller.
                throw (e.cause ?: e)
            } catch (_: InterruptedException) {
                Thread.currentThread().interrupt()
                throw CancellationException("Sign-in check interrupted")
            }
            checkCurrent()
            return result
        }
        try {
            checkCurrent()
            return refresh().also {
                synchronized(flights) { if (failedKey == key) { failedKey = null; failures = 0; retryAt = 0 } }
                flight.complete(it)
            }
        } catch (e: Throwable) {
            if (e is AuthFailure && e.kind in setOf(AuthFailure.Kind.OFFLINE, AuthFailure.Kind.SERVER, AuthFailure.Kind.RATE_LIMITED)) {
                synchronized(flights) {
                    failures = if (failedKey == key) (failures + 1).coerceAtMost(5) else 1
                    failedKey = key; failureKind = e.kind
                    retryAt = clock() + maxOf(e.retryAfterMs ?: 0, (1_000L shl failures).coerceAtMost(30_000))
                }
            }
            flight.completeExceptionally(e)
            throw e
        } finally {
            synchronized(flights) { flights.remove(key, flight) }
        }
    }

    companion object {
        // Values never retain the vault/lock key. Finished flights (including their credentials) are removed.
        private val vaults = WeakHashMap<Any, SessionRefresh>()
        fun forVault(sessionLock: Any): SessionRefresh = synchronized(vaults) {
            vaults.getOrPut(sessionLock) { SessionRefresh() }
        }
    }
}
