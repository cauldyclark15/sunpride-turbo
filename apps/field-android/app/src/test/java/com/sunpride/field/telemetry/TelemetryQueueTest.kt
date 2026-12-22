package com.sunpride.field.telemetry

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** SP-0277: the on-disk queue stays bounded and drops the oldest, the expired and the unreadable. */
class TelemetryQueueTest {
    @get:Rule val folder = TemporaryFolder()
    private var now = 1_000_000_000_000L
    private fun event(i: Int, ts: Long = now, session: String = "s1", props: JSONObject = JSONObject()) =
        TelemetryEvent("id-$i", ts, "screen_view", "home", props, session, "1.0.0-beta.1", "1")

    @Test fun keepsTheNewestEventsWhenTheCountBoundIsPassed() {
        val queue = TelemetryQueue(folder.newFile("q"), maxEvents = 10, clock = { now })
        (1..25).forEach { queue.append(event(it)) }
        val left = queue.peek(100).map { it.id }
        assertTrue("never more than the bound: ${left.size}", left.size <= 10)
        assertEquals("id-25", left.last())
        assertTrue("oldest dropped first", "id-1" !in left && "id-15" !in left)
    }

    @Test fun keepsTheFileUnderTheByteBound() {
        val file = folder.newFile("q")
        val queue = TelemetryQueue(file, maxBytes = 4_000, clock = { now })
        val big = JSONObject().put("pad", "x".repeat(300))
        (1..60).forEach { queue.append(event(it, props = big)) }
        assertTrue("file ${file.length()} bytes", file.length() <= 4_000)
        assertEquals("id-60", queue.peek(100).last().id)
    }

    @Test fun dropsEventsOlderThanSevenDays() {
        val queue = TelemetryQueue(folder.newFile("q"), clock = { now })
        queue.append(event(1, ts = now - TelemetryQueue.MAX_AGE_MS - 1))
        queue.append(event(2, ts = now - TelemetryQueue.MAX_AGE_MS + 60_000))
        assertEquals(listOf("id-2"), queue.peek(10).map { it.id })
        assertEquals(1, queue.size())
    }

    @Test fun skipsALineCutByACrashAndKeepsTheRest() {
        val file = folder.newFile("q")
        val queue = TelemetryQueue(file, clock = { now })
        queue.append(event(1))
        file.appendText("{\"id\":\"half")
        file.appendText("\n")
        queue.append(event(2))
        assertEquals(listOf("id-1", "id-2"), queue.peek(10).map { it.id })
    }

    @Test fun peekIsBoundedByCountAndBytesAndRemoveDeletesOnlyThoseIds() {
        val queue = TelemetryQueue(folder.newFile("q"), clock = { now })
        (1..5).forEach { queue.append(event(it)) }
        assertEquals(listOf("id-1", "id-2"), queue.peek(2).map { it.id })
        assertEquals(1, queue.peek(5, maxBatchBytes = 10).size) // one oversized event still goes alone
        queue.remove(setOf("id-1", "id-3"))
        assertEquals(listOf("id-2", "id-4", "id-5"), queue.peek(10).map { it.id })
    }

    @Test fun unicodeBatchBudgetCountsUtf8BytesAndReopenKeepsUnsentEvents() {
        val file = folder.newFile("unicode")
        val q = TelemetryQueue(file, clock = { now })
        val first = event(1, props = JSONObject().put("label", "店舗".repeat(80)))
        q.append(first); q.append(first.copy(id = "id-2")); q.append(event(3))
        val oneByteBudget = first.wire().toString().toByteArray(Charsets.UTF_8).size + 1
        assertEquals(listOf("id-1"), q.peek(10, oneByteBudget + 10).map { it.id })
        q.remove(setOf("id-1"))
        assertEquals(listOf("id-2", "id-3"), TelemetryQueue(file, clock = { now }).peek(10).map { it.id })
        assertEquals(emptyList<TelemetryEvent>(), q.peek(0))
    }

    @Test fun failedReplacementPreservesEveryUnacknowledgedByte() {
        val file = folder.newFile("failure")
        val q = TelemetryQueue(file, clock = { now })
        q.append(event(1)); q.append(event(2))
        val original = file.readText()
        // An unwriteable staging path: the original must never be truncated as a fallback.
        java.io.File(file.path + ".new").mkdir()
        org.junit.Assert.assertThrows(java.io.IOException::class.java) { q.remove(setOf("id-1")) }
        assertEquals(original, file.readText())
    }

    @Test fun streamingCompactionKeepsTheExactNewestSuffixWithMixedSizesAndExpiredRows() {
        val file = folder.newFile("mixed")
        val q = TelemetryQueue(file, maxBytes = 5_000, maxEvents = 10, clock = { now })
        repeat(40) { i ->
            q.append(event(i, props = JSONObject().put("pad", "x".repeat((i % 4) * 150))))
            assertTrue(file.length() <= 5_000)
            assertTrue(q.size() <= 10)
        }
        val kept = q.peek(100).map { it.id.removePrefix("id-").toInt() }
        assertEquals((kept.first()..39).toList(), kept)
        now += TelemetryQueue.MAX_AGE_MS + 1
        q.append(event(40))
        q.remove(setOf("not-present"))
        assertEquals(listOf("id-40"), q.peek(100).map { it.id })
        assertEquals(1, file.readLines().size)
    }

    @Test fun anEventRoundTripsWithItsSessionAndVersion() {
        val e = event(7, session = "abc").copy(screen = null)
        val back = TelemetryEvent.parse(e.line())!!
        assertEquals("abc", back.sessionId); assertEquals("1.0.0-beta.1", back.appVersion); assertNull(back.screen)
        val wire = e.wire()
        assertFalse("session travels in the batch header, not the event", wire.has("session_id"))
        assertTrue(wire.getString("ts").endsWith("Z"))
    }
}
