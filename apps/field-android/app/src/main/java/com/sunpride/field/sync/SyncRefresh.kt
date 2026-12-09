package com.sunpride.field.sync

import com.sunpride.field.ui.syncstatus.SyncStatus

/** SP-0322: repeated verified-download requests are unfinished work, not a broken Home screen.
 * Keep the partition held and retry later with fresh proof; never claim that it synced. */
object SyncRefresh {
    const val DELAY_SECONDS = 30L
    private const val MAX_BACKGROUND_ATTEMPTS = 3
    private val reasons = setOf("rebootstrap_required", "invalid_cursor", "cursor_invalid",
        "cursor_expired", "scope_changed", "snapshot_changed")

    // Unknown conflicts and malformed responses must not become quiet refresh requests.
    fun requested(status: Int, reason: String?) = status == 409 && reason in reasons
    fun pending(error: Exception) = error is BootstrapFailure && error.kind == BootstrapFailure.Kind.RESTART
    fun retry(attempt: Int) = attempt < MAX_BACKGROUND_ATTEMPTS - 1
    fun shouldRun(status: SyncStatus) = SyncStatus.HELD_EARLIER !in status.heldReasons &&
        (status.health != "synced" || status.pending)
}
