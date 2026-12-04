package com.sunpride.field.telemetry

import org.json.JSONObject

/** SP-0277: the little that must survive the process (no-backup file): the session and what the next launch reports. */
data class TelemetryState(
    val sessionId: String? = null,
    val sessionStartedAt: Long = 0,
    val lastSeenAt: Long = 0,
    /** When the app last went to the background; null while it is in front. */
    val backgroundAt: Long? = null,
    val lastScreen: String? = null,
    val sessionEnded: Boolean = true,
    val versionCode: Int = -1,
    /** The newest ApplicationExitInfo timestamp already reported. */
    val exitsReadAt: Long = 0,
    /** The crash handler wrote a crash in this session; the next launch starts "after_crash". */
    val crashRecorded: Boolean = false,
    /** Forms open right now (FormTracker.snapshot), for process-death abandons. */
    val forms: JSONObject? = null,
    val syncHealthAt: Long = 0,
    val nextUploadAt: Long = 0,
    val uploadFailures: Int = 0,
) {
    fun json(): JSONObject = JSONObject().put("sessionId", sessionId ?: JSONObject.NULL).put("sessionStartedAt", sessionStartedAt)
        .put("lastSeenAt", lastSeenAt).put("backgroundAt", backgroundAt ?: JSONObject.NULL).put("lastScreen", lastScreen ?: JSONObject.NULL)
        .put("sessionEnded", sessionEnded).put("versionCode", versionCode).put("exitsReadAt", exitsReadAt)
        .put("crashRecorded", crashRecorded).put("forms", forms ?: JSONObject.NULL).put("syncHealthAt", syncHealthAt)
        .put("nextUploadAt", nextUploadAt).put("uploadFailures", uploadFailures)

    companion object {
        fun parse(text: String?): TelemetryState = try {
            val o = JSONObject(text ?: "")
            fun str(k: String) = o.optString(k).takeIf { !o.isNull(k) && it.isNotEmpty() }
            TelemetryState(str("sessionId"), o.optLong("sessionStartedAt"), o.optLong("lastSeenAt"),
                if (o.isNull("backgroundAt") || !o.has("backgroundAt")) null else o.getLong("backgroundAt"), str("lastScreen"),
                o.optBoolean("sessionEnded", true), o.optInt("versionCode", -1), o.optLong("exitsReadAt"),
                o.optBoolean("crashRecorded"), o.optJSONObject("forms"), o.optLong("syncHealthAt"), o.optLong("nextUploadAt"),
                o.optInt("uploadFailures"))
        } catch (_: Exception) { TelemetryState() }
    }
}

/**
 * SP-0277 session rules. A session starts at a cold start, or when the app returns after more than 30 minutes in the
 * background (the old one ends at the moment it went to the background). A session the process never closed (crash,
 * kill, swipe away) is ended at the next launch from what was last seen, with its last screen as the stopping point.
 */
class SessionRules(private val newId: () -> String) {
    data class Emit(val type: String, val props: JSONObject, val sessionId: String, val ts: Long, val screen: String? = null)
    data class Step(val state: TelemetryState, val emits: List<Emit>)

    fun coldStart(s: TelemetryState, now: Long, versionCode: Int, exits: List<ExitReasons.Exit>, coldStartMs: Long?): Step {
        val emits = mutableListOf<Emit>()
        val id = newId()
        val previous = s.sessionId
        exits.forEach { emits += Emit("app_exit", ExitReasons.props(it), previous ?: id, it.timestamp) }
        val previousOpen = previous != null && !s.sessionEnded
        if (previous != null && previousOpen) {
            val seen = maxOf(s.lastSeenAt, s.sessionStartedAt)
            FormTracker.restore(s.forms).forEach {
                emits += Emit("form_abandon", FormTracker.abandonProps(it, "process_death", seen), previous, seen, s.lastScreen)
            }
            emits += end(previous, s, seen)
        }
        val versionChanged = s.versionCode != -1 && s.versionCode != versionCode
        val reason = ExitReasons.sessionReason(versionChanged, s.crashRecorded, exits.lastOrNull()?.let { ExitReasons.name(it.reason) }, previousOpen)
        emits += Emit("session_start", props("reason" to reason, "cold_start_ms" to coldStartMs), id, now)
        if (versionChanged) emits += Emit("process", props("process" to "app_update", "step" to "installed", "status" to "completed"), id, now)
        return Step(s.copy(sessionId = id, sessionStartedAt = now, lastSeenAt = now, backgroundAt = null, lastScreen = null,
            sessionEnded = false, versionCode = versionCode, exitsReadAt = maxOf(s.exitsReadAt, exits.maxOfOrNull { it.timestamp } ?: 0),
            crashRecorded = false, forms = null), emits)
    }

    /** The app came back to the front. More than [IDLE_MS] away ends the old session and starts a new one. */
    fun foreground(s: TelemetryState, now: Long): Step {
        val wentAway = s.backgroundAt ?: return Step(s.copy(lastSeenAt = now), emptyList())
        val away = now - wentAway
        val current = s.sessionId
        if (current == null || away <= IDLE_MS) return Step(s.copy(backgroundAt = null, lastSeenAt = now), emptyList())
        val id = newId()
        val emits = listOf(end(current, s, wentAway), Emit("session_start", props("reason" to "resume"), id, now))
        return Step(s.copy(sessionId = id, sessionStartedAt = now, lastSeenAt = now, backgroundAt = null, sessionEnded = false), emits)
    }

    fun background(s: TelemetryState, now: Long, screen: String?): TelemetryState =
        s.copy(backgroundAt = now, lastSeenAt = now, lastScreen = screen ?: s.lastScreen)

    private fun end(id: String, s: TelemetryState, at: Long) = Emit("session_end",
        props("duration_ms" to (at - s.sessionStartedAt).coerceAtLeast(0), "last_screen" to s.lastScreen), id, at, s.lastScreen)

    companion object {
        const val IDLE_MS = 30 * 60_000L
        /** A form left open in the background longer than this is abandoned (reason background). */
        const val FORM_IDLE_MS = 10 * 60_000L
    }
}
