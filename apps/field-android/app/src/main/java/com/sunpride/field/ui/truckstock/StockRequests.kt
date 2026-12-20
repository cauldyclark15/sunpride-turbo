package com.sunpride.field.ui.truckstock

import org.json.JSONArray
import org.json.JSONObject

/** Pure wire and inbox rules, shared by sync, the screen and JVM tests. */
object StockRequests {
    const val OP = "truckweek.request"
    const val CACHE_KEY = "requests"
    fun weekStart(day: java.time.LocalDate = java.time.LocalDate.now(java.time.ZoneId.of("Asia/Manila"))): String =
        day.with(java.time.temporal.TemporalAdjusters.previousOrSame(java.time.DayOfWeek.MONDAY)).toString()
    // The screen, unread badge and sync share one ProjectionGrant sequence. A concurrent
    // cache read must not retire another reader (or the verified response being saved).
    private val projectionLock = Any()
    fun <T> withProjection(block: () -> T): T = synchronized(projectionLock) { block() }
    val editable = setOf("draft", "rejected", "revised")
    fun objects(a: JSONArray?): List<JSONObject> = if (a == null) emptyList() else (0 until a.length()).map(a::getJSONObject)
    fun decisionKey(r: JSONObject): String? = if (r.optString("status") in setOf("approved", "rejected")) "${r.getString("id")}:${r.getInt("revision")}" else null
    fun unread(rows: List<JSONObject>, seen: Set<String>) = rows.count { decisionKey(it)?.let { k -> k !in seen } == true }
    fun label(status: String) = when(status) { "submitted" -> "Waiting"; "approved" -> "Approved"; "rejected" -> "Rejected"; "revised" -> "Revised"; else -> "Draft" }
    fun payload(id: String, revision: Int, week: String, vehicle: String, quantities: Map<String,String>, submit: Boolean,
                pullout: Map<String,String> = emptyMap(), notes: String = ""): JSONObject {
        require(vehicle.isNotBlank()) { "Choose a truck." }
        fun entries(values: Map<String,String>, field: String): JSONArray {
            val result = JSONArray()
            for ((product, text) in values) {
                if (text.isBlank()) continue
                val q = text.toLongOrNull()
                require(q != null && q in 0..100000000 && text.all(Char::isDigit)) { "Enter whole quantities from 0." }
                result.put(JSONObject().put("productId",product).put(field,q))
            }
            require(result.length() <= 300) { "Enter up to 300 products." }
            return result
        }
        val lines = entries(quantities,"requestedBase")
        val remaining = entries(pullout,"quantityBase")
        require(objects(lines).any { it.getLong("requestedBase") > 0 } || objects(remaining).any { it.getLong("quantityBase") > 0 }) { "Enter at least one quantity." }
        require(notes.length <= 500) { "Keep notes to 500 characters." }
        return JSONObject().put("requestId",id).put("expectedRevision",revision).put("weekStart",week)
            .put("vehicleId",vehicle).put("submit",submit).put("lines",lines).put("pullout",remaining).put("notes",notes.trim())
    }
}
