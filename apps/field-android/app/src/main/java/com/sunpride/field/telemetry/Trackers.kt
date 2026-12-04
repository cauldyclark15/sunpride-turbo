package com.sunpride.field.telemetry

import org.json.JSONArray
import org.json.JSONObject

/**
 * SP-0277: unfinished forms. A form starts at the first field touched; only field NAMES are kept (never what was typed).
 * It ends with a successful (or queued-offline) submit, or is abandoned: Back, navigating away, the app in the
 * background for more than 10 minutes, the session ending, Save as draft, or the process dying while it was open
 * (found at the next launch from the persisted [snapshot]).
 */
class FormTracker(private val clock: () -> Long, private val emit: (type: String, props: JSONObject) -> Unit,
    private val persist: (JSONObject) -> Unit = {}) {
    class Open(val form: String, val mode: String, val startedAt: Long, val filled: LinkedHashSet<String> = LinkedHashSet(),
        var lastField: String? = null, var missing: List<String>? = null)

    private val open = LinkedHashMap<String, Open>()

    @Synchronized fun isOpen(form: String) = form in open

    /** A field was changed (or a picker opened). Starts the form on the first touch. */
    @Synchronized fun touch(form: String, mode: String, field: String?) {
        var changed = false
        val o = open[form] ?: Open(form, mode, clock()).also {
            open[form] = it; changed = true
            emit("form_start", props("form" to form, "mode" to mode))
        }
        val name = field?.let { FormFields.key(it) }?.takeIf { it.isNotEmpty() }
        if (name != null) {
            changed = o.filled.add(name) || o.lastField != name || changed
            o.lastField = name
        }
        // Only a new form or a new last field reaches the disk, never each keystroke.
        if (changed) persist(snapshot())
    }

    /** The required fields still empty right now (the screen knows its own rules); used by abandon. */
    @Synchronized fun missing(form: String, fields: List<String>) {
        val o = open[form] ?: return
        val next = fields.map { FormFields.key(it) }
        if (o.missing != next) { o.missing = next; persist(snapshot()) }
    }

    @Synchronized fun fieldError(form: String, field: String, code: String) =
        emit("form_field_error", props("form" to form, "field" to FormFields.key(field), "code" to code))

    /** A submit attempt. success and queued_offline finish the form; any other result leaves it open. */
    @Synchronized fun submit(form: String, result: String, missing: List<String> = emptyList()) {
        val o = open[form]
        emit("form_submit", props("form" to form, "result" to result, "missing_fields" to missing.map { FormFields.key(it) },
            "duration_ms" to (o?.let { clock() - it.startedAt } ?: 0L)))
        if (result == "success" || result == "queued_offline") { open.remove(form); persist(snapshot()) }
    }

    @Synchronized fun abandon(form: String, reason: String) {
        val o = open.remove(form) ?: return
        emit("form_abandon", abandonProps(o, reason, clock()))
        persist(snapshot())
    }

    @Synchronized fun abandonAll(reason: String) {
        if (open.isEmpty()) return
        val now = clock()
        open.values.toList().forEach { emit("form_abandon", abandonProps(it, reason, now)) }
        open.clear()
        persist(snapshot())
    }

    @Synchronized fun snapshot(): JSONObject = JSONObject().put("forms", JSONArray().apply {
        open.values.forEach { o -> put(JSONObject().put("form", o.form).put("mode", o.mode).put("startedAt", o.startedAt)
            .put("filled", JSONArray(o.filled.toList())).put("lastField", o.lastField ?: JSONObject.NULL)
            .put("missing", o.missing?.let { JSONArray(it) } ?: JSONObject.NULL)) }
    })

    companion object {
        /** Abandon a form an earlier process left open (it died with the form on screen). */
        fun restore(snapshot: JSONObject?): List<Open> {
            val forms = snapshot?.optJSONArray("forms") ?: return emptyList()
            return (0 until forms.length()).mapNotNull { i -> runCatching {
                val o = forms.getJSONObject(i)
                val filled = o.getJSONArray("filled").let { a -> LinkedHashSet((0 until a.length()).map { a.getString(it) }) }
                val missing = o.optJSONArray("missing")?.let { a -> (0 until a.length()).map { a.getString(it) } }
                Open(o.getString("form"), o.getString("mode"), o.getLong("startedAt"), filled,
                    o.optString("lastField").takeIf { !o.isNull("lastField") }, missing)
            }.getOrNull() }
        }

        fun abandonProps(o: Open, reason: String, now: Long): JSONObject = props("form" to o.form, "mode" to o.mode,
            "filled_fields" to o.filled.toList(), "missing_required" to (o.missing ?: emptyList()), "last_field" to o.lastField,
            "duration_ms" to (now - o.startedAt).coerceAtLeast(0), "reason" to reason)
    }
}

/** Field names, never values: a label or key reduced to a stable snake_case name. */
object FormFields {
    fun key(label: String): String = label.replace(Regex("([a-z0-9])([A-Z])"), "$1_$2").lowercase()
        .replace(Regex("\\(optional\\)|\\*"), "").replace(Regex("[^a-z0-9]+"), "_").trim('_').take(48)
}

/**
 * SP-0277: screens and stopping points. Each change of screen leaves the previous one (with how long it was shown) and
 * views the new one. Screens are route templates, never ids (`customers/[id]`).
 */
class ScreenTracker(private val clock: () -> Long, private val emit: (type: String, screen: String, props: JSONObject) -> Unit) {
    @Volatile var current: String? = null; private set
    private var since = 0L
    /** The app is in the background: the screen was left (its dwell stops) but stays the stopping point. */
    private var paused = false

    @Synchronized fun show(screen: String) {
        if (screen == current && !paused) return
        val now = clock()
        if (!paused) current?.let { emit("screen_leave", it, props("screen" to it, "dwell_ms" to (now - since).coerceAtLeast(0))) }
        emit("screen_view", screen, props("screen" to screen, "from_screen" to current))
        current = screen; since = now; paused = false
    }

    /** The app went to the background. */
    @Synchronized fun pause() {
        val screen = current ?: return
        if (paused) return
        emit("screen_leave", screen, props("screen" to screen, "dwell_ms" to (clock() - since).coerceAtLeast(0)))
        paused = true
    }

    /** The app came back (or a new session began) on the same screen: it is viewed again. */
    @Synchronized fun restart() {
        val screen = current ?: return
        since = clock(); paused = false
        emit("screen_view", screen, props("screen" to screen))
    }
}
