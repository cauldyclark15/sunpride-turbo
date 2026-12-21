package com.sunpride.field.telemetry

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** SP-0277: sessions, stopping points, restarts after a crash or kill, and unfinished forms. */
class SessionRulesTest {
    private var next = 0
    private val rules = SessionRules { "s${++next}" }
    private val min = 60_000L

    @Test fun aFirstLaunchStartsASessionWithItsColdStart() {
        val step = rules.coldStart(TelemetryState(), 1_000, 90, emptyList(), 850)
        assertEquals(listOf("session_start"), step.emits.map { it.type })
        assertEquals("launch", step.emits[0].props.getString("reason"))
        assertEquals(850, step.emits[0].props.getLong("cold_start_ms"))
        assertEquals("s1", step.state.sessionId); assertFalse(step.state.sessionEnded); assertEquals(90, step.state.versionCode)
    }

    @Test fun aSessionTheProcessNeverClosedEndsAtItsLastScreenAndItsOpenFormIsAbandoned() {
        val forms = FormTracker({ 0L }, { _, _ -> }).apply { touch("customer_enrollment", "new", "customerName") }.snapshot()
        val before = TelemetryState(sessionId = "old", sessionStartedAt = 10 * min, lastSeenAt = 25 * min, lastScreen = "census",
            sessionEnded = false, versionCode = 90, forms = forms, exitsReadAt = 5)
        val kill = ExitReasons.Exit(3, "low memory", 400, 26 * min, 100, 200)
        val step = rules.coldStart(before, 60 * min, 90, listOf(kill), null)
        assertEquals(listOf("app_exit", "form_abandon", "session_end", "session_start"), step.emits.map { it.type })
        assertTrue(step.emits.take(3).all { it.sessionId == "old" })
        val abandon = step.emits[1].props
        assertEquals("process_death", abandon.getString("reason")); assertEquals("customer_name", abandon.getString("last_field"))
        val end = step.emits[2]
        assertEquals("census", end.props.getString("last_screen")); assertEquals(15 * min, end.props.getLong("duration_ms"))
        assertEquals(25 * min, end.ts)
        assertEquals("after_kill", step.emits[3].props.getString("reason"))
        assertEquals(26 * min, step.state.exitsReadAt)
        assertNull(step.state.forms)
    }

    @Test fun aRecordedCrashStartsTheNextSessionAfterCrash() {
        val before = TelemetryState(sessionId = "old", sessionStartedAt = 0, lastSeenAt = 5, sessionEnded = false, versionCode = 90, crashRecorded = true)
        val step = rules.coldStart(before, 100, 90, emptyList(), null)
        assertEquals("after_crash", step.emits.last().props.getString("reason"))
        assertFalse(step.state.crashRecorded)
    }

    @Test fun aNewVersionStartsAnUpdateSessionAndCompletesTheUpdateProcess() {
        val step = rules.coldStart(TelemetryState(sessionId = "old", sessionEnded = true, versionCode = 89), 100, 90, emptyList(), null)
        assertEquals("update", step.emits.first { it.type == "session_start" }.props.getString("reason"))
        val update = step.emits.first { it.type == "process" }.props
        assertEquals("app_update", update.getString("process")); assertEquals("completed", update.getString("status"))
    }

    @Test fun backgroundUnderThirtyMinutesKeepsTheSessionAndOverItStartsANewOne() {
        val running = rules.coldStart(TelemetryState(), 0, 90, emptyList(), null).state
        val away = rules.background(running.copy(lastScreen = "home"), 10 * min, "customers")
        assertEquals("customers", away.lastScreen)
        val back = rules.foreground(away, 39 * min)
        assertTrue(back.emits.isEmpty()); assertEquals(running.sessionId, back.state.sessionId); assertNull(back.state.backgroundAt)
        val later = rules.foreground(rules.background(back.state, 40 * min, "route"), 71 * min)
        assertEquals(listOf("session_end", "session_start"), later.emits.map { it.type })
        assertEquals("route", later.emits[0].props.getString("last_screen")); assertEquals(40 * min, later.emits[0].ts)
        assertEquals("resume", later.emits[1].props.getString("reason"))
        assertEquals(later.emits[1].sessionId, later.state.sessionId)
    }

    @Test fun stateSurvivesItsFile() {
        val s = TelemetryState("a", 1, 2, 3, "visit", false, 90, 4, true, JSONObject().put("forms", org.json.JSONArray()), 5, 6, 7)
        assertEquals(s.copy(forms = null), TelemetryState.parse(s.json().toString()).copy(forms = null))
        assertEquals(TelemetryState(), TelemetryState.parse("not json"))
    }
}

/** SP-0277: unfinished forms carry field NAMES only and end exactly once. */
class FormTrackerTest {
    private var now = 0L
    private val events = mutableListOf<Pair<String, JSONObject>>()
    private var persisted = 0
    private val forms = FormTracker({ now }, { type, p -> events += type to p }, { persisted++ })

    @Test fun theFirstTouchStartsTheFormAndKeystrokesDoNotRewriteTheDisk() {
        forms.touch("customer_enrollment", "new", "Store name")
        repeat(5) { forms.touch("customer_enrollment", "new", "Store name") }
        forms.touch("customer_enrollment", "new", "mobileNo")
        assertEquals(listOf("form_start"), events.map { it.first })
        assertEquals("new", events[0].second.getString("mode"))
        assertEquals(2, persisted)
    }

    @Test fun abandonListsFilledAndMissingNamesTheLastFieldAndTheReason() {
        forms.touch("customer_enrollment", "draft", "customerName")
        now = 5_000
        forms.touch("customer_enrollment", "draft", "Owner phone (optional)")
        forms.missing("customer_enrollment", listOf("regionCode", "storefrontPhoto"))
        now = 9_000
        forms.abandon("customer_enrollment", "back")
        val p = events.last().second
        assertEquals("form_abandon", events.last().first)
        assertEquals(listOf("customer_name", "owner_phone"), (0 until p.getJSONArray("filled_fields").length()).map { p.getJSONArray("filled_fields").getString(it) })
        assertEquals("region_code", p.getJSONArray("missing_required").getString(0))
        assertEquals("owner_phone", p.getString("last_field")); assertEquals(9_000, p.getLong("duration_ms"))
        assertEquals("back", p.getString("reason")); assertEquals("draft", p.getString("mode"))
        forms.abandon("customer_enrollment", "navigate")
        assertEquals("abandon happens once", 1, events.count { it.first == "form_abandon" })
    }

    @Test fun aSuccessfulOrOfflineSubmitEndsTheFormButAValidationFailureDoesNot() {
        forms.touch("order", "new", "quantity")
        forms.submit("order", "validation_failed", listOf("requestedDeliveryDate"))
        assertTrue(forms.isOpen("order"))
        assertEquals("requested_delivery_date", events.last().second.getJSONArray("missing_fields").getString(0))
        forms.submit("order", "queued_offline")
        assertFalse(forms.isOpen("order"))
        forms.abandon("order", "navigate")
        assertEquals(0, events.count { it.first == "form_abandon" })
    }

    @Test fun aFieldErrorCarriesTheFieldNameAndAFixedCode() {
        forms.fieldError("customer_enrollment", "mobileNo", "invalid")
        val p = events.single().second
        assertEquals("mobile_no", p.getString("field")); assertEquals("invalid", p.getString("code"))
    }

    @Test fun anOpenFormSurvivesTheProcessForItsProcessDeathAbandon() {
        forms.touch("cash_remittance", "new", "Amount")
        forms.touch("visit", "new", null)
        val restored = FormTracker.restore(forms.snapshot())
        assertEquals(listOf("cash_remittance", "visit"), restored.map { it.form })
        assertEquals("amount", restored[0].lastField)
        forms.abandonAll("session_end")
        assertEquals(2, events.count { it.first == "form_abandon" && it.second.getString("reason") == "session_end" })
        assertTrue(FormTracker.restore(forms.snapshot()).isEmpty())
    }

    @Test fun fieldNamesAreStableKeys() {
        assertEquals("customer_name", FormFields.key("customerName"))
        assertEquals("landmark", FormFields.key("Landmark (optional)"))
        assertEquals("amount_php", FormFields.key("Amount (PHP) *"))
    }
}

/** SP-0277: screen views/leaves and the Field app's route templates (never ids). */
class ScreenTrackerTest {
    @Test fun eachScreenChangeLeavesThePreviousOneWithItsDwell() {
        var now = 0L
        val events = mutableListOf<Triple<String, String, JSONObject>>()
        val screens = ScreenTracker({ now }) { type, screen, p -> events += Triple(type, screen, p) }
        screens.show("home"); now = 4_000; screens.show("home"); screens.show("customers")
        assertEquals(listOf("screen_view", "screen_leave", "screen_view"), events.map { it.first })
        assertEquals(4_000, events[1].third.getLong("dwell_ms"))
        assertEquals("home", events[2].third.getString("from_screen"))
        now = 10_000; screens.pause(); screens.pause()
        assertEquals("background leaves the screen once", 2, events.count { it.first == "screen_leave" })
        assertEquals(6_000, events.last().third.getLong("dwell_ms"))
        now = 99_000; screens.restart()
        assertEquals("screen_view" to "customers", events.last().first to events.last().second)
        now = 100_000; screens.show("route")
        assertEquals(1_000, events[events.size - 2].third.getLong("dwell_ms"))
    }

    @Test fun fieldScreensAreRouteTemplates() {
        fun of(page: String, visit: FieldScreens.Visit? = null, ready: Boolean = true) =
            FieldScreens.of(false, false, false, ready, false, false, page, visit)
        assertEquals("customers/[id]", of("customer"))
        assertEquals("census", of("census"))
        assertEquals("visit/order/review", of("home", FieldScreens.Visit(order = true, orderReview = true)))
        assertEquals("visit", of("route", FieldScreens.Visit()))
        assertEquals("register-phone", of("home", ready = false))
        assertEquals("account", of("account", ready = false))
        assertEquals("opening-saved-work", FieldScreens.of(false, false, true, false, false, false, "census", null, restoring = true))
        assertEquals("opening-saved-work", FieldScreens.of(false, false, false, false, false, false, "home", null, restoring = true))
        assertEquals("unlock", FieldScreens.of(true, true, true, false, false, false, "home", null, restoring = true))
        assertEquals("sign-in", FieldScreens.of(false, false, true, false, false, false, "home", null))
        assertEquals("unlock", FieldScreens.of(true, true, true, false, false, false, "home", null))
    }

    @Test fun apiEndpointsAreTemplates() {
        assertEquals("POST /api/v1/customers/:id/amend", ApiEndpoints.template("post", "/api/v1/customers/8f14e45f-ceea-467f-a8f0-123456789abc/amend"))
        assertEquals("GET /api/me", ApiEndpoints.template("GET", "/api/me"))
        assertEquals("PUT /api/media/uploads/:id", ApiEndpoints.template("PUT", "/api/media/uploads/up_123456789abc"))
        assertEquals("GET /api/v1/orders/:id", ApiEndpoints.template("GET", "/api/v1/orders/4521"))
    }
}
