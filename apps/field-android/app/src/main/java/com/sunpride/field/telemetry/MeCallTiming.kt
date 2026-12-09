package com.sunpride.field.telemetry

import okhttp3.Response
import org.json.JSONObject

/** SP-0325: application time from the SAME response as a slow account check.
 * Never retain arbitrary headers, descriptions, identity, credentials or content.
 * Missing/old/malformed diagnostics leave the original slow-call event unchanged.
 */
class MeCallTiming private constructor(private val traceId: String?, private val phases: Map<String, Double>) {
    fun toProps(status: Int, durationMs: Long): JSONObject = props(
        "endpoint" to "GET /api/me", "method" to "GET", "status" to status,
        "duration_ms" to durationMs, "offline" to false
    ).apply {
        traceId?.let { put("request_id", it) }
        phases.forEach { (phase, ms) -> put("${phase}_ms", ms) }
    }

    companion object {
        private val uuid = Regex("^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")
        private val metric = Regex("^(app|auth|access|profile);dur=([0-9]+(?:\\.[0-9]+)?)$")
        fun read(response: Response): MeCallTiming? {
            val header = response.headers.values("server-timing").joinToString(",")
            if (header.length > 4096) return null
            val matches = header.split(',').mapNotNull { metric.matchEntire(it.trim()) }
            val phases = matches.groupBy { it.groupValues[1] }.mapNotNull { (phase, values) ->
                if (values.size != 1) return@mapNotNull null
                val ms = values.single().groupValues[2].toDoubleOrNull()
                    ?.takeIf { it.isFinite() && it in 0.0..300_000.0 } ?: return@mapNotNull null
                phase to ms
            }.toMap()
            if (!phases.containsKey("app")) return null
            val trace = response.header("x-me-trace-id")?.takeIf { uuid.matches(it) }
            return MeCallTiming(trace, phases)
        }
    }
}
