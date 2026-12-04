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

    fun size(): Int = synchronized(lock) { valid().size }

    /** The oldest events still worth sending: at most [limit] events and [maxBatchBytes] of wire JSON. */
    fun peek(limit: Int, maxBatchBytes: Int = MAX_BATCH_BYTES): List<TelemetryEvent> = synchronized(lock) {
        val all = valid()
        val batch = mutableListOf<TelemetryEvent>()
        var bytes = 0
        for (event in all) {
            val size = event.wire().toString().length + 1
            if (batch.size >= limit || (batch.isNotEmpty() && bytes + size > maxBatchBytes)) break
            batch += event; bytes += size
        }
        batch
    }

    fun remove(ids: Set<String>) = synchronized(lock) {
        if (ids.isEmpty()) return@synchronized
        rewrite(valid().filter { it.id !in ids })
    }

    /** Every readable, unexpired event, oldest first; rewrites the file when it held expired or corrupt lines. */
    private fun valid(): List<TelemetryEvent> {
        if (!file.exists()) return emptyList()
        val raw = file.readLines(Charsets.UTF_8).filter { it.isNotBlank() }
        val cutoff = clock() - maxAgeMs
        val events = raw.mapNotNull { TelemetryEvent.parse(it) }.filter { it.ts >= cutoff }
        if (events.size != raw.size) rewrite(events) else lines = raw.size
        return events
    }

    private fun compact() {
        val events = valid()
        val keepCount = (maxEvents * 9 / 10).coerceAtLeast(1)
        val budget = maxBytes * 9 / 10
        val kept = ArrayDeque<TelemetryEvent>()
        var bytes = 0L
        for (event in events.asReversed()) {
            val size = event.line().toByteArray(Charsets.UTF_8).size + 1L
            if (kept.size >= keepCount || bytes + size > budget) break
            kept.addFirst(event); bytes += size
        }
        rewrite(kept.toList())
    }

    private fun rewrite(events: List<TelemetryEvent>) {
        file.parentFile?.mkdirs()
        val staged = File(file.parentFile, file.name + ".new")
        staged.writeText(events.joinToString("") { it.line() + "\n" }, Charsets.UTF_8)
        if (!staged.renameTo(file)) { file.writeText(staged.readText(Charsets.UTF_8), Charsets.UTF_8); staged.delete() }
        lines = events.size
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
