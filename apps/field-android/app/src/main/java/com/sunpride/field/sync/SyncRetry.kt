package com.sunpride.field.sync

import com.sunpride.field.auth.AuthFailure
import com.sunpride.field.ui.syncstatus.SyncStatus
import java.io.IOException

/** A lost reply leaves delivery uncertain, not refused. Keep its saved bytes and retry with fresh proof. */
object SyncRetry {
    enum class Waiting(val code: String) { SIGNAL("offline"), IN_PROGRESS("sync_in_progress") }

    fun waitingForSignal(error: Exception?): Boolean = error is IOException ||
        error is BootstrapFailure && error.kind == BootstrapFailure.Kind.OFFLINE ||
        error is AuthFailure && error.kind == AuthFailure.Kind.OFFLINE

    /** A download can be unfinished even when the last upload was acknowledged (or none was queued). */
    fun shouldRun(status: SyncStatus): Boolean = SyncStatus.HELD_EARLIER !in status.heldReasons &&
        (status.queued + status.sending > 0 || status.held > 0 ||
            status.health in setOf("retry_pending", "never_synced"))
}
