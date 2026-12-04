package com.sunpride.van.telemetry

import org.junit.After
import org.junit.Assert.*
import org.junit.Test

class FormTrackerTest {
    private val rig = Rig()
    @After fun cleanup() = rig.cleanup()
    private val forms get() = rig.core.forms

    @Test fun merelyLookingAtAFormReportsNothing() {
        forms.show("cash_count")
        forms.leave("cash_count", AbandonReason.NAVIGATE)
        assertTrue(rig.types().none { it.startsWith("form_") })
    }

    @Test fun firstFieldStartsTheFormAndAbandonListsNamesNotValues() {
        forms.show("walk_in_customer")
        forms.field("walk_in_customer", "walk_in_name", true)
        rig.clock.advance(4_000)
        forms.leave("walk_in_customer", AbandonReason.BACK)
        assertEquals(listOf("form_start", "form_abandon"), rig.types().filter { it.startsWith("form_") })
        val p = rig.props("form_abandon").single()
        assertEquals("walk_in_customer", p.getString("form"))
        assertEquals(listOf("walk_in_name"), p.getJSONArray("filled_fields").strings())
        assertEquals(listOf("walk_in_reason"), p.getJSONArray("missing_required").strings())
        assertEquals("walk_in_name", p.getString("last_field"))
        assertEquals(4_000L, p.getLong("duration_ms"))
        assertEquals("back", p.getString("reason"))
        assertEquals("new", rig.props("form_start").single().getString("mode"))
    }

    @Test fun anEmptiedFieldIsNoLongerFilled() {
        forms.field("sign_in", "email", true); forms.field("sign_in", "email", false)
        forms.leave("sign_in", AbandonReason.NAVIGATE)
        assertEquals(emptyList<String>(), rig.props("form_abandon").single().getJSONArray("filled_fields").strings())
        assertEquals(listOf("email", "password"), rig.props("form_abandon").single().getJSONArray("missing_required").strings())
    }

    @Test fun aSuccessfulSubmitClosesTheFormSoLeavingIsNotAnAbandon() {
        forms.field("sign_in", "email", true)
        forms.submit("sign_in", FormResult.SUCCESS)
        forms.leave("sign_in", AbandonReason.NAVIGATE)
        assertEquals(0, rig.of("form_abandon").size)
        val p = rig.props("form_submit").single()
        assertEquals("success", p.getString("result")); assertEquals(0, p.getJSONArray("missing_fields").length())
    }

    @Test fun aRefusedSubmitKeepsTheFormOpenAndItIsAbandonedLater() {
        forms.field("collection", "collection_amount", true)
        forms.fieldError("collection", "collection_amount", "too_much")
        forms.submit("collection", FormResult.VALIDATION_FAILED, listOf("collection_amount"))
        forms.abandonAll(AbandonReason.SESSION_END)
        assertEquals("form_field_error", rig.types().first { it == "form_field_error" })
        assertEquals("too_much", rig.props("form_field_error").single().getString("code"))
        assertEquals(listOf("collection_amount"), rig.props("form_submit").single().getJSONArray("missing_fields").strings())
        assertEquals("session_end", rig.props("form_abandon").single().getString("reason"))
    }

    @Test fun draftHeldFieldsCountAsFilledButTypedOnesAreNotReplaced() {
        forms.field("sale", "payment_method", true)
        forms.filled("sale", listOf("customer", "items"))
        forms.leave("sale", AbandonReason.SAVED_DRAFT)
        val p = rig.props("form_abandon").single()
        assertEquals(setOf("payment_method", "customer", "items"), p.getJSONArray("filled_fields").strings().toSet())
        assertEquals(emptyList<String>(), p.getJSONArray("missing_required").strings())
        assertEquals("saved_draft", p.getString("reason"))
    }

    @Test fun abandonAllReportsEveryOpenFormOnce() {
        forms.field("sign_in", "email", true); forms.field("return", "return_note", true)
        forms.abandonAll(AbandonReason.BACKGROUND)
        forms.abandonAll(AbandonReason.BACKGROUND)
        assertEquals(2, rig.of("form_abandon").size)
    }

    @Test fun neverCarriesTheTypedText() {
        forms.field("sign_in", "password", true)
        forms.leave("sign_in", AbandonReason.NAVIGATE)
        assertFalse(rig.events().joinToString { it.toString() }.contains("hunter2"))
    }
}

class FormStackTest {
    @After fun clear() { while (FormStack.top() != null) FormStack.remove(FormStack.top()!!) }

    @Test fun aFieldBelongsToTheDialogOnTopOfThePageNotThePageBelow() {
        FormStack.push("cash_count"); FormStack.push("sale_void")
        assertEquals("sale_void", formForField("sale"))
        FormStack.remove("sale_void")
        assertEquals("cash_count", formForField("sale"))
    }

    @Test fun withNoFormOnScreenTheSurroundingScopeIsUsed() {
        assertEquals("sale", formForField("sale")); assertNull(formForField(null))
    }
}

class ProcessTrackerTest {
    private val rig = Rig()
    @After fun cleanup() = rig.cleanup()

    @Test fun aStartedProcessThatNeverFinishesIsAbandonedAtItsLastStep() {
        rig.core.processes.step("sale", "cart", TelemetryIds.STARTED, "ref1")
        rig.core.processes.step("sale", "checkout", TelemetryIds.STARTED, "ref1")
        rig.core.processes.abandonOpen()
        val last = rig.props("process").last()
        assertEquals("abandoned", last.getString("status")); assertEquals("checkout", last.getString("step")); assertEquals("ref1", last.getString("ref"))
    }

    @Test fun aCompletedOrFailedProcessIsNotAbandoned() {
        rig.core.processes.step("sale", "cart", TelemetryIds.STARTED, "a")
        rig.core.processes.step("sale", "saved", TelemetryIds.COMPLETED, "a")
        rig.core.processes.step("return", "capture", TelemetryIds.STARTED, "b")
        rig.core.processes.step("return", "capture", TelemetryIds.FAILED, "b", "boom")
        rig.core.processes.abandonOpen()
        assertEquals(0, rig.props("process").count { it.getString("status") == "abandoned" })
        assertEquals("boom", rig.props("process").last().getString("error_code"))
    }

    @Test fun twoSalesAreTwoProcesses() {
        rig.core.processes.step("sale", "cart", TelemetryIds.STARTED, "a")
        rig.core.processes.step("sale", "cart", TelemetryIds.STARTED, "b")
        rig.core.processes.step("sale", "saved", TelemetryIds.COMPLETED, "a")
        rig.core.processes.abandonOpen()
        val abandoned = rig.props("process").filter { it.getString("status") == "abandoned" }
        assertEquals(listOf("b"), abandoned.map { it.getString("ref") })
    }

    @Test fun processIdsInTheCatalogueCoverEveryAreaTheLeadAskedFor() {
        assertTrue(TelemetryIds.PROCESSES.keys.containsAll(listOf("sale", "receipt_print", "return", "load", "close_day", "sync", "sign_in", "register", "app_update")))
    }
}
