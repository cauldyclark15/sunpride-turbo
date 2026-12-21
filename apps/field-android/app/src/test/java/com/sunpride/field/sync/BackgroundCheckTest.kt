package com.sunpride.field.sync

import org.junit.Assert.*
import org.junit.Test

class BackgroundCheckTest {
    @Test fun repeatsCoalesceAndFailuresBackOffWithoutChangingTheOwner() {
        var now = 0L; var calls = 0
        val check = BackgroundCheck { now }
        assertEquals(true, check.run("sample") { calls++; true })
        repeat(10) { assertNull(check.run("sample") { error("Repeated Home must not poll") }) }
        now = 60_000
        assertTrue(runCatching { check.run("sample") { calls++; error("Sample weak signal") } }.isFailure)
        now += 59_999
        assertNull(check.run("sample") { error("Backoff not finished") })
        now++
        assertTrue(runCatching { check.run("sample") { calls++; error("Sample weak signal") } }.isFailure)
        now += 119_999
        assertNull(check.run("sample") { error("Second backoff must be longer") })
        now++
        assertEquals(true, check.run("sample") { calls++; true })
        assertEquals(4, calls)
    }
    @Test fun aNewSessionDoesNotInheritAnOldSessionsRetryDelay() {
        val check = BackgroundCheck { 0 }
        assertTrue(runCatching { check.run("old") { error("Sample offline") } }.isFailure)
        assertEquals(true, check.run("new") { true })
    }
    @Test fun anInFlightCheckDoesNotHoldTheMonitorOrStartAnotherCall() {
        val check = BackgroundCheck { 0 }
        assertEquals(true, check.run("sample") {
            assertNull(check.run("sample") { error("No overlapping call") })
            true
        })
    }
}
