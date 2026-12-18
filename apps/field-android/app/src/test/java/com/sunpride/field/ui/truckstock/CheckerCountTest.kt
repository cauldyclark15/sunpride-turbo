package com.sunpride.field.ui.truckstock

import com.sunpride.field.sync.DomainOutbox
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class CheckerCountTest {
    private val sign = JSONObject("""{"strokes":[[[10,20],[300,400]]]}""")
    private fun audit() = JSONObject().put("locked", false).put("basisHash", "sample-hash")
        .put("basis", JSONObject().put("weekId", "sample-week").put("lines", JSONArray().put(JSONObject()
            .put("productId", "p").put("loadedBase", 100).put("soldBase", 70).put("returnedBase", 30).put("salesmanBase", 31))))
    private fun values() = CheckerCount.fields.keys.associate { "p:$it" to when(it) { "unsoldBase" -> "25"; "damagedBase" -> "3"; "expiredBase" -> "2"; "customerReturnsBase" -> "4"; "empties" -> "6"; else -> "0" } }
        .plus("p:reason" to "Salesman counted one extra")
    @Test fun independentCountAndPenSurviveWireRoundtrip() {
        val p = JSONObject(CheckerCount.payload(audit(), values(), sign).toString())
        assertEquals("sample-week", p.getString("weekId"))
        assertEquals("sample-hash", p.getString("basisHash"))
        assertEquals(25, p.getJSONArray("lines").getJSONObject(0).getLong("unsoldBase"))
        assertEquals(4, p.getJSONArray("lines").getJSONObject(0).getLong("customerReturnsBase"))
        assertFalse(p.has("countedBase"))
        assertEquals(300, p.getJSONObject("signature").getJSONArray("strokes").getJSONArray(0).getJSONArray(1).getInt(0))
        assertTrue(DomainOutbox.isDomain(CheckerCount.OP))
    }
    @Test fun refusesMissingSignatureReasonLineAndWrongUnload() {
        assertTrue(runCatching { CheckerCount.payload(audit(), values(), null) }.isFailure)
        assertTrue(runCatching { CheckerCount.payload(audit(), values() - "p:reason", sign) }.isFailure)
        assertTrue(runCatching { CheckerCount.payload(audit(), values() - "p:unsoldBase", sign) }.isFailure)
        assertTrue(runCatching { CheckerCount.payload(audit(), (values() + ("p:unsoldBase" to "26")) - "p:reason", sign) }.isFailure)
        assertEquals(26, CheckerCount.payload(audit(), values() + ("p:unsoldBase" to "26"), sign).getJSONArray("lines").getJSONObject(0).getLong("unsoldBase"))
        assertTrue(runCatching { CheckerCount.payload(audit().put("locked", true), values(), sign) }.isFailure)
    }
    @Test fun leftOnVanNeedsReasonEvenWhenEquationBalances() {
        val a = audit(); a.getJSONObject("basis").getJSONArray("lines").getJSONObject(0).put("soldBase", 69).put("salesmanBase", 31)
        val v = values() + ("p:remainingBase" to "1")
        assertTrue(runCatching { CheckerCount.payload(a, v - "p:reason", sign) }.isFailure)
        assertEquals(1, CheckerCount.payload(a, v, sign).getJSONArray("lines").getJSONObject(0).getLong("remainingBase"))
    }
}
