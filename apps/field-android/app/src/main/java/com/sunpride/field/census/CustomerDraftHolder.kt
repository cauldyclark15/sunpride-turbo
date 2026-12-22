package com.sunpride.field.census

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

/**
 * SP-0196: the open Add customer form, kept above the screen (one per signed-in session).
 *
 * The screen can be thrown away and rebuilt while the agent is working (opening the form again after Back, the app
 * re-keying its pages, a dialog or the camera). Its own `remember` state does not survive that, and the copy kept on the
 * phone is written in the background, so rebuilding from it could bring back an older copy: fields typed just before
 * (or the photo) disappeared. The screen now writes every change here at once and starts from here; the phone copy is
 * only needed after the app was closed.
 *
 * Phone writes are numbered when their snapshot is taken: a write that finishes after a newer one (or after the clear
 * done by Save or Discard) is skipped, so an older copy can never replace a newer one, whatever order they finish in.
 */
class CustomerDraftHolder {
    private val lock = Any()
    private var nextTicket = 0L
    private var written = 0L
    @Volatile var session = 0L
        private set

    /** The working form and explicitly saved drafts; persisted together in the existing encrypted phone row. */
    var customers by mutableStateOf(CustomerDrafts())
        private set
    /** Unfinished customers, including the automatically kept open form. Read by Home,
     * Customers and reminders from the same observable book, without polling/network. */
    val savedCount: Int get() = customers.toCompleteCount
    var openList: Boolean = false
    val draft: CustomerCapture.Draft? get() = customers.active
    fun restore(json: String?) { replace(CustomerDrafts.parse(json)) }
    fun replace(next: CustomerDrafts) { customers = next; loaded = true }
    /** True once this session's form state is known here (kept, saved or discarded): the phone copy is not re-read. */
    @Volatile var loaded: Boolean = false
        private set
    /** The "Customer saved" message while it is showing, so a rebuilt screen still shows it until OK. */
    var savedNotice: String? by mutableStateOf(null)

    fun keep(d: CustomerCapture.Draft) { customers = customers.keep(d); loaded = true }

    /** A delayed screen effect may have captured the holder before a newer local
     * keystroke was retained. Only the holder's current snapshot can hydrate inputs. */
    fun shouldRestore(captured: CustomerCapture.Draft?, source: CustomerCapture.Draft?): Boolean =
        draft === captured && captured != source

    /** A slow initial disk read must not replace a form already retained by another
     * screen in the same session. Call on the UI thread after the read finishes. */
    fun restoreIfUnloaded(json: String?): Boolean {
        if (loaded) return false
        restore(json)
        return true
    }

    /** Capture on the UI thread before dispatching IO. Background/leave checkpoints use
     * this immediately, not the typing debounce. The writer still checks authorization;
     * numbered writes prevent a late checkpoint from undoing Save, Discard or sign-out. */
    fun checkpoint(draft: CustomerCapture.Draft, write: (String?) -> Unit): () -> Boolean {
        keep(draft)
        val json = customers.json()
        val ticket = ticket()
        val currentSession = session
        return { persist(ticket) {
            check(session == currentSession) { "Session changed" }
            write(json)
        } }
    }

    /** Submitted or discarded: remove only the open draft, keeping the rest of the draft list. */
    fun clear() { replace(customers.clear()) }

    /** A number for a phone write, taken when its snapshot is taken. */
    fun ticket(): Long = synchronized(lock) { ++nextTicket }

    /** Runs [write] unless a newer snapshot was written already; false when skipped. Writes never overlap. */
    fun persist(ticket: Long, write: () -> Unit): Boolean = synchronized(lock) {
        if (ticket <= written) return false
        write()
        written = ticket
        true
    }

    /** Sign-out: nothing of this session carries over. */
    fun reset() = synchronized(lock) {
        written = ++nextTicket; session++
        customers = CustomerDrafts(); openList = false; loaded = false; savedNotice = null
    }
}
