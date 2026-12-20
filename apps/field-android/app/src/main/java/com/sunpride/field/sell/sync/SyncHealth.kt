package com.sunpride.field.sell.sync

import com.sunpride.field.sell.data.SyncStatus
import org.json.JSONObject

/** Delivery to the office is the final destination; accounting is done separately. */
enum class OfficeState(val label: String) {
    PHONE_ONLY("Saved here"),
    WAITING("Waiting to send"),
    SENDING("Sending"),
    PAUSED("Waiting to send"),
    RECEIVED("Sent"),
    WITH_OFFICE("Check work"),
}

enum class SimpleSync(val label: String) { ALL_SENT("All sent"), WAITING("Waiting to send"), NO_SIGNAL("Waiting for signal"), CHECK_WORK("Check work") }

data class OutboxFacts(val clientRequestId: String, val kind: String, val status: String, val createdAt: Long,
    val operationJson: String, val rejectionCode: String? = null)

data class SyncItem(val clientRequestId: String, val kind: String, val title: String, val reference: String?,
    val createdAt: Long, val office: OfficeState, val rejectionCode: String?)

object SyncHealth {
    const val MAX_ITEMS = 50

    fun title(kind: String): String = when (kind) {
        "sale.record" -> "Sale"
        "sale.void" -> "Cancelled sale"
        "return.record" -> "Customer return"
        "refund.record", "store.refund.part" -> "Item refund"
        "stock.reconcile" -> "Stock count"
        "trip.close" -> "Day ended"
        "cash.reconcile" -> "Cash count"
        "load.confirm" -> "Load check"
        "trip.start" -> "Day started"
        "truck.damage" -> "Truck damage"
        "load.accept" -> "Load count"
        "crew.switch" -> "Crew change"
        "store.cash" -> "Cash movement"
        "store.read" -> "X / Z reading"
        else -> "Other work"
    }

    fun office(status: String, held: Boolean): OfficeState = when (status) {
        "parked" -> OfficeState.PHONE_ONLY
        "done" -> OfficeState.RECEIVED
        "rejected", "conflict", com.sunpride.field.sell.storage.OutboxRules.OFFICE -> OfficeState.WITH_OFFICE
        "sending" -> if (held) OfficeState.PAUSED else OfficeState.SENDING
        else -> if (held) OfficeState.PAUSED else OfficeState.WAITING
    }

    private fun reference(json: String): String? = try {
        val p = JSONObject(json).optJSONObject("payload")
        p?.optString("receiptNumber")?.takeIf { it.isNotBlank() } ?: p?.optString("returnNumber")?.takeIf { it.isNotBlank() }
            ?: p?.optString("creditNumber")?.takeIf { it.isNotBlank() }
    } catch (_: Exception) { null }

    fun items(rows: List<OutboxFacts>, held: Boolean, limit: Int = MAX_ITEMS): List<SyncItem> = rows
        .sortedWith(compareByDescending<OutboxFacts> { it.createdAt }.thenBy { it.clientRequestId }).take(limit)
        .map { SyncItem(it.clientRequestId, it.kind, title(it.kind), reference(it.operationJson), it.createdAt,
            office(it.status, held), it.rejectionCode) }

    fun onPhoneOnly(s: SyncStatus): Int = s.phoneOnly + s.queued + s.sending + s.held
    fun waiting(s: SyncStatus): Int = onPhoneOnly(s)
    fun simple(s: SyncStatus): SimpleSync = when {
        s.review > 0 -> SimpleSync.CHECK_WORK
        waiting(s) == 0 -> SimpleSync.ALL_SENT
        s.health == "retry_pending" -> SimpleSync.NO_SIGNAL
        else -> SimpleSync.WAITING
    }
    fun line(s: SyncStatus): String {
        val state=simple(s)
        val count=if(state==SimpleSync.CHECK_WORK) s.review else waiting(s)
        return if(state==SimpleSync.ALL_SENT) state.label else "${state.label} ($count)"
    }
    fun footer(s: SyncStatus, lastSync: String): String = "${line(s)}\nLast sent: $lastSync"

    const val PAUSED_HEALTH = "paused"
    const val PAUSED_LABEL = "Phone paused. Ask the office to restore access."
    fun healthLabel(health: String): String? = when (health) {
        PAUSED_HEALTH -> PAUSED_LABEL
        "update_required" -> "Update the app to send your work"
        else -> null
    }
}
