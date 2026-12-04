package com.sunpride.van.ui

/**
 * SP-0278: the screen the person is on, as a route TEMPLATE for telemetry: no ids, no names, one stable word per screen.
 * Mirrors the `when` in [VanApp]: not started yet, set-new-password, sign-in, phone registration, then the signed-in pages.
 */
object TelemetryRoutes {
    enum class Phone { READY, CHECKING, REGISTER, REMOVED }

    fun of(page: Page, store: Boolean, initialized: Boolean, signedIn: Boolean, mustChangePassword: Boolean, phone: Phone,
           chatOpen: Boolean = false, pickingForSale: Boolean = false): String = when {
        !initialized -> "startup"
        signedIn && mustChangePassword -> "account/set_password"
        page == Page.PRINTER && (!signedIn || phone != Phone.READY) -> "more/printer"
        !signedIn -> "sign_in"
        phone == Phone.CHECKING -> "register/checking"
        phone == Phone.REMOVED -> "register/removed"
        phone != Phone.READY -> "register/phone_code"
        chatOpen && !store -> "more/messages"
        else -> page(page, store, pickingForSale)
    }

    fun page(page: Page, store: Boolean, pickingForSale: Boolean = false): String = when (page) {
        Page.HOME -> if (store) "till/home" else "today"
        Page.ACCEPT_LOAD -> "today/accept_load"
        Page.LOAD -> "today/load_check"
        Page.START -> "today/start_trip"
        Page.STOCK -> "stock"
        Page.STOCK_COUNT -> "stock/count"
        Page.CUSTOMERS -> "sell/customers"
        Page.WALK_IN -> "sell/customers/walk_in"
        Page.CUSTOMER -> "sell/customers/[id]"
        Page.PRINTER -> "more/printer"
        Page.PRODUCTS -> if (pickingForSale) "sell/products" else "stock/products"
        Page.CATALOGUE -> "stock/catalogue"
        Page.SALE -> "sell/cart"
        Page.CHECKOUT -> "sell/checkout"
        Page.SALE_DONE -> "sell/done"
        Page.RECEIPTS -> "receipts"
        Page.RETURN -> "sell/return"
        Page.RETURN_DONE -> "sell/return/done"
        Page.CASH -> "today/cash_count"
        Page.CLOSE_TRIP -> "today/close_trip"
        Page.SYNC -> "more/sync"
        Page.LOCATION_CONSENT -> "today/location_consent"
        Page.ACCOUNT -> "more/account"
        Page.CHANGE_PASSWORD -> "more/account/change_password"
        Page.ROUTE_OPS -> "today/route_ops"
        Page.STORE_OPEN -> "till/open"
        Page.STORE_CLOSE -> "till/close"
        Page.POS_MODE -> "more/pos_mode"
        Page.STORE_SALE -> "store/sell"
        Page.STORE_READS -> "till/readings"
        Page.STORE_RECEIPTS -> "store/sales"
        Page.STORE_STOCK -> "store/stock"
        Page.STORE_DEPOSIT -> "till/deposit"
        Page.STORE_CUSTOMERS -> "more/customers"
        Page.MORE -> "more"
    }
}
