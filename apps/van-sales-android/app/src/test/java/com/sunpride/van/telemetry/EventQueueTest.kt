package com.sunpride.van.telemetry

import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Test
import java.io.File
import java.nio.file.Files

class EventQueueTest {
    private val dir = Files.createTempDirectory("queue-test").toFile()
    private val file = File(dir, "q.jsonl")
    private val clock = TestClock()
    @After fun cleanup() { dir.deleteRecursively() }

    private fun event(id: String, at: Long = clock.now, pad: Int = 0) =
        JSONObject().put("id", id).put("t", at).put("type", "screen_view").put("props", JSONObject().put("pad", "x".repeat(pad)))

    @Test fun keepsAtMost2000EventsAndDropsTheOldestFirst() {
        val q = EventQueue(file, maxEvents = 2000, clock = clock)
        repeat(2005) { assertTrue(q.append(event("e$it"))) }
        assertEquals(2000, q.size())
        val all = q.peek(5000)
        assertEquals("e5", all.first().getString("id"))
        assertEquals("e2004", all.last().getString("id"))
    }

    @Test fun staysUnderTheByteBoundAndDropsTheOldestFirst() {
        val q = EventQueue(file, maxEvents = 2000, maxBytes = 10_000, clock = clock)
        repeat(100) { q.append(event("e$it", pad = 500)) }
        assertTrue("bytes ${q.bytes()}", q.bytes() <= 10_000)
        assertTrue(q.size() in 10..20)
        assertEquals("e99", q.peek(5000).last().getString("id"))
        assertTrue(file.length() <= 10_000)
    }

    @Test fun defaultBoundsAreTwoThousandEventsAndTwoMegabytes() {
        assertEquals(2000, EventQueue.MAX_EVENTS)
        assertEquals(2L * 1024 * 1024, EventQueue.MAX_BYTES)
        assertEquals(7L * 24 * 3600 * 1000, EventQueue.MAX_AGE_MS)
    }

    @Test fun anEventLargerThanTheWholeQueueIsRefusedNotStored() {
        val q = EventQueue(file, maxBytes = 1_000, clock = clock)
        assertFalse(q.append(event("big", pad = 5_000)))
        assertEquals(0, q.size())
    }

    @Test fun dropsEventsOlderThanSevenDays() {
        val q = EventQueue(file, clock = clock)
        q.append(event("old", at = clock.now - 8L * 24 * 3600 * 1000))
        q.append(event("fresh", at = clock.now - 6L * 24 * 3600 * 1000))
        assertEquals(listOf("fresh"), q.peek(10).map { it.getString("id") })
        // and an event that ages out while it sits in the queue
        clock.advance(2L * 24 * 3600 * 1000)
        assertEquals(emptyList<String>(), q.peek(10).map { it.getString("id") })
    }

    @Test fun survivesARestartAndSkipsATornLine() {
        EventQueue(file, clock = clock).apply { append(event("a")); append(event("b")) }
        file.appendText("{\"id\":\"torn\",\"t\":")
        val reopened = EventQueue(file, clock = clock)
        assertEquals(listOf("a", "b"), reopened.peek(10).map { it.getString("id") })
        reopened.append(event("c"))
        assertEquals(listOf("a", "b", "c"), EventQueue(file, clock = clock).peek(10).map { it.getString("id") })
    }

    @Test fun removeForgetsOnlyTheSentEvents() {
        val q = EventQueue(file, clock = clock)
        listOf("a", "b", "c").forEach { q.append(event(it)) }
        q.remove(setOf("a", "c"))
        assertEquals(listOf("b"), EventQueue(file, clock = clock).peek(10).map { it.getString("id") })
    }

    @Test fun peekHonoursTheEventAndByteLimitsAndKeepsTheEvents() {
        val q = EventQueue(file, clock = clock)
        repeat(10) { q.append(event("e$it", pad = 100)) }
        assertEquals(3, q.peek(3).size)
        assertTrue(q.peek(10, 500).size in 1..4)
        assertEquals(10, q.size())
    }

    @Test fun anUnwritableLocationNeverThrows() {
        val blocked = File(dir, "not-a-dir").apply { writeText("x") }
        val q = EventQueue(File(blocked, "q.jsonl"), clock = clock)
        q.append(event("a")) // may be kept in memory only; the point is that nothing throws
        assertTrue(q.size() <= 1)
    }
}
