package com.sunpride.field.telemetry

import org.json.JSONArray
import org.json.JSONObject

/**
 * SP-0277: what to do after a batch POST. 2xx sends; 400 (and the other "this batch can never be accepted" answers)
 * drops the batch; 401/403 resends once without the bearer (the endpoint takes anonymous events); 404, 429, 5xx and no
 * connection keep the events and wait, doubling from 30 seconds up to 6 hours.
 */
object UploadPolicy {
    enum class Decision { SENT, DROP, ANONYMOUS, RETRY }
    const val OFFLINE = -1
    private const val FIRST_WAIT_MS = 30_000L
    private const val MAX_WAIT_MS = 6 * 60 * 60_000L

    fun decide(status: Int): Decision = when (status) {
        in 200..299 -> Decision.SENT
        400, 413, 422 -> Decision.DROP
        401, 403 -> Decision.ANONYMOUS
        else -> Decision.RETRY
    }

    /** The wait before the next try after [failures] failed tries in a row (1 = the first failure). */
    fun backoffMs(failures: Int): Long {
        if (failures <= 0) return 0
        val shift = (failures - 1).coerceAtMost(20)
        return (FIRST_WAIT_MS shl shift).coerceAtMost(MAX_WAIT_MS)
    }
}

/**
 * SP-0277: sends the queue in batches of at most 200 events. A batch holds events of one session and one app version
 * (the contract carries them once per batch). [send] does the HTTP POST and returns the status ([UploadPolicy.OFFLINE]
 * when there was no answer); [backoff] is read and written through the persisted telemetry state.
 */
class TelemetryUploader(private val queue: TelemetryQueue, private val header: (TelemetryEvent) -> JSONObject,
    private val send: (body: String, withAuth: Boolean) -> Int, private val clock: () -> Long,
    private val readBackoff: () -> Pair<Long, Int>, private val writeBackoff: (nextAt: Long, failures: Int) -> Unit) {
    enum class Result { DONE, RETRY, WAIT }

    fun run(maxBatches: Int = 10): Result {
        val (nextAt, failures) = readBackoff()
        if (clock() < nextAt) return Result.WAIT
        repeat(maxBatches) {
            val peeked = queue.peek(BATCH_SIZE)
            if (peeked.isEmpty()) return Result.DONE
            val first = peeked.first()
            val batch = peeked.takeWhile { it.sessionId == first.sessionId && it.appVersion == first.appVersion && it.build == first.build }
            val body = body(header(first), batch)
            var decision = UploadPolicy.decide(send(body, true))
            if (decision == UploadPolicy.Decision.ANONYMOUS) decision = UploadPolicy.decide(send(body, false))
            when (decision) {
                UploadPolicy.Decision.SENT, UploadPolicy.Decision.DROP -> {
                    queue.remove(batch.map { it.id }.toSet())
                    writeBackoff(0, 0)
                }
                else -> {
                    val failed = failures + 1
                    writeBackoff(clock() + UploadPolicy.backoffMs(failed), failed)
                    return Result.RETRY
                }
            }
        }
        return Result.DONE
    }

    companion object {
        const val BATCH_SIZE = 200
        fun body(header: JSONObject, events: List<TelemetryEvent>): String =
            JSONObject(header.toString()).put("events", JSONArray().apply { events.forEach { put(it.wire()) } }).toString()
    }
}
