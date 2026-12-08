package com.sunpride.field.ui.customers

import com.sunpride.field.census.CustomerCapture
import com.sunpride.field.census.CustomerDrafts
import com.sunpride.field.census.LocalCustomers
import com.sunpride.field.ui.mapping.MappingSave

/** Counts and lists share one scoped projection; searching never changes folder totals. */
enum class CustomerFolder(val label: String, val key: String) {
    WAITING("Waiting for Approval", "waiting"),
    DRAFTS("Drafts", "drafts"),
    APPROVED("Approved", "approved"),
    NOT_APPROVED("Not Approved", "not-approved");

    companion object {
        /** The three requested folders; rejected customers use a separate text action. */
        val primary = listOf(WAITING, DRAFTS, APPROVED)
    }
}

object CustomerFolders {
    data class Entry(val key: String, val folder: CustomerFolder, val name: String,
        val record: CustomerRecord? = null, val save: MappingSave? = null,
        val draft: CustomerDrafts.Entry? = null, val activeDraft: CustomerCapture.Draft? = null) {
        fun matches(query: String): Boolean {
            if (query.isBlank()) return true
            val text = listOfNotNull(name, save?.name, save?.owner, save?.barangay,
                draft?.draft?.form?.customerName, activeDraft?.form?.customerName).joinToString(" ")
            // Reuse the directory's accent-insensitive, multi-word and compact-code search rules.
            val searchable = record?.copy(name = text) ?: CustomerRecord(key, text)
            return CustomerDirectory.search(listOf(searchable), query).isNotEmpty()
        }
    }

    fun build(records: List<CustomerRecord>, saves: List<MappingSave>, drafts: CustomerDrafts): List<Entry> {
        val entries = mutableListOf<Entry>()
        val draftRoots = drafts.saved.mapNotNull { it.captureRequestId }.toSet()
        val draftIds = drafts.saved.flatMap { listOfNotNull(it.id, it.existingCustomerId) }.toSet()
        drafts.saved.forEach { entries += Entry("draft:${it.id}", CustomerFolder.DRAFTS, it.name, draft = it) }
        drafts.active?.takeIf { drafts.activeId == null && !it.isEmpty() }?.let {
            entries += Entry("draft:active", CustomerFolder.DRAFTS,
                CustomerCapture.storeName(it.form).ifBlank { "Unnamed customer" }, activeDraft = it)
        }
        val latest = saves.groupBy { it.captureRequestId ?: it.profileId ?: "${it.savedAt}:${it.name}" }
            .values.map { versions -> versions.maxWith(compareBy<MappingSave> { it.revision }.thenBy { it.savedAt }) }
        val claimed = mutableSetOf<String>()
        latest.sortedByDescending { it.savedAt }.forEach { save ->
            val record = records.firstOrNull { r ->
                (save.captureRequestId != null && LocalCustomers.requestId(r.outletId) == save.captureRequestId) ||
                    (save.profileId != null && (r.outletId == save.profileId || r.serverOutletId == save.profileId))
            }
            record?.let { claimed += it.outletId }
            if (save.captureRequestId in draftRoots || save.draftId in draftIds || save.profileId in draftIds) return@forEach
            // Refusal is never pending or approved. Refreshed lifecycle beats an older snapshot/completeness flag.
            val folder = when {
                save.accepted == false -> CustomerFolder.NOT_APPROVED
                save.customerState != null -> fromState(save.customerState)
                record?.customerState == "not_approved" -> CustomerFolder.NOT_APPROVED
                save.accepted == true -> CustomerFolder.APPROVED
                record?.customerState != null -> fromState(record.customerState)
                save.incomplete -> CustomerFolder.DRAFTS
                else -> CustomerFolder.WAITING
            } ?: return@forEach
            entries += Entry("save:${save.captureRequestId ?: save.profileId ?: "${save.savedAt}:${save.name}"}",
                folder, record?.name ?: save.name, record = record, save = save)
        }
        records.filterNot { it.outletId in claimed }.distinctBy { it.outletId }.forEach { record ->
            if (record.outletId in draftIds || record.serverOutletId in draftIds || LocalCustomers.requestId(record.outletId) in draftRoots)
                return@forEach
            val folder = if (record.customerState != null) fromState(record.customerState) else when {
                record.draft -> CustomerFolder.DRAFTS
                LocalCustomers.requestId(record.outletId) != null || record.outletCode?.startsWith("PROV-") == true -> CustomerFolder.WAITING
                else -> CustomerFolder.APPROVED
            }
            if (folder != null) entries += Entry("record:${record.outletId}", folder, record.name, record = record)
        }
        return entries
    }

    private fun fromState(state: String): CustomerFolder? = when (state) {
        "draft" -> CustomerFolder.DRAFTS
        "prospect" -> CustomerFolder.WAITING
        "active", "inactive" -> CustomerFolder.APPROVED
        "not_approved" -> CustomerFolder.NOT_APPROVED
        else -> null // Unknown future states must not be guessed to be approved.
    }

    fun list(entries: List<Entry>, folder: CustomerFolder, query: String = ""): List<Entry> =
        entries.filter { it.folder == folder && it.matches(query) }
}
