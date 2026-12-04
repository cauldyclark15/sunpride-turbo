package com.sunpride.van.telemetry

/**
 * SP-0278: the fixed vocabulary of this app's telemetry. Form and process ids are stable names, never user text.
 * The required field NAMES decide `missing_required` when a form is left unfinished; they are the normalized test tags of the
 * text fields (see [FieldNames]) and never values.
 */
object TelemetryIds {
    /** form id -> the field names a person must fill before it can be sent. */
    val FORMS: Map<String, List<String>> = linkedMapOf(
        // sign in, registration, account
        "sign_in" to listOf("email", "password"),
        "set_password" to listOf("new_password", "confirm_password"),
        "change_password" to listOf("current_password", "new_password", "confirm_password"),
        "crew_switch" to emptyList(),
        "location_consent" to emptyList(),
        // selling
        "sale" to listOf("customer", "items"),
        "sale_discount" to listOf("discount_reason"),
        "sale_price_override" to listOf("price_override_reason"),
        "sale_discount_claim" to listOf("claim_name", "claim_id"),
        "hold_cart" to emptyList(),
        "store_sale" to emptyList(),
        "walk_in_customer" to listOf("walk_in_name", "walk_in_reason"),
        "collection" to listOf("collection_amount"),
        "call_record" to emptyList(),
        "delivery_confirm" to listOf("delivery_receiver"),
        // receipts, voids, refunds, returns, bad orders
        "receipt_reprint" to emptyList(),
        "sale_void" to emptyList(),
        "refund" to emptyList(),
        "store_refund" to emptyList(),
        "return" to listOf("items"),
        "damage_report" to listOf("damage_quantity"),
        // stock load and count
        "load_accept" to emptyList(),
        "load_check" to emptyList(),
        "stock_count" to emptyList(),
        "store_stock" to emptyList(),
        "route_ops" to emptyList(),
        // cash close, remit, close day
        "start_trip" to emptyList(),
        "cash_count" to emptyList(),
        "close_trip" to emptyList(),
        "till_open" to listOf("store_float_amount"),
        "till_close" to listOf("store_count"),
        "till_cash_movement" to listOf("cash_amount"),
        "till_deposit" to listOf("store_deposit_amount"),
        "till_z_reading" to emptyList(),
        "pos_mode_switch" to listOf("pos_mode_pin"),
        "store_customer" to listOf("store_customer_phone"),
    )

    /** process id -> what it covers. */
    val PROCESSES: Map<String, String> = linkedMapOf(
        "sale" to "a van or store sale, from the cart to the saved receipt",
        "receipt_print" to "printing, reprinting or skipping a receipt or refund slip",
        "return" to "a customer return or refund",
        "load" to "accepting and checking the truck load",
        "close_day" to "cash count, stock count and closing the trip or the till",
        "sync" to "sending saved work to the office",
        "sign_in" to "signing in",
        "register" to "registering this phone with the office",
        "app_update" to "the app being updated",
    )

    const val STARTED = "started"
    const val COMPLETED = "completed"
    const val FAILED = "failed"
    const val ABANDONED = "abandoned"
}

/** `form_submit.result` values from the contract. */
object FormResult {
    const val SUCCESS = "success"
    const val VALIDATION_FAILED = "validation_failed"
    const val SERVER_REJECTED = "server_rejected"
    const val QUEUED_OFFLINE = "queued_offline"
    const val ERROR = "error"
}

/** `form_abandon.reason` values from the contract. */
object AbandonReason {
    const val NAVIGATE = "navigate"
    const val BACK = "back"
    const val BACKGROUND = "background"
    const val SESSION_END = "session_end"
    const val SAVED_DRAFT = "saved_draft"
}
