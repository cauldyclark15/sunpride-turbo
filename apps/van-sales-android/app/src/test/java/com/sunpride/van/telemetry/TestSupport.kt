package com.sunpride.van.telemetry

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.nio.file.Files

/** Test doubles for the telemetry core: a map for state, a clock that only moves when told, ids that count up. */
class MemoryState : TelemetryState {
    val map = HashMap<String, String>()
    override fun get(key: String) = map[key]
    override fun put(key: String, value: String) { map[key] = value }
    override fun putNow(key: String, value: String) { map[key] = value }
}

class TestClock(var now: Long = 1_800_000_000_000L) : () -> Long {
    override fun invoke() = now
    fun advance(ms: Long) { now += ms }
}

class Rig(val dir: File = Files.createTempDirectory("telemetry-test").toFile(), val state: MemoryState = MemoryState(),
          val clock: TestClock = TestClock(), versionCode: Int = 90, appVersion: String = "1.0.0-beta.90") {
    private var counter = 0
    val queue = EventQueue(File(dir, "queue.jsonl"), clock = clock)
    val core = TelemetryCore(queue, state, appVersion, versionCode, clock, { "id-${++counter}-${Integer.toHexString(System.identityHashCode(this))}" })
    /** Every queued event, oldest first. */
    fun events(): List<JSONObject> = queue.peek(10_000)
    fun types() = events().map { it.getString("type") }
    fun of(type: String) = events().filter { it.getString("type") == type }
    fun props(type: String) = of(type).map { it.getJSONObject("props") }
    fun cleanup() { dir.deleteRecursively() }
}

fun JSONArray.strings(): List<String> = (0 until length()).map { getString(it) }
