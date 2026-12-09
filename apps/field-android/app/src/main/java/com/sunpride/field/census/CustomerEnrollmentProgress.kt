package com.sunpride.field.census

import com.sunpride.field.telemetry.Telemetry
import org.json.JSONObject

/** SP-0324: every enrollment step uses the persisted draft identity, not the current
 * app session or a revision's capture id. Telemetry hashes that identity before recording it.
 * Saving is still a start, never a completion; call these only after the phone write succeeds. */
internal object CustomerEnrollmentProgress {
    data class Event(val step: String, val status: String, val ref: String, val errorCode: String? = null) {
        fun record() = Telemetry.process("customer_enrollment", step, status, ref = ref, errorCode = errorCode)
    }

    /** Explicit Save as draft, browsing Drafts while editing, or discarding the open form.
     * Merely viewing the list must not start another enrollment. Automatic checkpoints
     * keep their existing form telemetry and do not manufacture explicit saves. */
    fun stored(before: CustomerDrafts, after: CustomerDrafts): Event? {
        val id = before.activeId
        if (id != null && after.saved.none { it.id == id }) return Event("discard", "abandoned", id)
        val saved = if (id != null) after.saved.firstOrNull { it.id == id }
            else after.saved.firstOrNull { next -> before.saved.none { it.id == next.id } }
        return saved?.let { Event("draft_saved", "started", it.id) }
    }

    /** CustomerDrafts.queued has already attached the immutable draft id and revision.
     * A no-location capture stays editable in Drafts, not submitted for approval. */
    fun queued(payload: JSONObject): Event = Event(
        if (payload.getBoolean("draftIncomplete")) "draft_saved" else "submit",
        if (payload.getBoolean("draftIncomplete")) "started" else "completed",
        payload.getString("customerDraftId"),
    )

    fun failed(payload: JSONObject, errorCode: String): Event =
        Event("submit", "failed", payload.getString("customerDraftId"), errorCode)
}
