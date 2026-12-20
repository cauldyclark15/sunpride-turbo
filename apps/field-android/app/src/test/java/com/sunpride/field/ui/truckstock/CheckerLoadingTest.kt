package com.sunpride.field.ui.truckstock

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class CheckerLoadingTest {
    private fun load() = JSONObject().put("id", "sample-week").put("lines", JSONArray()
        .put(JSONObject().put("productId", "a").put("name", "Sample packs").put("loadedBase", JSONObject.NULL))
        .put(JSONObject().put("productId", "b").put("name", "Sample boxes").put("loadedBase", 8)))
    @Test fun blankStaysUnenteredAndSavedLinesAreNeverReposted() {
        val p = CheckerLoading.payload(load(), mapOf("a" to "0", "b" to "12"))
        assertEquals(1, p.getJSONArray("lines").length())
        assertEquals("a", p.getJSONArray("lines").getJSONObject(0).getString("productId"))
        assertEquals(0L, p.getJSONArray("lines").getJSONObject(0).getLong("loadedBase"))
        assertEquals("sample-week", p.getString("weekId"))
        assertTrue(com.sunpride.field.sync.DomainOutbox.isDomain(CheckerLoading.OP))
    }
    @Test fun weighedUnitsShowAndSaveTheSameQuantity() {
        val weight = load()
        val line = weight.getJSONArray("lines").getJSONObject(0).put("quantityScale", "1000")
        assertEquals("1.25", CheckerLoading.display(line, 1250))
        val p = CheckerLoading.payload(weight, mapOf("a" to "1.25"))
        assertEquals(1250L, p.getJSONArray("lines").getJSONObject(0).getLong("loadedBase"))
        assertThrows(IllegalArgumentException::class.java) { CheckerLoading.payload(weight, mapOf("a" to "0.0001")) }
    }
    @Test fun pendingLoadShowsOnceAndARefusedCountCanBeCorrected() {
        assertTrue(com.sunpride.field.sync.DomainOutbox.forForm("truckweek", CheckerLoading.OP))
        assertTrue(com.sunpride.field.sync.DomainOutbox.forForm("truckweek", CheckerCount.OP))
        assertFalse(com.sunpride.field.sync.DomainOutbox.forForm("collections", CheckerLoading.OP))
        val row = JSONObject().put("kind", CheckerLoading.OP).put("aggregateId", "sample-week").put("state", "pending")
        val data = JSONObject().put("localOperations", JSONArray().put(row))
        assertTrue(CheckerLoading.waiting(data, "sample-week"))
        assertFalse(CheckerLoading.waiting(data, "another-week"))
        row.put("state", "rejected"); assertFalse(CheckerLoading.waiting(data, "sample-week"))
        row.put("state", "done"); assertFalse(CheckerLoading.waiting(data, "sample-week"))
    }
    @Test fun emptyNegativeAndFractionalCountsNeedCorrection() {
        for (value in listOf("", "-1", "1.5", "999999999")) {
            assertThrows(IllegalArgumentException::class.java) { CheckerLoading.payload(load(), mapOf("a" to value)) }
        }
    }
}
