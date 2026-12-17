package com.sunpride.field.sell.storage

import org.json.JSONObject

/** A known missing route step, not raw exception text. Rechecked by the saving transaction. */
enum class RouteStep(val button: String) {
    LOAD_OUT_TEMPERATURE("Record load-out temperature"),
    TEMPERATURE("Record temperature"),
    DELIVERY_TEMPERATURE("Record delivery temperature"),
    CONTAINERS("Count containers on the van"),
    STOCK_COUNT("Count final stock"),
    QUALITY_REVIEW("Check office review")
}

class RouteRequirement(val step: RouteStep, val explanation: String) : IllegalStateException(explanation)

/** Pure checks shared by the transaction and JVM regressions; no writes or relaxed requirements. */
object RouteRequirements {
    fun temperature(observations: List<JSONObject>, now: Long, intervalMinutes: Long, checkpoint: String, outletId: String? = null) {
        val readings = observations.filter { it.getString("kind") == "temperature" }
        if (checkpoint != "interval" && readings.any { o ->
                o.getJSONObject("facts").let { it.optBoolean("excursion") || it.optBoolean("lateFromPrior") } && o.optString("decision") != "released"
            }) throw RouteRequirement(RouteStep.QUALITY_REVIEW, "A temperature reading needs office quality review. Sync for the decision before starting or selling.")
        val step = when (checkpoint) {
            "load_out" -> RouteStep.LOAD_OUT_TEMPERATURE
            "delivery" -> RouteStep.DELIVERY_TEMPERATURE
            else -> RouteStep.TEMPERATURE
        }
        val instruction = when (checkpoint) {
            "load_out" -> "Record the load-out temperature in Route controls > Cold chain before starting the trip."
            "delivery" -> "Record a delivery temperature for this store in Route controls > Cold chain."
            else -> "Record a temperature in Route controls > Cold chain before continuing."
        }
        val last = readings.lastOrNull() ?: throw RouteRequirement(step, instruction)
        val captured = last.opt("capturedAt").let { if (it is Number) it.toLong() else java.time.Instant.parse(checkNotNull(it).toString()).toEpochMilli() }
        if (now - captured > intervalMinutes * 60_000) throw RouteRequirement(step,
            "A temperature reading from the last $intervalMinutes minutes is missing. $instruction")
        val facts = last.getJSONObject("facts")
        if (checkpoint != "interval" && (facts.getString("checkpoint") != checkpoint || outletId != null && facts.optString("outletId", last.optString("outletId")) != outletId))
            throw RouteRequirement(step, instruction)
    }

    fun finalStock(counted: Boolean) {
        if (!counted) throw RouteRequirement(RouteStep.STOCK_COUNT, "Count the final stock before saving the unload manifest.")
    }

    fun containers(position: List<JSONObject>) {
        val missing = position.filter { it.isNull("quantity") }
        if (missing.isNotEmpty()) throw RouteRequirement(RouteStep.CONTAINERS,
            "Count these containers on the van: ${missing.joinToString { it.optString("label", it.getString("typeCode")) }}. Choose On the van in Route controls > Crates and trays; enter 0 if none.")
    }
}
