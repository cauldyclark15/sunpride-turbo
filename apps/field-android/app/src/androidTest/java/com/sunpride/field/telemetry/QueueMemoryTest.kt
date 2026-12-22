package com.sunpride.field.telemetry

import android.os.Debug
import android.os.SystemClock
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.File

/** SP-0405: real ART allocation measurements with made-up telemetry, not a production kill-rate claim. */
class QueueMemoryTest {
    @Test fun fullOfflineQueueOnlyAllocatesTheBatchBeingSent() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val file = File.createTempFile("sp405-memory-", ".jsonl", context.cacheDir)
        val now = System.currentTimeMillis()
        val queue = TelemetryQueue(file, clock = { now })
        try {
            repeat(1900) { i -> queue.append(TelemetryEvent("sample-$i", now, "error", "sample-screen",
                JSONObject().put("message", "sample ".repeat(85)).put("frames", JSONArray(List(4) { "com.sunpride.sample.Frame.method(Sample:1)" })),
                "sample-session", "sample-build", "0")) }
            assertEquals(1900, queue.size())
            val bytes = file.length()
            // Same previous production algorithm, kept only as a measurement control.
            fun before(): List<TelemetryEvent> {
                val raw = file.readLines(Charsets.UTF_8).filter { it.isNotBlank() }
                val all = raw.mapNotNull { TelemetryEvent.parse(it) }.filter { it.ts >= now - TelemetryQueue.MAX_AGE_MS }
                val batch = mutableListOf<TelemetryEvent>()
                var count = 0
                for (event in all) {
                    val size = event.wire().toString().length + 1
                    if (batch.size >= 200 || (batch.isNotEmpty() && count + size > TelemetryQueue.MAX_BATCH_BYTES)) break
                    batch += event; count += size
                }
                return batch
            }
            fun measure(read: () -> List<TelemetryEvent>): JSONObject {
                val allocated = Debug.getRuntimeStat("art.gc.bytes-allocated").toLong()
                val start = SystemClock.elapsedRealtimeNanos()
                val batch = read()
                val elapsed = SystemClock.elapsedRealtimeNanos() - start
                val used = Debug.getRuntimeStat("art.gc.bytes-allocated").toLong() - allocated
                assertEquals((0 until 200).map { "sample-$it" }, batch.map { it.id })
                return JSONObject().put("allocatedBytes", used).put("elapsedNs", elapsed).put("events", batch.size)
            }
            before(); queue.peek(200) // Warm both code paths before comparing them.
            val old = JSONArray(); val current = JSONArray()
            repeat(3) { old.put(measure(::before)); current.put(measure { queue.peek(200) }) }
            val result = JSONObject().put("sampleOnly", true).put("device", android.os.Build.MODEL)
                .put("queueBytes", bytes).put("queueEvents", queue.size()).put("before", old).put("after", current)
            val out = File(context.getExternalFilesDir(null), "sp405-memory.json")
            out.writeText(result.toString(2))
            val beforeMin = (0 until old.length()).minOf { old.getJSONObject(it).getLong("allocatedBytes") }
            val afterMin = (0 until current.length()).minOf { current.getJSONObject(it).getLong("allocatedBytes") }
            assertTrue("Allocation comparison: $result", afterMin * 3 < beforeMin)
            queue.remove((0 until 200).map { "sample-$it" }.toSet())
            val reopened = TelemetryQueue(file, clock = { now })
            assertEquals(1700, reopened.size())
            assertEquals("sample-200", reopened.peek(1).single().id)
        } finally { file.delete() }
    }
}
