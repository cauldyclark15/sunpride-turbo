package com.sunpride.field.sync

import com.sunpride.field.storage.FieldStore
import com.sunpride.field.storage.StoreScope
import com.sunpride.field.telemetry.SyncPullRecovery

/** One foreground/background sync: renew the verified download when needed, then send saved work.
 * SP-0198: a fresh download is not a substitute for flushing the outbox in this same attempt.
 * Only the bootstrap's verified swap may release held work; a different scope never adopts it.
 */
class FieldSyncSession(
    private val subject: String,
    private val deviceId: String,
    private val stores: (StoreScope) -> FieldStore,
    private val bootstrap: () -> String,
    private val gateway: SignedVisitGateway,
    private val afterSync: suspend (FieldStore) -> Unit = {},
    private val onWaiting: (SyncRetry.Waiting) -> Unit = {},
) {
    suspend fun sync(cached: StoreScope?): StoreScope = SyncPullRecovery.track { recovery ->
        require(cached == null || cached.account == subject && cached.deviceId == deviceId)
        val reusable = cached?.let { scope ->
            val store = stores(scope)
            try { store.workforceSnapshotCurrent() && store.cursor() != null }
            finally { store.close() }
        } == true
        fun download() = StoreScope(subject, deviceId, bootstrap())
        var current = if (reusable) checkNotNull(cached) else try { download() }
        catch (e: BootstrapFailure) {
            // A stale/older snapshot can require a fresh download before VisitSync starts.
            // Clear its cursor too: delayed recovery must not reuse unverified authority.
            if (SyncRefresh.pending(e) && cached != null) {
                val previous = stores(cached)
                try { previous.holdForReview() } finally { previous.close() }
            }
            throw e
        }
        val active = current
        val store = stores(active)
        try {
            val attempt = VisitSync(gateway, store, active, bootstrap = { current = download() })
            val ran = attempt.sync()
            if (!ran) onWaiting(SyncRetry.Waiting.IN_PROGRESS)
            else if (SyncRetry.waitingForSignal(attempt.lastFailure)) onWaiting(SyncRetry.Waiting.SIGNAL)
            afterSync(store)
            // SP-0282: do not hide the refusal just because VisitSync returned (it also returns on retry/hold).
            // A different scope must not certify the earlier partition's recovery.
            if (ran && attempt.lastFailure == null && current == active && store.syncHealth() == "synced" && store.cursor() != null)
                recovery.recovered()
        } finally { store.close() }
        current
    }
}
