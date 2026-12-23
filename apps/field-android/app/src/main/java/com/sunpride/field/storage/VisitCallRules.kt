package com.sunpride.field.storage

import org.json.JSONObject

/** Shared by the controller and the transactional store; the UI cannot bypass call order. */
class VisitRuleFailure(val code: Code) : IllegalStateException(code.text) {
    enum class Code(val text: String) {
        CALL_OPEN("Finish the open call first"), MCP_ORDER("Visit customers in plan order"),
        ALREADY_STARTED("This call has already started"), CALL_NOT_OPEN("Start the call first"),
        ALREADY_ENDED("This call has already ended"), OUTCOME_REQUIRED("Record the call outcome"),
        REASON_REQUIRED("Choose a nonproductive reason"),
        INTENT_REQUIRED("Choose at least one visit purpose"),
        ACTIVITIES_REQUIRED("Record the required activities, or end as not productive"),
        PHOTO_LIMIT("This call already has the most photos the phone keeps")
    }
}

/** The visit that stops Start today. [onThisPhone] is false when only the office's copy knows it is open. */
data class OpenCall(val outletId: String, val plannedVisitId: String?, val onThisPhone: Boolean)

object VisitCallRules {
    private fun payload(intent: IntentRow) = JSONObject(intent.serializedOperation).getJSONObject("payload")
    private fun usable(state: String) = state in setOf("pending", "sending", "done")
    fun sequence(item: SnapshotItem): Int? = JSONObject(item.json).let {
        if (it.has("sequence") && !it.isNull("sequence")) it.getInt("sequence") else null
    }
    // Missing sequence uses its original wire-list position; equal sequences keep list order.
    fun ordered(items: List<SnapshotItem>): List<SnapshotItem> = items.withIndex()
        .sortedBy { runCatching { sequence(it.value) }.getOrNull() ?: it.value.listPosition ?: it.index }.map { it.value }

    fun related(plannedId: String?, outletId: String, day: String,
        rows: List<Pair<IntentRow, String>>): List<Pair<IntentRow, String>> {
        val ids = rows.filter { (intent, _) -> intent.kind == "visit.checkIn" && payload(intent).let {
            it.optString("serviceDate") == day && it.optString("outletId") == outletId &&
                it.optString("plannedVisitId").takeUnless { id -> id.isBlank() || id == "null" } == plannedId
        } }.map { it.first.clientVisitId }.toSet()
        return rows.filter { it.first.clientVisitId in ids }
    }
    /** FLD-207: outlets with a started call that has not ended (planned or unplanned, any day). */
    fun openOutlets(rows: List<Pair<IntentRow, String>>): Set<String> = rows
        .filter { (intent, state) -> intent.kind == "visit.checkIn" && usable(state) }
        .filter { start -> !closed(rows.filter { it.first.clientVisitId == start.first.clientVisitId }) }
        .mapNotNull { runCatching { payload(it.first).optString("outletId") }.getOrNull()?.takeIf { id -> id.isNotBlank() } }
        .toSet()
    fun started(rows: List<Pair<IntentRow, String>>) = rows.any { it.first.kind == "visit.checkIn" && usable(it.second) }
    fun closed(rows: List<Pair<IntentRow, String>>) = rows.any {
        it.first.kind == "visit.checkOut" && usable(it.second) && started(rows.filter { row ->
            row.first.clientVisitId == it.first.clientVisitId }) && payload(it.first).let { p ->
            validOutcome(p.optString("outcome"), p.optString("reasonCode"))
        }
    }
    private fun validOutcome(outcome: String?, reason: String?) = outcome == "completed" ||
        (outcome == "nonproductive" && !reason.isNullOrBlank() && reason != "null")
    fun requireOutcome(outcome: String?, reason: String?) {
        if (outcome !in setOf("completed", "nonproductive")) throw VisitRuleFailure(VisitRuleFailure.Code.OUTCOME_REQUIRED)
        if (!validOutcome(outcome, reason)) throw VisitRuleFailure(VisitRuleFailure.Code.REASON_REQUIRED)
    }
    /** SP-0432: the office already closed this planned call after accepting its Start from this phone. */
    fun endedElsewhere(plannedId: String?, plans: List<SnapshotItem>, rows: List<Pair<IntentRow, String>>) =
        plannedId != null && plans.any { it.id == plannedId && ServerVisits.closed(it) } && rows.any {
            it.first.kind == "visit.checkIn" && it.second == "done" &&
                payload(it.first).optString("plannedVisitId") == plannedId
        }
    private fun localOpen(day: String, plans: List<SnapshotItem>, rows: List<Pair<IntentRow, String>>): OpenCall? =
        rows.firstNotNullOfOrNull { (intent, state) ->
            if (intent.kind != "visit.checkIn" || !usable(state)) return@firstNotNullOfOrNull null
            val p = payload(intent)
            val planned = p.optString("plannedVisitId").takeUnless { it.isBlank() || it == "null" }
            if (p.optString("serviceDate") != day ||
                closed(rows.filter { it.first.clientVisitId == intent.clientVisitId }) ||
                endedElsewhere(planned, plans, rows)) null
            else OpenCall(p.optString("outletId"), planned, true)
        }
    private fun serverOpen(day: String, plans: List<SnapshotItem>, rows: List<Pair<IntentRow, String>>): OpenCall? =
        plans.firstNotNullOfOrNull { plan ->
            if (!ServerVisits.open(plan)) return@firstNotNullOfOrNull null
            val outlet = JSONObject(plan.json).getString("outletId")
            if (closed(related(plan.id, outlet, day, rows))) null else OpenCall(outlet, plan.id, false)
        }
    fun openCall(day: String, plans: List<SnapshotItem>, rows: List<Pair<IntentRow, String>>): OpenCall? =
        localOpen(day, plans, rows) ?: serverOpen(day, plans, rows)
    fun startFailure(plannedId: String?, outletId: String, day: String, plans: List<SnapshotItem>,
        rows: List<Pair<IntentRow, String>>): VisitRuleFailure? = try {
        requireStart(plannedId, outletId, day, plans, rows); null
    } catch (e: VisitRuleFailure) { e }
    fun requireStart(plannedId: String?, outletId: String, day: String, plans: List<SnapshotItem>,
        rows: List<Pair<IntentRow, String>>, sequenceReason: String? = null) {
        if (localOpen(day, plans, rows) != null)
            throw VisitRuleFailure(VisitRuleFailure.Code.CALL_OPEN)
        if (started(related(plannedId, outletId, day, rows)))
            throw VisitRuleFailure(VisitRuleFailure.Code.ALREADY_STARTED)
        if (serverOpen(day, plans, rows) != null)
            throw VisitRuleFailure(VisitRuleFailure.Code.CALL_OPEN)
        if (plannedId == null) return // Unplanned calls have no MCP position.
        if (plans.any { it.id == plannedId && ServerVisits.closed(it) })
            throw VisitRuleFailure(VisitRuleFailure.Code.ALREADY_ENDED)
        val ordered = ordered(plans)
        val rank = ordered.indexOfFirst { it.id == plannedId }
        fun position(item: SnapshotItem) = sequence(item) ?: item.listPosition ?: plans.indexOf(item)
        val targetPosition = ordered.getOrNull(rank)?.let { position(it) }
        val earlier = ordered.filter { targetPosition != null && position(it) < targetPosition }
        if (sequenceReason.isNullOrBlank() && earlier.any { plan -> !ServerVisits.resolved(plan) && !closed(related(plan.id, JSONObject(plan.json).getString("outletId"), day, rows)) })
            throw VisitRuleFailure(VisitRuleFailure.Code.MCP_ORDER)
    }
    fun requireEnd(clientVisitId: String, end: JSONObject, rows: List<Pair<IntentRow, String>>) {
        val own = rows.filter { it.first.clientVisitId == clientVisitId }
        if (!started(own)) throw VisitRuleFailure(VisitRuleFailure.Code.CALL_NOT_OPEN)
        if (closed(own)) throw VisitRuleFailure(VisitRuleFailure.Code.ALREADY_ENDED)
        requireOutcome(end.optString("outcome"), end.optString("reasonCode"))
    }
    fun timeSpent(rows: List<Pair<IntentRow, String>>): String? {
        val start = rows.lastOrNull { it.first.kind == "visit.checkIn" && usable(it.second) }?.first ?: return null
        val end = rows.lastOrNull { it.first.kind == "visit.checkOut" && usable(it.second) &&
            it.first.clientVisitId == start.clientVisitId }?.first ?: return null
        val elapsed = payload(end).getLong("deviceTime") - payload(start).getLong("deviceTime")
        return "${(elapsed.coerceAtLeast(0) / 60_000)} min"
    }
}
