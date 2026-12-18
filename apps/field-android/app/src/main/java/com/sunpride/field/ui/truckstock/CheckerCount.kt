package com.sunpride.field.ui.truckstock

import org.json.JSONArray
import org.json.JSONObject

/** Checker totals never overwrite the salesman's count. No balance posting on the phone. */
object CheckerCount {
    const val OP = "truckweek.check"
    val fields = linkedMapOf("unsoldBase" to "Unsold", "damagedBase" to "Damaged", "expiredBase" to "Expired",
        "customerReturnsBase" to "Customer pickups", "empties" to "Empties", "remainingBase" to "Left on van")
    fun payload(audit: JSONObject, values: Map<String, String>, sign: JSONObject?): JSONObject {
        require(!audit.getBoolean("locked")) { "This week is locked" }
        require(sign != null && sign.getJSONArray("strokes").length() > 0) { "Sign in the box" }
        val basis = audit.getJSONObject("basis")
        val lines = basis.getJSONArray("lines")
        val captured = JSONArray()
        for (i in 0 until lines.length()) {
            val source = lines.getJSONObject(i); val id = source.getString("productId")
            val row = JSONObject().put("productId", id)
            for (field in fields.keys) {
                val n = TruckStock.parseCount(values["$id:$field"].orEmpty())
                require(n <= 100000000) { "Quantity is too large" }; row.put(field, n)
            }
            val returned = row.getLong("unsoldBase") + row.getLong("damagedBase") + row.getLong("expiredBase")
            val remaining = row.getLong("remainingBase")
            val reason = values["$id:reason"].orEmpty().trim()
            val variance = source.getLong("loadedBase") - source.getLong("soldBase") - returned - remaining
            require(reason.length <= 300) { "Keep the reason short" }
            if (variance != 0L || returned != source.getLong("returnedBase") || remaining != 0L || source.isNull("salesmanBase") || source.getLong("salesmanBase") != returned + remaining)
                require(reason.isNotBlank()) { "Give a reason for the difference" }
            captured.put(row.put("reason", reason))
        }
        return JSONObject().put("weekId", basis.getString("weekId")).put("basisHash", audit.getString("basisHash"))
            .put("lines", captured).put("signature", sign)
    }
}
