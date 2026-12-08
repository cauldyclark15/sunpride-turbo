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
            org == null -> "Choose Sales Organization from the list first. You can Save as draft and finish later."
            options.isEmpty() -> "No sales offices are saved for ${CustomerMaster.optionLabel(org)}. Connect to the internet and reopen Add customer to download the list, or Save as draft for later."
            value.isNotEmpty() && selected == null -> "Your saved answer is kept, but is not in this Sales Organization's list. Choose a Sales Office below before submitting, or Save as draft for later."
            selected == null -> "Choose the office for this customer. Search by office name or code, then tap a result to select it. Save as draft if you need to finish later."
            else -> "Selected: ${selected.label}. Changing Sales Organization clears Sales Office; choose it again before submitting."
        }
        return State(options, selected, guidance)
    }

    fun search(options: List<CustomerCapture.Option>, query: String): List<CustomerCapture.Option> =
        options.filter { pickerMatches(it.label, query) }
}
