package com.sunpride.van.telemetry

import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.RandomAccessFile

/**
 * SP-0278: the on-disk telemetry queue. One JSON object per line, oldest first, bounded three ways:
 * at most [maxEvents] events, at most [maxBytes] bytes, and nothing older than [maxAgeMs]. When full the OLDEST events
 * go first, so a long offline stretch can never fill the phone. Every operation is thread-safe and never throws:
 * telemetry must not be able to break the app, so a failed write simply loses that event.
 */
class EventQueue(private val file: File, private val maxEvents: Int = MAX_EVENTS, private val maxBytes: Long = MAX_BYTES,
                 private val maxAgeMs: Long = MAX_AGE_MS, private val clock: () -> Long = System::currentTimeMillis) {
    private val lock = Any()
    private var lines: ArrayDeque<Line>? = null
    private var bytes = 0L

    /** [at] is the event time in epoch milliseconds, kept beside the text so ageing never re-parses JSON. */
    private class Line(val id: String, val at: Long, val text: String) { val size: Long = text.toByteArray().size + 1L }

    fun size(): Int = synchronized(lock) { loaded().size }
    fun bytes(): Long = synchronized(lock) { loaded(); bytes }

    /** Adds one event line (a JSON object with at least `id` and `t`). Returns false when it could not be kept. */
    fun append(event: JSONObject): Boolean = synchronized(lock) {
        try {
            val line = Line(event.getString("id"), event.getLong("t"), event.toString())
            if (line.size > maxBytes) return false
            val all = loaded()
            all.addLast(line); bytes += line.size
            val trimmed = trim(all)
            if (trimmed) rewrite(all) else appendToFile(line)
            true
        } catch (_: Exception) { false }
    }

    /** The oldest events, at most [limit] of them and at most [byteLimit] bytes of JSON text, without removing them. */
    fun peek(limit: Int, byteLimit: Long = Long.MAX_VALUE): List<JSONObject> = synchronized(lock) {
        try {
            val all = loaded()
            if (dropExpired(all)) rewrite(all)
            val out = ArrayList<JSONObject>()
            var total = 0L
            for (line in all) {
                if (out.size >= limit) break
                if (out.isNotEmpty() && total + line.size > byteLimit) break
                out += JSONObject(line.text); total += line.size
            }
            out
        } catch (_: Exception) { emptyList() }
    }

    /** Forgets the events with these ids (sent, or refused for good). */
    fun remove(ids: Set<String>) = synchronized(lock) {
        try {
            val all = loaded()
            val before = all.size
            all.removeAll { it.id in ids }
            if (all.size != before) { bytes = all.sumOf { it.size }; rewrite(all) }
        } catch (_: Exception) { }
    }

    fun clear() = synchronized(lock) { try { lines = ArrayDeque(); bytes = 0; file.delete(); Unit } catch (_: Exception) { } }

    private fun loaded(): ArrayDeque<Line> {
        lines?.let { return it }
        val all = ArrayDeque<Line>()
        var damaged = false
        try {
            if (file.exists()) {
                file.forEachLine { text ->
                    // A torn last line (the process died mid-write) or a corrupt line is skipped, never fatal.
                    try { val o = JSONObject(text); all.addLast(Line(o.getString("id"), o.getLong("t"), text)) } catch (_: Exception) { damaged = true }
                }
                // A file that does not end in a newline would glue the next event onto the torn one.
                if (file.length() > 0 && RandomAccessFile(file, "r").use { it.seek(it.length() - 1); it.read() } != NEWLINE) damaged = true
            }
        } catch (_: IOException) { }
        bytes = all.sumOf { it.size }
        val changed = dropExpired(all) or trim(all) or damaged
        lines = all
        if (changed) rewrite(all)
        return all
    }

    private fun dropExpired(all: ArrayDeque<Line>): Boolean {
        val oldest = clock() - maxAgeMs
        val before = all.size
        all.removeAll { it.at < oldest }
        if (all.size == before) return false
        bytes = all.sumOf { it.size }
        return true
    }

    /** Drops the oldest events until both bounds hold. True when anything was dropped. */
    private fun trim(all: ArrayDeque<Line>): Boolean {
        var dropped = false
        while (all.size > maxEvents || bytes > maxBytes) { bytes -= all.removeFirst().size; dropped = true }
        return dropped
    }

    private fun appendToFile(line: Line) {
        try {
            file.parentFile?.mkdirs()
            FileOutputStream(file, true).use { it.write((line.text + "\n").toByteArray()) }
        } catch (_: IOException) { }
    }

    private fun rewrite(all: ArrayDeque<Line>) {
        try {
            file.parentFile?.mkdirs()
            val staged = File(file.parentFile, file.name + ".new")
            FileOutputStream(staged).use { out -> all.forEach { out.write((it.text + "\n").toByteArray()) } }
            if (!staged.renameTo(file)) { file.writeBytes(staged.readBytes()); staged.delete() }
        } catch (_: IOException) { }
    }

    companion object {
        const val MAX_EVENTS = 2000
        private const val NEWLINE = 10
        const val MAX_BYTES = 2L * 1024 * 1024
        const val MAX_AGE_MS = 7L * 24 * 60 * 60 * 1000
    }
}
