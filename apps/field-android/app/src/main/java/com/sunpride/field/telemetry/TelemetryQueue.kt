package com.sunpride.field.telemetry

import java.io.File
import java.io.FileOutputStream

/**
 * SP-0277: the append-only, bounded event queue in the app's private no-backup folder. Appends never read the file;
 * when it grows past [maxEvents] or [maxBytes] it is rewritten keeping the newest events (oldest dropped first) down to
 * 90% of the bound, so a phone that stays offline for days keeps its latest picture and never fills its storage.
 * Events older than [maxAgeMs] are dropped when read. Corrupt lines (a write cut by a crash) are skipped.
 */
class TelemetryQueue(private val file: File, private val maxEvents: Int = MAX_EVENTS, private val maxBytes: Long = MAX_BYTES,
    private val maxAgeMs: Long = MAX_AGE_MS, private val clock: () -> Long = System::currentTimeMillis) {
    private val lock = Any()
    private var lines = -1

    /** [sync] forces the bytes to disk before returning (the crash handler: the process dies right after). */
    fun append(event: TelemetryEvent, sync: Boolean = false) = synchronized(lock) {
        val bytes = (event.line() + "\n").toByteArray(Charsets.UTF_8)
        if (bytes.size > MAX_EVENT_BYTES) return@synchronized
        file.parentFile?.mkdirs()
        FileOutputStream(file, true).use { out -> out.write(bytes); if (sync) out.fd.sync() }
        lines = if (lines < 0) countLines() else lines + 1
        if (lines > maxEvents || file.length() > maxBytes) compact()
    }

    fun size(): Int = synchronized(lock) {
        var count = 0
        scan { _, _ -> count++; true }
        count
    }

    /** Only decode the batch being sent, not the entire offline backlog on every upload. */
    fun peek(limit: Int, maxBatchBytes: Int = MAX_BATCH_BYTES): List<TelemetryEvent> = synchronized(lock) {
        require(limit >= 0 && maxBatchBytes > 0)
        val batch = mutableListOf<TelemetryEvent>()
        var bytes = 0
        if (limit > 0) scan { event, _ ->
            val size = event.wire().toString().toByteArray(Charsets.UTF_8).size + 1
            if (batch.isNotEmpty() && bytes + size > maxBatchBytes) false
            else {
                batch += event; bytes += size
                batch.size < limit
            }
        }
        batch
    }

    fun remove(ids: Set<String>) = synchronized(lock) {
        if (ids.isNotEmpty()) rewrite { event, _ -> event.id !in ids }
    }

    /** Keep only one parsed event at a time. A full queue used to become thousands of JSON object trees. */
    private fun scan(visit: (TelemetryEvent, String) -> Boolean) {
        if (!file.exists()) return
        val cutoff = clock() - maxAgeMs
        file.bufferedReader(Charsets.UTF_8).use { reader ->
            while (true) {
                val line = reader.readLine() ?: break
                if (line.isBlank()) continue
                val event = TelemetryEvent.parse(line) ?: continue
                if (event.ts >= cutoff && !visit(event, line)) break
            }
        }
    }

    private fun compact() {
        var count = 0
        var bytes = 0L
        scan { _, line -> count++; bytes += line.toByteArray(Charsets.UTF_8).size + 1; true }
        val keepCount = (maxEvents * 9 / 10).coerceAtLeast(1)
        val budget = maxBytes * 9 / 10
        // Two streaming passes preserve the same newest-event policy without retaining the backlog.
        rewrite { _, line ->
            if (count > keepCount || bytes > budget) {
                count--; bytes -= line.toByteArray(Charsets.UTF_8).size + 1
                false
            } else true
        }
    }

    private fun rewrite(keep: (TelemetryEvent, String) -> Boolean) {
        file.parentFile?.mkdirs()
        val staged = File(file.parentFile, file.name + ".new")
        var count = 0
        try {
            staged.bufferedWriter(Charsets.UTF_8).use { out ->
                scan { event, line ->
                    if (keep(event, line)) { out.write(line); out.newLine(); count++ }
                    true
                }
            }
            // Never truncate the original if replacement fails: these events have not been acknowledged.
            check(staged.renameTo(file)) { "Could not replace telemetry queue" }
            lines = count
        } finally { staged.delete() }
    }

    private fun countLines(): Int = if (file.exists()) file.useLines { seq -> seq.count { it.isNotBlank() } } else 0

    companion object {
        const val MAX_EVENTS = 2000
        const val MAX_BYTES = 2L * 1024 * 1024
        const val MAX_AGE_MS = 7L * 24 * 60 * 60 * 1000
        /** One event never takes more than this on disk (props are small by construction; this is a backstop). */
        const val MAX_EVENT_BYTES = 16 * 1024
        /** Well under the server's 256 KB body limit, leaving room for the batch header. */
        const val MAX_BATCH_BYTES = 200 * 1024
    }
}
