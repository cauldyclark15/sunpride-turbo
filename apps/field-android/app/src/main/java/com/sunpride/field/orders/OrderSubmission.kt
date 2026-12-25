package com.sunpride.field.orders

import com.sunpride.field.storage.FieldStore
import com.sunpride.field.storage.IntentRow
import com.sunpride.field.storage.StoreScope
import com.sunpride.field.storage.AccountSummary
import com.sunpride.field.storage.accountSummary
import com.sunpride.field.ui.diagnosticvisit.VisitIntentFactory
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/**
 * Order review and submission (SP-0060, AND-015).
 *
 * A reviewed draft is submitted by queueing the visit's v1 `order_intent` activity with its lines
 * (additive optional `lines`: product, unit, whole quantity — never a price). It rides the same
 * ordered, idempotent outbox as the rest of the call: one immutable request ID per order, the
 * server visit ID filled in only after the check-in ack. The draft and the queued request are
 * written in one transaction; after that the draft is read-only and shows the outbox state.
 */
data class OrderTotals(val products: Int, val units: List<Pair<String, Int>>, val totalMinor: Long?, val unpricedLines: Int,
    val discountMinor: Long = 0, val earnedMinor: Long = 0, val schemeBenefits: List<String> = emptyList(),
    val approvalRequired: Boolean = false, val lineTotals: List<Long?> = emptyList(), val schemeProblem: String? = null) {
    /** SP-0408: with no price on any line the total is unknown, not zero. */
    val amountText: String get() = schemeProblem ?: if (products > 0 && unpricedLines == products) "Priced by the office"
        else totalMinor?.let(OrderSubmission::money) ?: "Amount too large to preview"
    val officeText: String? get() = if (unpricedLines > 0)
        "+ $unpricedLines ${if (unpricedLines == 1) "line" else "lines"} priced by the office" else null
    /** "3 products · 24 PC · 12 CAN" */
    val text: String get() = (listOf("$products product${if (products == 1) "" else "s"}") +
        units.map { (uom, n) -> "%,d %s".format(n, uom) }).joinToString(" · ")
}

/** What the person sees about a draft's journey to the office. */
enum class OrderStatus(val label: String) {
    DRAFT("Draft · not sent"),
    QUEUED("Waiting to send"),
    SENDING("Sending"),
    // The office has the order; it is not yet a priced sales order (no price list yet). SP-0124: no
    // "posted" wording; that implies the accounting system, which is out of scope for the beta.
    RECEIVED("Received by office"),
    OFFICE_REVIEW("Waiting for office action"),
    // E2E-018: the office's decision, learned on sync. A rejected order is never shown as merely received.
    APPROVED("Approved by office"),
    REJECTED("Rejected by office"),
    NEEDS_REVIEW("Saved"),
    NOT_SENT("Not sent · call ended"),
}

/** A locally checkable business rule shown on the review screen. */
data class OrderCheck(val label: String, val problem: String?, val blocking: Boolean = true,
    val note: String? = null, val warning: Boolean = false) { val ok get() = problem == null }

object OrderSubmission {
    const val KIND = "order_intent"
    private const val MAX_UOM = 20

    /** Exact PHP formatting, including Long.MIN_VALUE; no floating-point conversions. */
    fun money(minor: Long): String {
        val magnitude = minor.toBigInteger().abs()
        val whole = (magnitude / 100.toBigInteger()).toString().reversed().chunked(3).joinToString(",").reversed()
        val cents = (magnitude % 100.toBigInteger()).toString().padStart(2, '0')
        return "${if (minor < 0) "−" else ""}₱$whole.$cents"
    }
    fun lineAmount(line: OrderDraftLine): Long? {
        val price = line.unitPriceMinor ?: return null
        if (price < 0 || line.quantity < 0) return null
        return runCatching { Math.multiplyExact(price, line.quantity.toLong()) }.getOrNull()
    }
    fun unitPrice(price: Long?, uom: String): String = price?.let { "${money(it)} / $uom" } ?: "Priced by the office"

    /** Units summed per UOM in line order; nil total means arithmetic overflow. */
    fun totals(draft: OrderDraft, now: Long = draft.updatedAt): OrderTotals {
        val units = LinkedHashMap<String, Int>()
        var total: Long? = 0
        var unpriced = 0
        draft.lines.forEach { line ->
            units[line.uom] = (units[line.uom] ?: 0) + line.quantity
            if (line.unitPriceMinor == null) unpriced++
            else {
                val amount = lineAmount(line)
                val sum = total
                total = if (amount == null || sum == null) null else runCatching { Math.addExact(sum, amount) }.getOrNull()
            }
        }
        return OrderSchemes.apply(draft,OrderTotals(draft.lines.size, units.toList(), total, unpriced),now)
    }

    /** Advisory only: office open orders plus OTHER submitted orders on this phone/day/outlet. */
    fun creditCheck(draft: OrderDraft, summary: AccountSummary?, otherOrders: List<OrderDraft> = emptyList()): OrderCheck {
        fun unknown() = OrderCheck("Credit", null, blocking = false,
            note = "Credit is checked by the office when the order arrives.")
        if (OrderPriceSource.beforeVat(draft)) return unknown()
        if (summary == null || summary.outletId != draft.outletId || summary.availability != "available") return unknown()
        val limit = summary.creditLimitMinor ?: return OrderCheck("Credit", null, blocking = false,
            note = "No credit limit set for this customer")
        val own = totals(draft)
        val amount = own.totalMinor ?: return unknown()
        // An office-priced line has no known amount: the known part can prove "over", never "within".
        var incomplete = own.unpricedLines > 0
        var open = summary.openOrders?.amountMinor ?: 0
        val seen = mutableSetOf<String>()
        for (other in otherOrders) {
            if (other.draftId == draft.draftId || other.outletId != draft.outletId || other.serviceDate != draft.serviceDate ||
                other.submittedRequestId == null || !seen.add(other.draftId)) continue
            if (OrderPriceSource.beforeVat(other)) return unknown()
            val otherTotals = totals(other)
            val total = otherTotals.totalMinor ?: return unknown()
            if (otherTotals.unpricedLines > 0) incomplete = true
            open = runCatching { Math.addExact(open, total) }.getOrNull() ?: return unknown()
        }
        val left = runCatching { Math.subtractExact(Math.subtractExact(limit, open), amount) }.getOrNull() ?: return unknown()
        if (left == Long.MIN_VALUE) return unknown()
        return when {
            left < 0 -> OrderCheck("Credit", null, blocking = false,
                note = "Over the customer's credit limit by ${if (incomplete) "at least " else ""}${money(-left)}. You can still send it; the office must approve.",
                warning = true)
            incomplete -> OrderCheck("Credit", null, blocking = false,
                note = "Some lines are priced by the office, so the office checks credit when the order arrives.")
            else -> OrderCheck("Within the customer's credit limit", null, blocking = false,
                note = "${money(left)} left after this order")
        }
    }

    /** The exact v1 activity for [draft]: clientOrderId is the draft ID, so one order is one submission. */
    fun activity(draft: OrderDraft): JSONObject = JSONObject().put("kind", KIND).put("clientOrderId", draft.draftId)
        .put("lines", JSONArray().apply { draft.lines.forEach { l ->
            put(JSONObject().put("productId", l.productId).put("uom", l.uom).put("quantity", l.quantity))
        } }).apply { draft.requestedDeliveryDate?.let { put("requestedDeliveryDate", it) } }

    /** Structural equality (org.json key order is not guaranteed on the JVM). */
    fun sameActivity(a: JSONObject, b: JSONObject): Boolean {
        fun lines(o: JSONObject) = o.getJSONArray("lines").let { arr -> (0 until arr.length()).map { i ->
            arr.getJSONObject(i).let { Triple(it.getString("productId"), it.getString("uom"), it.getInt("quantity")) }
        } }
        return a.keys().asSequence().toSet() == b.keys().asSequence().toSet() && a.getString("kind") == b.getString("kind") &&
            a.getString("clientOrderId") == b.getString("clientOrderId") && lines(a) == lines(b) &&
            a.optString("requestedDeliveryDate") == b.optString("requestedDeliveryDate")
    }

    /** Shape of an outgoing order activity (mirrors the v1 schema bounds). */
    fun validateActivity(activity: JSONObject) {
        require(activity.keys().asSequence().toSet() == setOf("kind", "clientOrderId", "lines") + if(activity.has("requestedDeliveryDate")) setOf("requestedDeliveryDate") else emptySet())
        if(activity.has("requestedDeliveryDate")) require(java.time.LocalDate.parse(activity.getString("requestedDeliveryDate")).toString() == activity.getString("requestedDeliveryDate"))
        require(activity.getString("kind") == KIND)
        val id = activity.getString("clientOrderId")
        require(UUID.fromString(id).toString() == id)
        val lines = activity.getJSONArray("lines")
        require(lines.length() in 1..OrderDraftRules.MAX_LINES)
        val products = (0 until lines.length()).map { i ->
            val line = lines.getJSONObject(i)
            require(line.keys().asSequence().toSet() == setOf("productId", "uom", "quantity"))
            val uom = line.getString("uom")
            require(uom.isNotEmpty() && uom.length <= MAX_UOM && uom.trim() == uom)
            val quantity = line.get("quantity")
            require(quantity is Int && quantity in 1..OrderDraftRules.MAX_QUANTITY)
            line.getString("productId").also { require(it.isNotBlank()) }
        }
        require(products.distinct().size == products.size)
    }

    /**
     * Review rules the phone can check offline, in display order. The server re-checks the account
     * setup, products, units and ownership; the phone never claims more than it can know.
     */
    suspend fun checks(store: FieldStore, draft: OrderDraft, now: Long): List<OrderCheck> {
        val ruleProblem = runCatching { OrderDraftRules.validate(store, draft.copy(submittedRequestId = null, submittedAt = null), null) }
            .exceptionOrNull()?.let { (it as? OrderDraftFailure)?.code?.text ?: "This draft no longer matches its call." }
        val deliveryFlow=store.outlets().firstOrNull { it.id==draft.outletId }?.let { JSONObject(it.json).optJSONObject("callFlow") }
        val deliveryProblem=runCatching { PresellDates.validate(deliveryFlow,draft.requestedDeliveryDate,now) }.exceptionOrNull()?.message
        val callProblem = ruleProblem?.takeIf {
            it == OrderDraftFailure.Code.CALL_ENDED.text || it == OrderDraftFailure.Code.CALL_NOT_OPEN.text
        }
        return listOf(
            OrderCheck("Call is open", callProblem),
            OrderCheck("Products are set up for this account", ruleProblem?.takeIf {
                it in setOf(OrderDraftFailure.Code.NO_CATALOG.text, OrderDraftFailure.Code.CATALOG_CHANGED.text,
                    OrderDraftFailure.Code.PRICES_CHANGED.text)
            }),
            OrderCheck("Whole quantities in each product's unit",
                if (draft.lines.isEmpty()) OrderDraftFailure.Code.EMPTY.text
                else if (draft.lines.size > OrderDraftRules.MAX_LINES || draft.lines.any { it.quantity !in 1..OrderDraftRules.MAX_QUANTITY }) OrderDraftFailure.Code.INVALID_QUANTITY.text
                else null),
            OrderCheck("Phone can record work",
                if (store.isHeld()) OrderDraftFailure.Code.HELD.text else null),
            OrderCheck("Not sent yet", if (draft.submittedRequestId != null) OrderDraftFailure.Code.SUBMITTED.text else null),
        ).let { list ->
            // Any other rule failure (forged association, etc.) still blocks submission visibly.
            if (ruleProblem != null && list.none { it.problem == ruleProblem }) list + OrderCheck("Order matches its call", ruleProblem)
            else list
        } + (if(draft.requestedDeliveryDate!=null || deliveryFlow?.getJSONObject("definition")?.optString("channelProfile")=="pre_sell") listOf(OrderCheck("Requested delivery day meets cutoff",deliveryProblem)) else emptyList()) + listOf(OrderCheck("Prices", null, blocking = false,
            note = if (draft.priceList == null) "Prices: set by the office" else "The office confirms these prices when the order arrives."),
            creditCheck(draft, store.accountSummary(draft.outletId), store.orderDrafts())) +
            (if(draft.schemesJson!=null) listOf(OrderCheck("Promotions",totals(draft,now).schemeProblem,
                note=if(totals(draft,now).approvalRequired) "Office discount approval is required; this phone does not authorize it." else "The office rechecks the governed promotion on receipt.")) else emptyList())
    }

    /** Outbox state of the draft's request (`pending`/`sending`/`done`/`review`) → what the person sees. */
    fun status(draft: OrderDraft, rows: List<Pair<IntentRow, String>>,
        decisions: Map<String, com.sunpride.field.ui.today.OrderDecision> = emptyMap()): OrderStatus {
        val id = draft.submittedRequestId ?: return if (rows.any {
                it.first.clientVisitId == draft.clientVisitId && it.first.kind == "visit.checkOut" &&
                    !com.sunpride.field.storage.OutboxState.refused(it.second)
            }) OrderStatus.NOT_SENT else OrderStatus.DRAFT
        val state = rows.firstOrNull { it.first.requestId == id }?.second
        // E2E-018: the office's decision wins once known (the order reached it, so the request was delivered).
        when (decisions[draft.draftId]?.status) {
            "office_review" -> return OrderStatus.OFFICE_REVIEW
            "rejected", "voided" -> return OrderStatus.REJECTED
            "approved", "posted", "fulfilled" -> return OrderStatus.APPROVED
        }
        return when (state) {
            "done" -> OrderStatus.RECEIVED
            "sending" -> OrderStatus.SENDING
            "pending", null -> OrderStatus.QUEUED
            else -> OrderStatus.NEEDS_REVIEW
        }
    }

    /** Build the queued request for [draft]: depends on the call's latest request, after its check-in. */
    fun intent(scope: StoreScope, draft: OrderDraft, previousRequestId: String, now: Long): IntentRow =
        VisitIntentFactory.create(scope, "visit.activity", draft.clientVisitId, draft.checkInRequestId,
            previousRequestId, null, draft.outletId, emptyList(), null, null, null, null, null, at = now,
            activity = activity(draft))
}

/**
 * Store-side guard run inside the enqueue transaction: an `order_intent` request must match an
 * unsent local draft of the same call exactly. A forged or duplicate order never reaches the outbox.
 */
object OrderQueueRules {
    suspend fun validate(store: FieldStore, intent: IntentRow) {
        if (intent.kind != "visit.activity") return
        val payload = runCatching { JSONObject(intent.serializedOperation).optJSONObject("payload") }.getOrNull() ?: return
        val activity = payload.optJSONObject("activity") ?: return
        if (activity.optString("kind") != OrderSubmission.KIND) return
        OrderSubmission.validateActivity(activity)
        val draft = store.orderDrafts().firstOrNull { it.draftId == activity.getString("clientOrderId") }
            ?: throw OrderDraftFailure(OrderDraftFailure.Code.CALL_NOT_OPEN)
        if (draft.submittedRequestId != null) throw OrderDraftFailure(OrderDraftFailure.Code.SUBMITTED)
        require(draft.clientVisitId == intent.clientVisitId &&
            payload.getString("visitId") == "@checkin:${draft.checkInRequestId}") { "Order does not match its call" }
        require(OrderSubmission.sameActivity(OrderSubmission.activity(draft), activity)) { "Order lines changed" }
        OrderDraftRules.validate(store, draft, null)
        if(draft.schemesJson!=null && OrderSubmission.totals(draft,payload.getLong("deviceTime")).schemeProblem!=null) throw OrderDraftFailure(OrderDraftFailure.Code.PRICES_CHANGED)
        val flow=store.outlets().firstOrNull { it.id==draft.outletId }?.let { JSONObject(it.json).optJSONObject("callFlow") }
        PresellDates.validate(flow,draft.requestedDeliveryDate,payload.getLong("deviceTime"))
    }

    /**
     * A draft is frozen only by its own request: [intent] must be the order_intent activity whose
     * clientOrderId is [draftId], or submitting order B with draft A would lock A while sending B.
     */
    fun requireIntentFor(draftId: String, intent: IntentRow) {
        val activity = runCatching {
            JSONObject(intent.serializedOperation).getJSONObject("payload").getJSONObject("activity")
        }.getOrNull()
        require(intent.kind == "visit.activity" && activity != null &&
            activity.optString("kind") == OrderSubmission.KIND &&
            activity.optString("clientOrderId") == draftId) { "Request is not this draft's order" }
    }
}

/** Shared by the live and test backends: queue [draftId] and mark it sent in one store transaction. */
suspend fun submitOrderDraftIn(store: FieldStore, scope: StoreScope, draftId: String, previousRequestId: String,
    now: Long): OrderDraft {
    val draft = store.orderDrafts().firstOrNull { it.draftId == draftId } ?: error("Unknown draft")
    if (draft.submittedRequestId != null) throw OrderDraftFailure(OrderDraftFailure.Code.SUBMITTED)
    val intent = OrderSubmission.intent(scope, draft, previousRequestId, now)
    store.submitOrderDraft(draftId, intent, now)
    return store.orderDrafts().first { it.draftId == draftId }
}
