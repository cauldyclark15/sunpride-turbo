package com.sunpride.van.telemetry

import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Test

class TelemetryCoreTest {
    private val made = ArrayList<Rig>()
    private fun rig(state: MemoryState = MemoryState(), clock: TestClock = TestClock(), version: Int = 90, dir: java.io.File? = null): Rig =
        (if (dir != null) Rig(dir, state, clock, version) else Rig(state = state, clock = clock, versionCode = version)).also { made += it }
    @After fun cleanup() = made.forEach { it.cleanup() }

    @Test fun firstLaunchStartsASessionWithAnInstallId() {
        val r = rig(); r.core.start()
        assertEquals("launch", r.props("session_start").single().getString("reason"))
        assertTrue(r.state.map["install_id"]!!.isNotBlank())
        assertEquals(r.state.map["install_id"], r.core.installId)
        assertEquals(r.core.sessionId, r.of("session_start").single().getString("sid"))
    }

    @Test fun theInstallIdSurvivesRestartsAndTheSessionIdDoesNot() {
        val state = MemoryState(); val dir = java.nio.file.Files.createTempDirectory("t").toFile()
        val a = rig(state, dir = dir); a.core.start()
        val b = rig(state, dir = dir); b.core.start()
        assertEquals(a.core.installId, b.core.installId)
        assertNotEquals(a.core.sessionId, b.core.sessionId)
    }

    @Test fun aProcessKilledWithoutWarningIsEndedNextLaunchAtItsStoppingPoint() {
        val state = MemoryState(); val clock = TestClock(); val dir = java.nio.file.Files.createTempDirectory("t").toFile()
        val first = rig(state, clock, dir = dir); first.core.start()
        first.core.screen("sell/cart"); clock.advance(90_000); first.core.screen("sell/checkout"); clock.advance(30_000)
        first.core.background() // last seen here; then the OS kills the process
        clock.advance(3_600_000)
        val second = rig(state, clock, dir = dir); second.core.start()
        val end = second.props("session_end").single()
        assertEquals("sell/checkout", end.getString("last_screen"))
        assertEquals(120_000L, end.getLong("duration_ms"))
        assertEquals(first.core.sessionId, second.of("session_end").single().getString("sid"))
        assertEquals("after_kill", second.props("session_start").last().getString("reason"))
    }

    @Test fun aCrashMakesTheNextLaunchAfterCrashAndKeepsTheCrashEvent() {
        val state = MemoryState(); val clock = TestClock(); val dir = java.nio.file.Files.createTempDirectory("t").toFile()
        val first = rig(state, clock, dir = dir); first.core.start(); first.core.screen("sell/return")
        first.core.crash("main", IllegalStateException("boom"), 4_200)
        val second = rig(state, clock, dir = dir); second.core.start()
        assertEquals("after_crash", second.props("session_start").last().getString("reason"))
        val crash = second.of("crash").single()
        assertEquals(first.core.sessionId, crash.getString("sid"))
        val p = crash.getJSONObject("props")
        assertEquals("java.lang.IllegalStateException", p.getString("error_type")); assertEquals("boom", p.getString("message"))
        assertEquals("main", p.getString("thread")); assertEquals(4_200L, p.getLong("uptime_ms")); assertEquals("sell/return", p.getString("screen"))
        assertEquals(16, p.getString("signature").length); assertTrue(p.getJSONArray("frames").length() in 1..30)
    }

    @Test fun anUpdatedBuildStartsAnUpdateSessionAndCompletesAppUpdate() {
        val state = MemoryState(); val dir = java.nio.file.Files.createTempDirectory("t").toFile()
        rig(state, version = 89, dir = dir).core.start()
        val r = rig(state, version = 90, dir = dir); r.core.start()
        assertEquals("update", r.props("session_start").last().getString("reason"))
        assertTrue(r.props("process").any { it.getString("process") == "app_update" && it.getString("status") == "completed" })
    }

    @Test fun anAskedForUpdateThatHappenedIsNotAlsoReportedAbandoned() {
        val state = MemoryState(); val dir = java.nio.file.Files.createTempDirectory("t").toFile()
        val old = rig(state, version = 89, dir = dir); old.core.start()
        old.core.processes.step("app_update", "download_opened", TelemetryIds.STARTED)
        old.core.background()
        val r = rig(state, version = 90, dir = dir); r.core.start()
        assertEquals(0, r.props("process").count { it.getString("process") == "app_update" && it.getString("status") == "abandoned" })
    }

    @Test fun openFormsAndProcessesOfAKilledProcessAreReportedAbandonedNextLaunch() {
        val state = MemoryState(); val clock = TestClock(); val dir = java.nio.file.Files.createTempDirectory("t").toFile()
        val first = rig(state, clock, dir = dir); first.core.start()
        first.core.forms.field("cash_count", "cash_pieces", true)
        first.core.processes.step("close_day", "cash_count", TelemetryIds.STARTED)
        first.core.background()
        val second = rig(state, clock, dir = dir); second.core.start()
        val form = second.props("form_abandon").single()
        assertEquals("cash_count", form.getString("form")); assertEquals("session_end", form.getString("reason"))
        assertEquals(listOf("cash_pieces"), form.getJSONArray("filled_fields").strings())
        assertEquals("abandoned", second.props("process").last { it.getString("process") == "close_day" }.getString("status"))
    }

    @Test fun screensReportViewLeaveDwellAndWhereTheyCameFrom() {
        val r = rig(); r.core.start()
        r.core.screen("today"); r.clock.advance(5_000); r.core.screen("sell/customers"); r.clock.advance(2_000); r.core.screen("sell/customers")
        val views = r.props("screen_view"); val leaves = r.props("screen_leave")
        assertEquals(listOf("today", "sell/customers"), views.map { it.getString("screen") })
        assertTrue(views[0].isNull("from_screen")); assertEquals("today", views[1].getString("from_screen"))
        assertEquals(1, leaves.size); assertEquals("today", leaves[0].getString("screen")); assertEquals(5_000L, leaves[0].getLong("dwell_ms"))
        assertEquals("sell/customers", r.of("screen_view").last().getString("screen"))
    }

    @Test fun timeInTheBackgroundDoesNotCountAsDwell() {
        val r = rig(); r.core.start(); r.core.screen("today")
        r.clock.advance(3_000); r.core.background(); r.clock.advance(120_000); r.core.foreground(); r.clock.advance(1_000); r.core.screen("more")
        assertEquals(4_000L, r.props("screen_leave").single().getLong("dwell_ms"))
    }

    @Test fun awayMoreThan30MinutesEndsTheSessionAtTheStoppingPointAndStartsAResumeSession() {
        val r = rig(); r.core.start(); r.core.screen("sell/checkout")
        r.core.forms.field("sale", "payment_reference", true)
        val before = r.core.sessionId
        r.clock.advance(10_000); r.core.background()
        r.clock.advance(31 * 60_000L); r.core.foreground()
        val end = r.props("session_end").single()
        assertEquals("sell/checkout", end.getString("last_screen")); assertEquals(10_000L, end.getLong("duration_ms"))
        assertEquals(before, r.of("session_end").single().getString("sid"))
        assertNotEquals(before, r.core.sessionId)
        assertEquals("resume", r.props("session_start").last().getString("reason"))
        assertEquals("session_end", r.props("form_abandon").single().getString("reason"))
        assertEquals("sell/checkout", r.props("screen_view").last().getString("screen")) // the new session begins on the same screen
    }

    @Test fun awayMoreThan10MinutesAbandonsOpenFormsButKeepsTheSession() {
        val r = rig(); r.core.start(); r.core.screen("today/cash_count"); r.core.forms.field("cash_count", "cash_pieces", true)
        val sid = r.core.sessionId
        r.core.background(); r.clock.advance(11 * 60_000L); r.core.foreground()
        assertEquals("background", r.props("form_abandon").single().getString("reason"))
        assertEquals(sid, r.core.sessionId); assertEquals(0, r.of("session_end").size)
    }

    @Test fun awayLessThan10MinutesKeepsFormsOpen() {
        val r = rig(); r.core.start(); r.core.forms.field("cash_count", "cash_pieces", true)
        r.core.background(); r.clock.advance(9 * 60_000L); r.core.foreground()
        assertEquals(0, r.of("form_abandon").size)
    }

    @Test fun errorsAreRedactedBoundedAndTheSameErrorWithinAMinuteIsOneRow() {
        val r = rig(); r.core.start()
        val e = IllegalStateException("fail for juan@example.test " + "m".repeat(500))
        r.core.error("kotlin_caught", e); r.core.error("kotlin_caught", e)
        val p = r.props("error").single()
        assertEquals("kotlin_caught", p.getString("kind")); assertFalse(p.getString("message").contains("juan@example.test"))
        assertTrue(p.getString("message").length <= 300); assertFalse(p.getBoolean("fatal"))
        assertEquals(ErrorInfo.signature(e.javaClass.name, e.stackTrace.toList()), p.getString("signature"))
        r.clock.advance(61_000); r.core.error("kotlin_caught", e)
        assertEquals(2, r.of("error").size)
    }

    @Test fun apiCallsAreOnlyReportedWhenFailedOrSlow() {
        val r = rig(); r.core.start()
        r.core.apiCall("POST /api/sync/push", "POST", 200, 400, false)
        r.core.apiCall("POST /api/sync/push", "POST", 200, 3_001, false)
        r.core.apiCall("POST /api/sync/push", "POST", 500, 100, false)
        r.core.apiCall("GET /api/me", "GET", 0, 20_000, true)
        assertEquals(listOf(200, 500, 0), r.props("api_call").map { it.getInt("status") })
        assertTrue(r.props("api_call").last().getBoolean("offline"))
    }

    @Test fun syncHealthIsAtMostOncePer15Minutes() {
        val r = rig(); r.core.start()
        assertTrue(r.core.syncHealthDue())
        r.core.syncHealth(3, 600, 0, 1, "ok"); assertFalse(r.core.syncHealthDue())
        r.core.syncHealth(4, 700, 0, 1, "ok")
        r.clock.advance(15 * 60_000L); assertTrue(r.core.syncHealthDue()); r.core.syncHealth(5, 800, 1, 1, "failed")
        assertEquals(listOf(3, 5), r.props("sync_health").map { it.getInt("pending") })
    }

    @Test fun aQuietCompletedSyncIsNotedEveryFiveMinutesButEveryFailureIs() {
        val r = rig(); r.core.start()
        r.core.syncProcess(null); r.core.syncProcess(null); r.core.syncProcess("offline"); r.core.syncProcess("offline")
        assertEquals(listOf("completed", "failed", "failed"), r.props("process").map { it.getString("status") })
        r.clock.advance(5 * 60_000L); r.core.syncProcess(null)
        assertEquals(4, r.of("process").size)
    }

    @Test fun permissionConnectivityAndExitEventsUseTheContractProps() {
        val r = rig(); r.core.start()
        r.core.permission("camera", "denied"); r.core.connectivity(false, null); r.core.connectivity(true, 95)
        r.core.appExit("anr", "user request after ANR", 100, 1_799_999_000_000L, 120_000, 240_000)
        assertEquals("camera", r.props("permission").single().getString("name"))
        assertEquals(listOf("offline", "online"), r.props("connectivity").map { it.getString("state") })
        assertEquals(95L, r.props("connectivity").last().getLong("offline_for_s"))
        val x = r.props("app_exit").single()
        assertEquals("anr", x.getString("reason")); assertEquals(120_000L, x.getLong("pss_kb")); assertTrue(x.getString("exit_ts").endsWith("Z"))
    }

    @Test fun everyEventCarriesItsSessionBuildAndVersionForTheUploader() {
        val r = rig(); r.core.start(); r.core.screen("today")
        r.events().forEach { e ->
            assertTrue(e.getString("id").isNotBlank()); assertEquals("1.0.0-beta.90", e.getString("ver")); assertEquals("90", e.getString("build"))
            assertEquals(r.core.sessionId, e.getString("sid")); assertTrue(e.getLong("t") > 0)
        }
    }

    @Test fun aSaveWithNoNetworkIsQueuedOfflineAndStillClosesTheForm() {
        var offline = false
        val r = rig(); val core = TelemetryCore(r.queue, MemoryState(), "1", 1, r.clock, offline = { offline })
        core.forms.field("sale", "customer", true); core.forms.submit("sale", FormResult.SUCCESS)
        offline = true
        core.forms.field("sale", "customer", true); core.forms.submit("sale", FormResult.SUCCESS); core.forms.leave("sale", AbandonReason.NAVIGATE)
        assertEquals(listOf("success", "queued_offline"), r.props("form_submit").map { it.getString("result") })
        assertEquals(0, r.of("form_abandon").size)
        core.forms.field("sale", "customer", true); core.forms.submit("sale", FormResult.VALIDATION_FAILED)
        assertEquals("validation_failed", r.props("form_submit").last().getString("result"))
    }

    @Test fun neverThrowsEvenWhenTheQueueCannotBeWritten() {
        val state = MemoryState()
        val blocked = java.nio.file.Files.createTempFile("blocked", "x").toFile()
        val core = TelemetryCore(EventQueue(java.io.File(blocked, "q"), clock = TestClock()), state, "1", 1)
        core.start(); core.screen("a"); core.error("api", RuntimeException("x")); core.crash("t", RuntimeException("y"), 1)
        blocked.delete()
    }
}
