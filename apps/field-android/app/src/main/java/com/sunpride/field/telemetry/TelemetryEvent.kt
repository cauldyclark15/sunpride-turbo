package com.sunpride.field.telemetry

import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant

/**
 * SP-0277: one telemetry event as the shared contract defines it (`id`, `ts`, `type`, `screen`, `props`). The session,
 * version and build it was recorded under travel with it on disk, because a batch carries them once at the top and an
 * event recorded before an update or in an earlier session is sent later.
 */
data class TelemetryEvent(val id: String, val ts: Long, val type: String, val screen: String?, val props: JSONObject,
    val sessionId: String, val appVersion: String, val build: String) {

    /** One line of the on-disk queue. */
    fun line(): String = JSONObject().put("id", id).put("ts", ts).put("type", type).put("screen", screen ?: JSONObject.NULL)
        .put("props", props).put("session_id", sessionId).put("app_version", appVersion).put("build", build).toString()

    /** The event as the batch endpoint takes it. */
    fun wire(): JSONObject = JSONObject().put("id", id).put("ts", iso(ts)).put("type", type)
        .apply { if (screen != null) put("screen", screen) }.put("props", props)

    companion object {
        fun iso(ms: Long): String = Instant.ofEpochMilli(ms).toString()
        fun parse(line: String): TelemetryEvent? = try {
            val o = JSONObject(line)
            TelemetryEvent(o.getString("id"), o.getLong("ts"), o.getString("type"), o.optString("screen").takeIf { !o.isNull("screen") && it.isNotEmpty() },
                o.optJSONObject("props") ?: JSONObject(), o.getString("session_id"), o.getString("app_version"), o.getString("build"))
        } catch (_: Exception) { null }
    }
}

/** Small helpers so call sites build `props` in one expression. */
internal fun props(vararg pairs: Pair<String, Any?>): JSONObject = JSONObject().apply {
    pairs.forEach { (key, value) ->
        when (value) {
            null -> Unit
            is Collection<*> -> put(key, JSONArray(value.map { it.toString() }))
            else -> put(key, value)
        }
    }
}
