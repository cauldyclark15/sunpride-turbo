package com.sunpride.field.census

import com.sunpride.field.ui.customers.CustomerRecord

/** One enrollment can have a phone reference, an original capture and a customer ID.
 * Exclude only these identities when completing that draft, never its name or phone. */
data class CustomerDuplicateIdentity(val captureId: String? = null, val outletIds: Set<String> = emptySet()) {
    fun matches(id: String): Boolean = id in outletIds || captureId != null &&
        (id == captureId || LocalCustomers.requestId(id) == captureId)

    companion object {
        fun forDraft(entry: CustomerDrafts.Entry?, stores: List<CustomerRecord>): CustomerDuplicateIdentity {
            if (entry == null) return CustomerDuplicateIdentity()
            val root = entry.captureRequestId
            val own = stores.filter { store ->
                root != null && LocalCustomers.requestId(store.outletId) == root ||
                    entry.existingCustomerId != null &&
                    (store.outletId == entry.existingCustomerId || store.serverOutletId == entry.existingCustomerId)
            }
            return CustomerDuplicateIdentity(root, (listOfNotNull(entry.existingCustomerId) +
                own.flatMap { listOfNotNull(it.outletId, it.serverOutletId) }).toSet())
        }
    }
}
