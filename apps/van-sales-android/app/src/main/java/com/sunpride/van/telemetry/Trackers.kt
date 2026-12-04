package com.sunpride.van.telemetry

import org.json.JSONArray
import org.json.JSONObject

/**
 * SP-0278: which forms are open and what has been filled. Only field NAMES are kept (never what was typed).
 * A form that is left without a successful submit becomes one `form_abandon`.
 */
class FormTracker(private val clock: () -> Long, private val required: (String) -> List<String>,
                  private val emit: (type: String, props: JSONObject, at: Long?) -> Unit, private val changed: () -> Unit,
                  /** Adjusts a submit result before it is reported (a save with no network is `queued_offline`). */
                  private val resultFor: (String) -> String = { it }) {
    class Open(val form: String, val mode: String, val startedAt: Long) {
        /** Fields reported one by one (a text field gained or lost text). */
        val typed = LinkedHashSet<String>()
        /** Fields that live in a draft in memory (items in a cart, lines of a return); set as a whole. */
        val derived = LinkedHashSet<String>()
        var lastField: String? = null
        val filled: Set<String> get() = LinkedHashSet(typed).also { it += derived }
    }
    private val open = LinkedHashMap<String, Open>()
    private val shown = HashSet<String>()

    @Synchronized fun isOpen(form: String) = form in open

    /** The form is on screen. Nothing is reported until the person interacts with it, so merely looking at a screen is not a form. */
    @Synchronized fun show(form: String) { shown += form }

    /** First interaction with a form (the screen or sheet was shown). Calling it again for an open form does nothing. */
    @Synchronized fun start(form: String, mode: String = "new") {
        if (form in open) return
        open[form] = Open(form, mode, clock())
        emit("form_start", JSONObject().put("form", form).put("mode", mode), null)
        changed()
    }

    /** A field now holds something ([filled]) or was emptied again. Opens the form when it was not open (a field is an interaction). */
    @Synchronized fun field(form: String, name: String, filled: Boolean) {
        start(form)
        val f = open.getValue(form)
        f.lastField = name
        if (filled) f.typed += name else f.typed -= name
        changed()
    }

    /** Sets the draft-held fields at once, for forms whose fields live in a draft rather than in text fields. */
    @Synchronized fun filled(form: String, names: Collection<String>) {
        start(form)
        val f = open.getValue(form)
        if (f.derived == names.toSet()) return
        names.firstOrNull { it !in f.derived }?.let { f.lastField = it }
        f.derived.clear(); f.derived += names
        changed()
    }

    @Synchronized fun fieldError(form: String, field: String, code: String) {
        start(form)
        open.getValue(form).lastField = field
        emit("form_field_error", JSONObject().put("form", form).put("field", field).put("code", code), null)
    }

    /**
     * Submit attempted. A saved result (`success`, `queued_offline`) closes the form without an abandon; a refused attempt keeps it open
     * so a later abandon still reports what was missing.
     */
    @Synchronized fun submit(form: String, result: String, missing: List<String> = emptyList()) {
        start(form)
        val f = open.getValue(form)
        val reported = resultFor(result)
        emit("form_submit", JSONObject().put("form", form).put("result", reported).put("missing_fields", JSONArray(missing))
            .put("duration_ms", clock() - f.startedAt), null)
        if (reported == FormResult.SUCCESS || reported == FormResult.QUEUED_OFFLINE) open.remove(form)
        changed()
    }

    /** The form went away: navigated off, back, or parked as a draft. No event when it is not open (it was submitted). */
    @Synchronized fun leave(form: String, reason: String, at: Long? = null) {
        shown -= form
        val f = open.remove(form) ?: return
        abandon(f, reason, at)
        changed()
    }

    @Synchronized fun abandonAll(reason: String, at: Long? = null) {
        if (open.isEmpty()) return
        val all = open.values.toList(); open.clear()
        all.forEach { abandon(it, reason, at) }
        changed()
    }

    private fun abandon(f: Open, reason: String, at: Long?) {
        val filled = f.filled
        val missing = required(f.form).filter { it !in filled }
        emit("form_abandon", JSONObject().put("form", f.form).put("filled_fields", JSONArray(filled.toList()))
            .put("missing_required", JSONArray(missing)).put("last_field", f.lastField ?: JSONObject.NULL)
            .put("duration_ms", (at ?: clock()) - f.startedAt).put("reason", reason), at)
    }

    /** For the next launch: forms that were open when the process died. */
    @Synchronized fun snapshot(): JSONArray = JSONArray().also { arr ->
        open.values.forEach { arr.put(JSONObject().put("form", it.form).put("started", it.startedAt)
            .put("filled", JSONArray(it.filled.toList())).put("last", it.lastField ?: JSONObject.NULL)) }
    }
}

/**
 * SP-0278: multi-step business processes (sale, return, load, close day...). A process that is `started` and never completed,
 * failed or abandoned is reported as `abandoned` when the session ends or the next launch finds it still open.
 */
class ProcessTracker(private val emit: (props: JSONObject, at: Long?) -> Unit, private val changed: () -> Unit) {
    private class Open(val process: String, var step: String, val ref: String?)
    private val open = LinkedHashMap<String, Open>()

    private fun key(process: String, ref: String?) = process + "|" + (ref ?: "")

    @Synchronized fun step(process: String, step: String, status: String, ref: String? = null, errorCode: String? = null) {
        val k = key(process, ref)
        when (status) {
            TelemetryIds.STARTED -> { val o = open[k]; if (o == null) open[k] = Open(process, step, ref) else o.step = step }
            else -> open.remove(k)
        }
        emit(props(process, step, status, ref, errorCode), null)
        changed()
    }

    @Synchronized fun isOpen(process: String, ref: String? = null) = key(process, ref) in open

    /** Every process still open is now abandoned, at the step it reached. */
    @Synchronized fun abandonOpen(at: Long? = null) {
        if (open.isEmpty()) return
        val all = open.values.toList(); open.clear()
        all.forEach { emit(props(it.process, it.step, TelemetryIds.ABANDONED, it.ref, null), at) }
        changed()
    }

    @Synchronized fun snapshot(): JSONArray = JSONArray().also { arr ->
        open.values.forEach { arr.put(JSONObject().put("process", it.process).put("step", it.step).put("ref", it.ref ?: JSONObject.NULL)) }
    }

    companion object {
        fun props(process: String, step: String, status: String, ref: String?, errorCode: String?): JSONObject =
            JSONObject().put("process", process).put("step", step).put("status", status).apply {
                if (ref != null) put("ref", ref)
                if (errorCode != null) put("error_code", errorCode)
            }
    }
}
