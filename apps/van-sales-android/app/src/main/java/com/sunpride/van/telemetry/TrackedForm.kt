package com.sunpride.van.telemetry

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.compositionLocalOf

/** The form a text field belongs to when no dialog is on top of it; [LabeledField] reports the field NAME (never its text) to that form. */
val LocalFormScope = compositionLocalOf<String?> { null }

/**
 * Forms that are on screen, oldest first. A dialog or sheet shown over a page is later in this list, so a field typed into a dialog
 * belongs to the dialog's form and not to the page below it.
 */
internal object FormStack {
    private val shown = ArrayList<String>()
    @Synchronized fun push(form: String) { shown += form }
    @Synchronized fun remove(form: String) { shown.lastIndexOf(form).let { if (it >= 0) shown.removeAt(it) } }
    @Synchronized fun top(): String? = shown.lastOrNull()
}

/** The form a field being typed into right now belongs to: the topmost form on screen, else the surrounding [FormFields] scope. */
fun formForField(scoped: String?): String? = FormStack.top() ?: scoped

/** Marks a form as on screen. Once the person has touched it, leaving without a successful submit becomes one `form_abandon`. */
@Composable fun TrackedForm(form: String) {
    DisposableEffect(form) {
        FormStack.push(form)
        Telemetry.formShown(form)
        onDispose { FormStack.remove(form); Telemetry.formLeave(form) }
    }
}

/** Tells the text fields below which form they belong to, for a form whose open/closed state is decided elsewhere (a sale in progress). */
@Composable fun FormFields(form: String, content: @Composable () -> Unit) {
    CompositionLocalProvider(LocalFormScope provides form) { content() }
}

/** A tracked form that also tells its text fields which form they are in. */
@Composable fun FormScope(form: String, content: @Composable () -> Unit) {
    TrackedForm(form)
    CompositionLocalProvider(LocalFormScope provides form) { content() }
}
