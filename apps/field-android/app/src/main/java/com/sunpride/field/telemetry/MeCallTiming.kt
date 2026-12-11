package com.sunpride.field.telemetry

import okhttp3.Response
import org.json.JSONObject

/** Application time from the SAME response as a slow account or personal customer check.
 * Never retain arbitrary headers, descriptions, identity, credentials or content.
 * Missing/old/malformed diagnostics leave the original slow-call event unchanged.
 */
class MeCallTiming private constructor(private val endpoint: String, private val traceId: String?, private val phases: Map<String, Double>) {
    fun toProps(status: Int, durationMs: Long): JSONObject = props(
        "endpoint" to endpoint, "method" to "GET", "status" to status,
        "duration_ms" to durationMs, "offline" to false
    ).apply {
        traceId?.let { put("request_id", it) }
        phases.forEach { (phase, ms) -> put("${phase}_ms", ms) }
    }

    companion object {
        private val uuid = Regex("^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")
        private val metric = Regex("^(app|auth|access|profile|edits|states|customers);dur=([0-9]+(?:\\.[0-9]+)?)$")
        fun read(response: Response): MeCallTiming? {
            if (response.request.method != "GET") return null
            val path = response.request.url.encodedPath
            val allowed = when (path) {
                "/api/me" -> setOf("app", "auth", "access", "profile")
                "/api/v1/masters/census/my-changes" -> setOf("app", "auth", "access", "edits", "states", "customers")
                else -> return null
            }
            val header = response.headers.values("server-timing").joinToString(",")
            if (header.length > 4096) return null
            val matches = header.split(',').mapNotNull { metric.matchEntire(it.trim()) }
            val phases = matches.groupBy { it.groupValues[1] }.mapNotNull { (phase, values) ->
                if (phase !in allowed || values.size != 1) return@mapNotNull null
                val ms = values.single().groupValues[2].toDoubleOrNull()
                    ?.takeIf { it.isFinite() && it in 0.0..300_000.0 } ?: return@mapNotNull null
                phase to ms
            }.toMap()
            if (!phases.containsKey("app")) return null
            val trace = response.header(if (path == "/api/me") "x-me-trace-id" else "x-census-trace-id")?.takeIf { uuid.matches(it) }
            return MeCallTiming("GET $path", trace, phases)
        }
    }
}
