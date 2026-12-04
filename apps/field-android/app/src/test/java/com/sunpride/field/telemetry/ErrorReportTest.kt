package com.sunpride.field.telemetry

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/** SP-0277: what errors and crashes may say, how the same bug groups, and that the crash handler always chains. */
class ErrorReportTest {
    private fun frame(cls: String, method: String, line: Int) = StackTraceElement(cls, method, "File.kt", line)
    private fun error(vararg frames: StackTraceElement, message: String = "boom") =
        IllegalStateException(message).apply { stackTrace = arrayOf(*frames) }

    @Test fun messagesAndFramesAreMaskedAndBounded() {
        val e = error(frame("com.sunpride.field.ui.FieldController", "save", 10),
            message = "failed for juan@example.com +63 917 123 4567 Bearer spa_abcdefgh lat=14.5995 " + "x".repeat(400))
        val p = ErrorReport.errorProps(Telemetry.APP, "kotlin_caught", e, "visit_queue_failed", false)
        val message = p.getString("message")
        assertFalse(message, message.contains("juan@example.com"))
        assertFalse(message, message.contains("917 123"))
        assertFalse(message, message.contains("spa_abcdefgh"))
        assertFalse(message, message.contains("14.5995"))
        assertTrue(message.startsWith("visit_queue_failed "))
        assertTrue(message.length <= ErrorReport.MAX_MESSAGE)
        val many = error(*Array(50) { frame("com.sunpride.field.X", "m$it", it) })
        assertEquals(ErrorReport.MAX_FRAMES, ErrorReport.errorProps(Telemetry.APP, "js", many, null, false).getJSONArray("frames").length())
    }

    @Test fun aRequestBodyInAMessageIsNeverSent() {
        val e = error(frame("com.sunpride.field.A", "b", 1), message = "bad body {\"name\":\"Juan Store\",\"phone\":\"09171234567\"}")
        val message = ErrorReport.crashProps(Telemetry.APP, e, "main", 5, "customers/add").getString("message")
        assertFalse(message, message.contains("Juan"))
    }

    @Test fun theSameBugHasTheSameSignatureAcrossLinesAndMessages() {
        val a = error(frame("com.sunpride.field.census.CensusScreen", "save", 120), frame("com.sunpride.field.ui.FieldApp", "go", 9),
            frame("androidx.compose.Runtime", "x", 1), message = "first")
        val b = error(frame("com.sunpride.field.census.CensusScreen", "save", 133), frame("com.sunpride.field.ui.FieldApp", "go", 15),
            frame("androidx.compose.Runtime", "y", 2), message = "second, different text")
        val sa = ErrorReport.crashProps(Telemetry.APP, a, "main", 1, null).getString("signature")
        val sb = ErrorReport.crashProps(Telemetry.APP, b, "main", 1, null).getString("signature")
        assertEquals(sa, sb)
        assertEquals(16, sa.length)
        val other = error(frame("com.sunpride.field.orders.OrderDraft", "save", 120))
        assertNotEquals(sa, ErrorReport.crashProps(Telemetry.APP, other, "main", 1, null).getString("signature"))
        assertNotEquals(sa, ErrorReport.signature("van_android", a.javaClass.name, a.stackTrace.toList()))
    }

    @Test fun aWrappedErrorIsGroupedByTheStackThatHasAppCode() {
        val cause = error(frame("com.sunpride.field.sync.VisitSync", "push", 40))
        val wrapper = RuntimeException("wrapped", cause).apply { stackTrace = arrayOf(frame("kotlinx.coroutines.Dispatch", "run", 1)) }
        val p = ErrorReport.crashProps(Telemetry.APP, wrapper, "DefaultDispatcher-worker-1", 9, "sync")
        assertTrue(p.getJSONArray("frames").getString(0).startsWith("com.sunpride.field.sync.VisitSync.push"))
        assertEquals("java.lang.RuntimeException", p.getString("error_type"))
        assertTrue(p.getString("message").contains("IllegalStateException"))
    }

    @Test fun aFixedCodeErrorIsGroupedByItsCode() {
        val p = ErrorReport.errorProps(Telemetry.APP, "gps", null, "location_start_refused", false)
        assertEquals("location_start_refused", p.getString("message"))
        assertEquals(ErrorReport.codeSignature(Telemetry.APP, "gps", "location_start_refused"), p.getString("signature"))
        assertEquals(0, p.getJSONArray("frames").length())
    }

    @Test fun theCrashHandlerRecordsThenChainsToThePreviousHandler() {
        val order = mutableListOf<String>()
        var chained: Throwable? = null
        val previous = Thread.UncaughtExceptionHandler { _, e -> order += "previous"; chained = e }
        val crash = IllegalStateException("x")
        CrashCapture.Handler(previous) { _, _ -> order += "record" }.uncaughtException(Thread.currentThread(), crash)
        assertEquals(listOf("record", "previous"), order)
        assertSame(crash, chained)
    }

    @Test fun aFailingRecordStillChainsTheCrash() {
        var chained = false
        CrashCapture.Handler({ _, _ -> chained = true }) { _, _ -> throw OutOfMemoryError("disk") }
            .uncaughtException(Thread.currentThread(), IllegalStateException("x"))
        assertTrue(chained)
    }
}

/** SP-0277: ApplicationExitInfo reasons map to the contract, and the launch says why it started. */
class ExitReasonsTest {
    @Test fun androidReasonsMapToTheContract() {
        val expected = mapOf(4 to "crash", 5 to "crash_native", 6 to "anr", 3 to "low_memory", 10 to "user_requested",
            11 to "user_stopped", 9 to "excessive_resource", 2 to "signaled", 7 to "initialization_failure",
            8 to "permission_change", 12 to "dependency_died", 13 to "other", 1 to "other", 0 to "other", 16 to "other")
        expected.forEach { (code, name) -> assertEquals("reason $code", name, ExitReasons.name(code)) }
    }

    @Test fun onlyExitsAfterTheLastReportedOneAreReportedOldestFirst() {
        val exits = listOf(ExitReasons.Exit(6, "ANR in com.sunpride.field", 100, 3_000, 1, 2),
            ExitReasons.Exit(4, null, 100, 1_000, 1, 2), ExitReasons.Exit(3, null, 400, 2_000, 1, 2))
        assertEquals(listOf(2_000L, 3_000L), ExitReasons.since(exits, 1_000).map { it.timestamp })
        val p = ExitReasons.props(exits[0])
        assertEquals("anr", p.getString("reason")); assertEquals(100, p.getInt("importance"))
        assertTrue(p.getString("exit_ts").startsWith("1970-01-01T00:00:03"))
    }

    @Test fun theLaunchReasonFollowsUpdateThenCrashThenKill() {
        assertEquals("update", ExitReasons.sessionReason(true, true, "anr", true))
        assertEquals("after_crash", ExitReasons.sessionReason(false, true, null, false))
        assertEquals("after_crash", ExitReasons.sessionReason(false, false, "anr", false))
        assertEquals("after_kill", ExitReasons.sessionReason(false, false, "low_memory", true))
        assertEquals("launch", ExitReasons.sessionReason(false, false, "low_memory", false))
        assertEquals("launch", ExitReasons.sessionReason(false, false, "user_requested", true))
    }
}
