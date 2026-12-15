package com.sunpride.field.telemetry

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.remember

/** SP-0277: the data-entry form a screen belongs to; the shared input fields report their NAME to it when changed. */
class TrackedForm(val form: String, val mode: String) {
    fun touch(field: String?) = Telemetry.formTouch(form, mode, field)
}

val LocalTrackedForm = compositionLocalOf<TrackedForm?> { null }

/**
 * SP-0277: wraps a form screen. Fields inside it (LabeledField, FieldTextField, QuantityField, PickerField, pickers)
 * start the form on first touch; leaving the screen without a successful submit records form_abandon (Back or
 * navigate). Leaving the app keeps it open: background over 10 minutes or process death decide that later.
 */
@Composable
fun TrackForm(form: String, mode: String, abandonOnLeave: Boolean = true, content: @Composable () -> Unit) {
    val tracked = remember(form, mode) { TrackedForm(form, mode) }
    // [abandonOnLeave] false: the screen also goes away for its own sub-steps; its owner calls formLeft when it closes.
    DisposableEffect(form, abandonOnLeave) { onDispose { if (abandonOnLeave) Telemetry.formLeft(form) } }
    CompositionLocalProvider(LocalTrackedForm provides tracked, content = content)
}

/** SP-0277: the screen (route template, no ids) the Field app shows, from the state FieldApp draws it from. */
object FieldScreens {
    data class Visit(val photo: Boolean = false, val activity: Boolean = false, val order: Boolean = false,
        val orderReview: Boolean = false, val callSheet: Boolean = false)

    fun of(locked: Boolean, mustChangePassword: Boolean, signedOut: Boolean, ready: Boolean, removed: Boolean,
        partnerMode: Boolean, page: String, visit: Visit?, restoring: Boolean = false): String = when {
        locked -> "unlock"
        mustChangePassword -> "change-password/required"
        restoring && signedOut -> "opening-saved-work"
        signedOut -> "sign-in"
        !ready && page !in setOf("account", "support", "change-password", "sync") -> if (removed) "phone-removed" else "register-phone"
        ready && partnerMode && page !in setOf("account", "support", "change-password", "sync") -> "dsr"
        visit != null -> when {
            visit.photo -> "visit/photo"
            visit.activity -> "visit/activity"
            visit.order && visit.orderReview -> "visit/order/review"
            visit.order -> "visit/order"
            visit.callSheet -> "visit/call-sheet"
            else -> "visit"
        }
        page == "customer" -> "customers/[id]"
        page == "customer-list" -> "customers/status"
        else -> page
    }
}
