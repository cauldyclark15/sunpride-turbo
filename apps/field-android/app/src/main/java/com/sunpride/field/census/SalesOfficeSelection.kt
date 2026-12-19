package com.sunpride.field.census

/** SP-0315: a missing Sales Office is an unchosen answer, not a reason to invent an office
 * or waive the client's completion rule. Only show offices under a known Sales Organization. */
internal object SalesOfficeSelection {
    data class State(val options: List<CustomerCapture.Option>, val selected: CustomerCapture.Option?, val guidance: String)

    fun state(setup: CustomerCapture.Setup?, form: CustomerCapture.Form): State {
        val org = setup?.options("sales_organization")?.firstOrNull { it.code == form.salesOrgCode }
        val options = if (org == null) emptyList() else
            CustomerCapture.refOptions(setup?.options("sales_office", org.code).orEmpty())
        val value = form.detail("salesOfficeCode").trim()
        val selected = options.firstOrNull { it.code == value }
        val guidance = when {
            org == null -> "Choose Sales Organization first."
            options.isEmpty() -> "List missing. Connect, then reopen Add customer."
            value.isNotEmpty() && selected == null -> "Office changed. Tap a listed office."
            selected == null -> "Tap a sales office."
            else -> "${selected.label}"
        }
        return State(options, selected, guidance)
    }

    fun search(options: List<CustomerCapture.Option>, query: String): List<CustomerCapture.Option> =
        options.filter { pickerMatches(it.label, query) }
}
