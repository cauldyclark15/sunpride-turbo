package com.sunpride.field.auth

import org.junit.Assert.*
import org.junit.Test

class SessionRefreshBackoffTest {
    @Test fun weakSignalBacksOffAcrossReadersAndANewSessionCanContinue() {
        var now = 0L; var calls = 0
        val refresh = SessionRefresh { now }
        val key = SessionRefresh.Key("sample", 1, "http://sample.invalid", null)
        fun attempt() = refresh.run(key, {}, { calls++; throw AuthFailure(AuthFailure.Kind.OFFLINE) })
        repeat(4) { assertEquals(AuthFailure.Kind.OFFLINE, (runCatching { attempt() }.exceptionOrNull() as AuthFailure).kind) }
        assertEquals(1, calls)
        now = 2000
        runCatching { attempt() }
        assertEquals(2, calls)
        now = 5999
        runCatching { attempt() }
        assertEquals(2, calls)
        val access = SessionRefresh.Access("sample-access", 50000)
        assertEquals(access, refresh.run(key.copy(epoch = 2), {}, { access }))
        now = 6000
        assertEquals(access, refresh.run(key, {}, { access }))
    }
    @Test fun definitiveRemovalIsNeverTurnedIntoAConnectionRetry() {
        val refresh = SessionRefresh { 0 }
        val key = SessionRefresh.Key("sample", 1, "http://sample.invalid", null)
        val removed = AuthFailure(AuthFailure.Kind.SESSION_EXPIRED, removed = true)
        assertSame(removed, runCatching { refresh.run(key, {}, { throw removed }) }.exceptionOrNull())
        var checked = false
        refresh.run(key, { checked = true }, { SessionRefresh.Access("new", 50000) })
        assertTrue(checked)
    }
}
