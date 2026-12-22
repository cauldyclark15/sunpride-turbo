package com.sunpride.field.ui.mapping

import com.sunpride.field.census.CensusRules
import com.sunpride.field.census.CustomerCapture
import com.sunpride.field.storage.FieldStore
import com.sunpride.field.storage.IntentRow
import com.sunpride.field.storage.OutboxRow
import com.sunpride.field.storage.OutboxState
import com.sunpride.field.ui.customers.SubmittedCustomerProfiles
import kotlinx.coroutines.CancellationException
import org.json.JSONObject

/** Approval decisions share the existing encrypted cache with Saved customers and Edit store. */
object MappingSaves {
    private const val DECISIONS = "local.storechanges"
    private const val GEOGRAPHY = "local.geography"

    // A newer read or an ended session retires this work; it is not an app failure.
    private fun requireCurrent(current: () -> Boolean) {
        if (!current()) throw CancellationException("Customer refresh superseded")
    }

    suspend fun decisions(store: FieldStore, current: () -> Boolean, fetch: (() -> JSONObject)? = null): JSONObject? {
        requireCurrent(current)
        val live = try { fetch?.invoke()?.toString() }
        catch (e: CancellationException) { throw e }
        catch (_: Exception) { null }
        requireCurrent(current)
        if (live != null) store.putLocalCache(DECISIONS, "decisions", live, System.currentTimeMillis(), "decisions")
        val text = live ?: store.localCache(DECISIONS, "decisions")?.takeUnless { it.tombstone }?.json
        requireCurrent(current)
        return text?.let { runCatching { JSONObject(it) }.getOrNull() }
    }

    /** Display reads use the encrypted copy; callers may refresh it independently in the background. */
    suspend fun load(store: FieldStore, current: () -> Boolean, fetch: (() -> JSONObject)? = null): List<MappingSave> {
        requireCurrent(current)
        val rows = store.history().filter { it.first.kind == CensusRules.KIND }.mapNotNull { (intent, outbox) ->
            val p = runCatching { JSONObject(intent.serializedOperation).getJSONObject("payload") }.getOrNull() ?: return@mapNotNull null
            if (CensusRules.isChange(p)) return@mapNotNull null
            Triple(p, outbox, intent)
        }
        // Only acknowledged captures can have an office decision. Keep unsent work entirely local.
        val response = if (rows.none { it.second.state == "done" }) null else decisions(store, current, fetch)
        val decided = CensusRules.customerDecisions(response)
        val lifecycle = response?.optJSONArray("customerStates")?.let { a -> (0 until a.length()).associate { i ->
            val state = a.getJSONObject(i); state.getString("captureId") to state.getString("customerState")
        } }.orEmpty()
        // An immutable outbox row is a save revision, not another customer. Keep the
        // latest revision's details and send state without changing any stored operation.
        val latest = rows.groupBy { (p, _, intent) ->
            p.optString("customerCaptureRequestId").ifBlank {
                p.optString("customerDraftId").ifBlank { intent.requestId }
            }
        }.values.map { versions ->
            versions.maxWith(compareBy<Triple<JSONObject, OutboxRow, IntentRow>> {
                it.first.optInt("draftRevision")
            }.thenBy { it.third.createdAt })
        }
        val newest = latest.sortedByDescending { it.third.createdAt }.take(5).map { it.first }.toSet()
        val barangays = HashMap<String, Map<String, String>>()
        suspend fun barangay(customer: JSONObject?): String? {
            val province = customer?.optString("provinceCode")?.takeIf { it.isNotBlank() } ?: return null
            val code = customer.optString("barangayCode").takeIf { it.isNotBlank() } ?: return null
            val names = barangays.getOrPut(province) {
                store.localCache(GEOGRAPHY, "brgy:$province")?.takeUnless { it.tombstone }?.json?.let { text ->
                    runCatching { CustomerCapture.Geography.barangays(JSONObject(text)) }.getOrNull()
                }.orEmpty().associate { it.code to it.name }
            }
            return names[code]
        }
        val completionStates = store.localCache("local.customerdraft", "states")?.takeUnless { it.tombstone }?.json
            ?.let { org.json.JSONArray(it) }
        val completion = (0 until (completionStates?.length() ?: 0)).map { completionStates!!.getJSONObject(it) }.associateBy { it.optString("draftId") }
        val saves = latest.map { (p, outbox, intent) ->
            val root = p.optString("customerCaptureRequestId").ifBlank { intent.requestId }
            val profileId = SubmittedCustomerProfiles.profileId(store, root, outbox.state)
            val draftId = p.optString("customerDraftId").takeIf { it.isNotBlank() }
            val revision = p.optInt("draftRevision")
            val checked = draftId?.let { completion[it] }?.takeIf { outbox.state == "done" && it.optInt("revision") == revision }
            val incomplete = checked?.let { !it.optBoolean("approvalRequested", it.optString("completeness") == "complete") }
                ?: p.optBoolean("draftIncomplete", false)
            val (name, owner) = CustomerCapture.savedNames(p)
            MappingSave(name, if (p in newest) barangay(p.optJSONObject("customer")) else null,
                sent = outbox.state == "done" || OutboxState.refused(outbox.state), savedAt = intent.createdAt,
                owner = owner, accepted = (decided[p.optString("captureId")] ?: decided[root])?.accepted, profileId = profileId,
                captureRequestId = root, draftId = draftId, incomplete = incomplete, revision = revision,
                customerState = lifecycle[p.optString("captureId")] ?: lifecycle[root] ?: "draft".takeIf {
                    p.has("location") && p.isNull("location") && decided[p.optString("captureId")] == null && decided[root] == null
                })
        }
        requireCurrent(current)
        return saves
    }
}
