package com.sunpride.field.ui.customers

import com.sunpride.field.ui.selectableRow
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import com.sunpride.field.ui.AddFab
import com.sunpride.field.ui.AddFabListPadding
import com.sunpride.field.ui.FilterPill
import com.sunpride.field.ui.ListRow
import com.sunpride.field.ui.LookCard
import com.sunpride.field.ui.SearchField
import com.sunpride.field.ui.mapping.MappingHome

@Composable
fun CustomerFoldersScreen(entries: List<CustomerFolders.Entry>, onSelect: (CustomerFolder) -> Unit,
    modifier: Modifier = Modifier, onAdd: (() -> Unit)? = null) {
    val counts = remember(entries) { entries.groupingBy { it.folder }.eachCount() }
    Box(modifier.fillMaxSize()) {
        LazyColumn(Modifier.fillMaxSize().testTag("customer-folders"),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 8.dp,
                bottom = if (onAdd != null) AddFabListPadding else 24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)) {
            item { Text("Choose a customer status", style = MaterialTheme.typography.bodyLarge) }
            items(CustomerFolder.primary, key = { it.key }) { folder ->
                LookCard {
                    val count = counts[folder] ?: 0
                    ListRow(folder.label, "$count ${if (count == 1) "customer" else "customers"}", "store",
                        Modifier.testTag("customer-folder-${folder.key}"), onClick = { onSelect(folder) })
                }
            }
            if ((counts[CustomerFolder.NOT_APPROVED] ?: 0) > 0) item(key = "not-approved") {
                androidx.compose.material3.TextButton(onClick = { onSelect(CustomerFolder.NOT_APPROVED) },
                    modifier = Modifier.testTag("customer-not-approved")) {
                    Text("Not Approved (${counts[CustomerFolder.NOT_APPROVED]})")
                }
            }
            item { Text("Customers available to you on this phone. Sync for the latest approval status.",
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        }
        if (onAdd != null) AddFab("Add customer", onAdd, tag = "customer-add-store-fab")
    }
}

@Composable
fun CustomerFolderListScreen(entries: List<CustomerFolders.Entry>, folder: CustomerFolder,
    onOpen: (CustomerFolders.Entry) -> Unit, modifier: Modifier = Modifier,
    onAdd: ((String) -> Unit)? = null, mapping: Boolean = false, offline: Boolean = false,
    now: Long = System.currentTimeMillis()) {
    var query by rememberSaveable(folder) { mutableStateOf("") }
    var onlyToday by rememberSaveable(folder) { mutableStateOf(false) }
    val all = remember(entries, folder) { entries.filter { it.folder == folder } }
    val found = remember(all, query) { all.filter { it.matches(query) } }
    val todayCount = remember(all, mapping) { if (mapping) 0 else all.count { it.record?.today != null } }
    val results = if (onlyToday && !mapping) found.filter { it.record?.today != null } else found
    val selection = com.sunpride.field.ui.rememberSelection<String>()
    Box(modifier.fillMaxSize()) {
        LazyColumn(Modifier.fillMaxSize().testTag("customer-list"),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 4.dp,
                bottom = if (onAdd != null) AddFabListPadding else 24.dp)) {
            item(key = "search") {
                if (selection.active) com.sunpride.field.ui.SelectBar(selection.count, emptyList(), onClear = selection::clear)
                else SearchField(query, { query = it.take(80) }, "Search name, code or address",
                    Modifier.padding(bottom = 8.dp).testTag("customer-search"),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search))
            }
            if (folder == CustomerFolder.APPROVED && todayCount > 0) item(key = "filters") {
                Row(Modifier.padding(bottom = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterPill("All", !onlyToday, { onlyToday = false }, count = all.size)
                    FilterPill("On today's route", onlyToday, { onlyToday = true }, count = todayCount)
                }
            }
            item(key = "count") {
                Text(listOfNotNull(if (query.isBlank() && !onlyToday) "${all.size} customers" else "${results.size} of ${all.size} customers",
                    "Saved on this phone".takeIf { offline }).joinToString(" · "),
                    Modifier.padding(start = 4.dp, bottom = 8.dp).testTag("customer-count"),
                    style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            if (results.isEmpty()) item(key = "empty") {
                Column(Modifier.fillMaxWidth().padding(4.dp)) {
                    Text(if (all.isEmpty()) when (folder) {
                        CustomerFolder.WAITING -> "No customers waiting for approval."
                        CustomerFolder.DRAFTS -> "No customer drafts yet."
                        CustomerFolder.APPROVED -> "No approved customers on this phone yet."
                        CustomerFolder.NOT_APPROVED -> "No customers marked Not Approved."
                    } else if (query.isNotBlank()) "No customer matches \"${query.trim()}\"."
                    else "No customers on today's route. Choose All.", Modifier.testTag("customer-folder-empty"))
                    if (onAdd != null && query.isNotBlank()) com.sunpride.field.ui.TonalButton("Add customer",
                        { onAdd(query.trim()) }, Modifier.fillMaxWidth().padding(top = 8.dp).testTag("customer-add-store"))
                }
            }
            items(results, key = { it.key }) { entry ->
                if (entry.folder == CustomerFolder.APPROVED && entry.record != null) {
                    StoreRow(entry.record, now, entry.record.outletId in selection,
                        Modifier.selectableRow(selection, entry.record.outletId) { onOpen(entry) }, mapping)
                } else {
                    val meta = when (entry.folder) {
                        CustomerFolder.DRAFTS -> "Draft · Continue customer details"
                        CustomerFolder.APPROVED -> "Approved"
                        CustomerFolder.NOT_APPROVED -> "Not Approved"
                        CustomerFolder.WAITING -> entry.save?.let(MappingHome::waitingLabel) ?: "Waiting for approval"
                    }
                    // Unsent captures without a downloaded record cannot open a made-up customer ID.
                    val canOpen = entry.draft != null || entry.activeDraft != null || entry.record != null || entry.save?.profileId != null
                    LookCard(Modifier.padding(bottom = 8.dp)) {
                        ListRow(entry.name, meta, "store", Modifier.testTag(when (entry.folder) {
                            CustomerFolder.WAITING -> "customer-waiting"
                            CustomerFolder.DRAFTS -> "customer-draft-result"
                            CustomerFolder.APPROVED -> "customer-approved-result"
                            CustomerFolder.NOT_APPROVED -> "customer-not-approved-result"
                        }), onClick = if (canOpen) ({ onOpen(entry) }) else null)
                    }
                }
            }
        }
        if (onAdd != null) AddFab("Add customer", { onAdd("") }, tag = "customer-add-store-fab")
    }
}
