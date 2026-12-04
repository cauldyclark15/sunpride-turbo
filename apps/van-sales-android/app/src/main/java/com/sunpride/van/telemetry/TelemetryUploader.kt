package com.sunpride.van.telemetry

import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.time.Instant

/**
 * SP-0278: sends the queue to `POST /api/v1/telemetry/batch`. Events leave in batches of one session and one build (the
 * request carries a single `session_id`), at most 200 events and about 200 KB each. The signed-in bearer is attached when there
 * is one; signed out, the batch goes anonymously with only the install id.
 *
 * What happens to a batch: 200 = removed. 400 (or any other refusal that will never change) = dropped, not retried.
 * 429, 404, 5xx, no network = kept, try again later with backoff.
 */
class TelemetryUploader(
    private val queue: EventQueue,
    private val http: OkHttpClient,
    /** Full URL of the batch endpoint, or null when this build has no server configured. */
    private val url: () -> String?,
    private val bearer: () -> String?,
    private val platform: () -> JSONObject,
    private val installId: String,
    private val app: String = ErrorInfo.APP,
) {
    enum class Outcome { DONE, RETRY }

    fun flush(): Outcome {
        val target = url() ?: return Outcome.DONE
        repeat(MAX_BATCHES_PER_RUN) {
            val events = queue.peek(MAX_EVENTS_PER_BATCH * 2, MAX_BATCH_BYTES)
            if (events.isEmpty()) return Outcome.DONE
            for (group in group(events)) when (send(target, group)) {
                Sent.OK, Sent.DROP -> queue.remove(group.ids())
                Sent.KEEP -> return Outcome.RETRY
            }
        }
        return if (queue.size() == 0) Outcome.DONE else Outcome.RETRY
    }

    private enum class Sent { OK, DROP, KEEP }

    /** The events of one session and build, in order. */
    class Group(val sessionId: String, val version: String, val build: String, val events: List<JSONObject>) {
        fun ids(): Set<String> = events.map { it.getString("id") }.toSet()
    }

    private fun send(target: String, group: Group): Sent {
        var token = bearer()
        for (attempt in 0..1) {
            val body = body(group).toString().toRequestBody(JSON)
            val request = Request.Builder().url(target).post(body).apply { if (token != null) header("Authorization", "Bearer $token") }.build()
            try {
                http.newCall(request).execute().use { response ->
                    val code = response.code
                    when {
                        code in 200..299 -> return Sent.OK
                        // A token the server no longer accepts: the same batch goes once more, anonymously.
                        (code == 401 || code == 403) && token != null && attempt == 0 -> token = null
                        code == 429 || code == 404 || code == 408 || code >= 500 || code == 401 || code == 403 -> return Sent.KEEP
                        else -> return Sent.DROP // 400 and the other refusals that retrying cannot fix
                    }
                }
            } catch (_: IOException) { return Sent.KEEP }
            catch (_: RuntimeException) { return Sent.KEEP }
        }
        return Sent.KEEP
    }

    fun body(group: Group): JSONObject = JSONObject().put("app", app).put("app_version", group.version).put("build", group.build)
        .put("install_id", installId).put("session_id", group.sessionId).put("platform", platform())
        .put("events", JSONArray().also { arr -> group.events.forEach { arr.put(wire(it)) } })

    companion object {
        const val MAX_EVENTS_PER_BATCH = 200
        const val MAX_BATCH_BYTES = 200L * 1024
        private const val MAX_BATCHES_PER_RUN = 25
        private val JSON = "application/json; charset=utf-8".toMediaType()

        /** One queue line as the contract's event object. */
        fun wire(line: JSONObject): JSONObject = JSONObject().put("id", line.getString("id"))
            .put("ts", Instant.ofEpochMilli(line.getLong("t")).toString()).put("type", line.getString("type"))
            .apply { if (!line.isNull("screen")) put("screen", line.getString("screen")) }.put("props", line.getJSONObject("props"))

        /** Splits queue lines by session and build, keeping order, at most 200 events per group. */
        fun group(events: List<JSONObject>): List<Group> {
            val out = ArrayList<Group>()
            var key: Triple<String, String, String>? = null
            var current = ArrayList<JSONObject>()
            fun close() { key?.let { out += Group(it.first, it.second, it.third, current) }; current = ArrayList() }
            for (e in events) {
                val k = Triple(e.getString("sid"), e.getString("ver"), e.getString("build"))
                if (k != key || current.size >= MAX_EVENTS_PER_BATCH) { close(); key = k }
                current += e
            }
            close()
            return out
        }
    }
}
