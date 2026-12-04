package com.sunpride.van.telemetry

import com.sunpride.van.auth.AuthFailure
import com.sunpride.van.auth.NativeApiFailure
import com.sunpride.van.sync.VanSyncFailure
import com.sunpride.van.ui.Page
import com.sunpride.van.ui.TelemetryRoutes
import org.junit.After
import org.junit.Assert.*
import org.junit.Test
import java.io.IOException

class CrashHandlerTest {
    private val rig = Rig()
    @After fun cleanup() { Thread.setDefaultUncaughtExceptionHandler(saved); rig.cleanup() }
    private val saved = Thread.getDefaultUncaughtExceptionHandler()

    @Test fun persistsACrashEventThenChainsTheHandlerThatWasThereBefore() {
        rig.core.start(); rig.core.screen("sell/return")
        val seen = ArrayList<Pair<String, Throwable>>()
        val previous = Thread.UncaughtExceptionHandler { t, e -> seen += t.name to e }
        val handler = CrashHandler(rig.core, { 1_234 }, previous)
        val error = IllegalStateException("cart exploded for seller@example.test")
        handler.uncaughtException(Thread.currentThread(), error)
        assertEquals(1, seen.size); assertSame(error, seen[0].second)
        val crash = rig.of("crash").single().getJSONObject("props")
        assertEquals("java.lang.IllegalStateException", crash.getString("error_type"))
        assertFalse(crash.getString("message").contains("seller@example.test"))
        assertEquals(1_234L, crash.getLong("uptime_ms")); assertEquals("sell/return", crash.getString("screen"))
        assertEquals(Thread.currentThread().name, crash.getString("thread"))
    }

    @Test fun theCrashIsOnDiskBeforeThePreviousHandlerRuns() {
        rig.core.start()
        var onDiskWhenChained = -1
        val previous = Thread.UncaughtExceptionHandler { _, _ -> onDiskWhenChained = EventQueue(java.io.File(rig.dir, "queue.jsonl")).peek(100).count { it.getString("type") == "crash" } }
        CrashHandler(rig.core, { 0 }, previous).uncaughtException(Thread.currentThread(), RuntimeException("x"))
        assertEquals(1, onDiskWhenChained)
    }

    @Test fun aBrokenTelemetryNeverHidesTheOriginalCrash() {
        val broken = TelemetryCore(EventQueue(java.io.File(rig.dir, "q2"), clock = rig.clock), object : TelemetryState {
            override fun get(key: String): String? = null
            override fun put(key: String, value: String) {}
            override fun putNow(key: String, value: String) = throw IllegalStateException("disk gone")
        }, "1", 1)
        var chained = 0
        CrashHandler(broken, { throw RuntimeException("no clock") }, { _, _ -> chained++ }).uncaughtException(Thread.currentThread(), RuntimeException("x"))
        assertEquals(1, chained)
    }

    @Test fun worksWithNoPreviousHandler() {
        CrashHandler(rig.core, { 0 }, null).uncaughtException(Thread.currentThread(), RuntimeException("x"))
        assertEquals(1, rig.of("crash").size)
    }

    @Test fun installPutsItselfInFrontOfTheDefaultHandlerOnlyOnce() {
        val before = Thread.UncaughtExceptionHandler { _, _ -> }
        Thread.setDefaultUncaughtExceptionHandler(before)
        val first = CrashHandler.install(rig.core) { 0 }
        assertNotNull(first); assertSame(first, Thread.getDefaultUncaughtExceptionHandler())
        assertNull(CrashHandler.install(rig.core) { 0 })
        assertSame(first, Thread.getDefaultUncaughtExceptionHandler())
    }

    @Test fun aCrashInsideTheChainedHandlerDoesNotLoopBackIn() {
        val handler = CrashHandler(rig.core, { 0 }, null)
        handler.uncaughtException(Thread.currentThread(), RuntimeException("first"))
        handler.uncaughtException(Thread.currentThread(), RuntimeException("second"))
        assertEquals(2, rig.of("crash").size)
    }
}

class ExitReasonsTest {
    @Test fun mapsEveryReasonTheContractNames() {
        val expected = mapOf(
            android.app.ApplicationExitInfo.REASON_CRASH to "crash", android.app.ApplicationExitInfo.REASON_CRASH_NATIVE to "crash_native",
            android.app.ApplicationExitInfo.REASON_ANR to "anr", android.app.ApplicationExitInfo.REASON_LOW_MEMORY to "low_memory",
            android.app.ApplicationExitInfo.REASON_USER_REQUESTED to "user_requested", android.app.ApplicationExitInfo.REASON_USER_STOPPED to "user_stopped",
            android.app.ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE to "excessive_resource", android.app.ApplicationExitInfo.REASON_SIGNALED to "signaled",
            android.app.ApplicationExitInfo.REASON_INITIALIZATION_FAILURE to "initialization_failure",
            android.app.ApplicationExitInfo.REASON_PERMISSION_CHANGE to "permission_change", android.app.ApplicationExitInfo.REASON_DEPENDENCY_DIED to "dependency_died")
        expected.forEach { (code, word) -> assertEquals(word, ExitReasons.map(code)) }
    }

    @Test fun everythingElseIsOther() {
        listOf(android.app.ApplicationExitInfo.REASON_EXIT_SELF, android.app.ApplicationExitInfo.REASON_UNKNOWN, android.app.ApplicationExitInfo.REASON_OTHER, 999)
            .forEach { assertEquals("other", ExitReasons.map(it)) }
    }
}

class ErrorKindsTest {
    @Test fun noSignalAndWrongPasswordsAreNotErrors() {
        assertNull(ErrorKinds.of(AuthFailure(AuthFailure.Kind.OFFLINE)))
        assertNull(ErrorKinds.of(AuthFailure(AuthFailure.Kind.INVALID_CREDENTIALS)))
        assertNull(ErrorKinds.of(VanSyncFailure("offline", true)))
        assertNull(ErrorKinds.of(IOException("timeout")))
    }

    @Test fun realFailuresAreClassified() {
        assertEquals("sync", ErrorKinds.of(VanSyncFailure("unauthorized", false)))
        assertEquals("api", ErrorKinds.of(NativeApiFailure("x", 409)))
        assertEquals("server", ErrorKinds.of(AuthFailure(AuthFailure.Kind.SERVER)))
        assertEquals("kotlin_caught", ErrorKinds.of(NullPointerException()))
        assertEquals("kotlin_caught", ErrorKinds.of(IllegalStateException("plain check failed")))
    }

    @Test fun aRuleThatSaidNoIsNotAnError() {
        class CartRefused : IllegalStateException("refused")
        assertNull(ErrorKinds.of(CartRefused()))
    }

    @Test fun formResultsFollowTheContractWords() {
        assertEquals("server_rejected", ErrorKinds.formResult(AuthFailure(AuthFailure.Kind.INVALID_CREDENTIALS)))
        assertEquals("error", ErrorKinds.formResult(AuthFailure(AuthFailure.Kind.OFFLINE)))
        assertEquals("validation_failed", ErrorKinds.formResult(IllegalStateException("cart changed")))
        assertEquals("server_rejected", ErrorKinds.formResult(NativeApiFailure("x", 422)))
        assertEquals("error", ErrorKinds.formResult(NativeApiFailure(null, 503)))
        assertEquals("error", ErrorKinds.formResult(RuntimeException("x")))
    }

    @Test fun errorCodesAreFixedWordsNeverMessages() {
        assertEquals("invalid_credentials", ErrorKinds.code(AuthFailure(AuthFailure.Kind.INVALID_CREDENTIALS)))
        assertEquals("version_unsupported", ErrorKinds.code(VanSyncFailure("version_unsupported", false)))
        assertEquals("http_500", ErrorKinds.code(NativeApiFailure(null, 500)))
        assertEquals("NullPointerException", ErrorKinds.code(NullPointerException("secret@example.test")))
    }
}

class ApiPathsTest {
    @Test fun idsBecomePlaceholdersAndQueriesGo() {
        assertEquals("POST /api/sync/push", ApiPaths.template("post", "/api/sync/push"))
        assertEquals("PUT /api/media/uploads/:id", ApiPaths.template("PUT", "/api/media/uploads/6f1c8d7e-3b2a-4c11-9d0e-a1b2c3d4e5f6"))
        assertEquals("GET /api/v1/customers/:id/orders", ApiPaths.template("GET", "/api/v1/customers/12345/orders?x=1"))
        assertEquals("GET /api/me", ApiPaths.template("GET", "/api/me"))
    }
}

class FieldNamesTest {
    @Test fun tagsBecomeStableNamesAndDynamicIdsAreCutOff() {
        assertEquals("email", FieldNames.of("email"))
        assertEquals("new_password", FieldNames.of("new-password"))
        assertEquals("count_pieces", FieldNames.of("count-pieces-8a7c2f10-product-lot"))
        assertEquals("actual", FieldNames.of("actual-12"))
        assertEquals("batch_count", FieldNames.of("batch-count-LOT7:available"))
        assertEquals("store_count", FieldNames.of("store-count-COKE"))
        assertEquals("delivery_note", FieldNames.of("delivery-note"))
        assertEquals("field", FieldNames.of("9999"))
    }
}

class TelemetryIdsTest {
    @Test fun idsAreStableSnakeCaseWords() {
        (TelemetryIds.FORMS.keys + TelemetryIds.PROCESSES.keys).forEach { assertTrue(it, Regex("[a-z][a-z0-9_]{2,40}").matches(it)) }
    }

    @Test fun everyDataEntryAreaTheLeadAskedForHasAForm() {
        val forms = TelemetryIds.FORMS.keys
        listOf("sale", "receipt_reprint", "sale_void", "refund", "return", "damage_report", "load_accept", "load_check", "stock_count", "cash_count",
            "close_trip", "till_close", "till_deposit", "sign_in", "set_password").forEach { assertTrue(it, it in forms) }
    }

    @Test fun requiredFieldNamesAreNormalizedTagsNotLabels() {
        TelemetryIds.FORMS.values.flatten().forEach { assertEquals(it, FieldNames.of(it.replace('_', '-'))) }
    }
}

class TelemetryRoutesTest {
    private fun route(page: Page, store: Boolean = false) = TelemetryRoutes.of(page, store, true, true, false, TelemetryRoutes.Phone.READY)

    @Test fun everyPageHasARouteTemplateWithNoIdsOrNames() {
        for (store in listOf(false, true)) Page.entries.forEach { page ->
            val r = route(page, store)
            assertTrue("$page -> $r", Regex("[a-z_\\[\\]/]+").matches(r))
        }
    }

    @Test fun theCustomerPageIsATemplateNotACustomer() = assertEquals("sell/customers/[id]", route(Page.CUSTOMER))

    @Test fun homeIsTodayOnTheVanAndTheTillInTheStore() {
        assertEquals("today", route(Page.HOME)); assertEquals("till/home", route(Page.HOME, store = true))
    }

    @Test fun statesBeforeTheSignedInPagesHaveTheirOwnRoutes() {
        fun r(initialized: Boolean = true, signedIn: Boolean = true, mustChange: Boolean = false, phone: TelemetryRoutes.Phone = TelemetryRoutes.Phone.READY, page: Page = Page.HOME) =
            TelemetryRoutes.of(page, false, initialized, signedIn, mustChange, phone)
        assertEquals("startup", r(initialized = false))
        assertEquals("sign_in", r(signedIn = false))
        assertEquals("account/set_password", r(mustChange = true))
        assertEquals("register/checking", r(phone = TelemetryRoutes.Phone.CHECKING))
        assertEquals("register/phone_code", r(phone = TelemetryRoutes.Phone.REGISTER))
        assertEquals("register/removed", r(phone = TelemetryRoutes.Phone.REMOVED))
        assertEquals("more/printer", r(signedIn = false, page = Page.PRINTER))
    }

    @Test fun findProductIsASellingStepOnlyWhilePickingForASale() {
        assertEquals("stock/products", TelemetryRoutes.page(Page.PRODUCTS, false, false))
        assertEquals("sell/products", TelemetryRoutes.page(Page.PRODUCTS, false, true))
    }

    @Test fun routesAreUnique() {
        val routes = Page.entries.map { TelemetryRoutes.page(it, false) }
        assertEquals(routes.size, routes.toSet().size)
    }
}
