package com.sunpride.field.ui.syncstatus

import com.sunpride.field.ui.TodayData

/** SP-0198: feedback for a Sync now attempt, separate from the three simple saved-work labels. */
object SyncFeedback {
    const val RUNNING = "Sending…"
    const val UPDATED = "Up to date"
    const val WAITING = "Saved here · waiting to send"
    const val UNAVAILABLE = "Couldn't send. Tap Send now to retry."
    const val UPDATE = "App too old. Tap Update, then Send now."
    const val REFRESHING = "Still downloading. Tap Send now shortly."
    const val SEND_PENDING = "Saved here. Will try sending again automatically."

    /** The last Sync now result, unless the phone state since makes it untrue (offline or work waiting). */
    fun shown(message: String?, status: SyncStatus): String? =
        if (message == UPDATED && (status.offline || !status.nothingWaiting) ||
            message in setOf(REFRESHING, SEND_PENDING) && status.health == "synced" && status.nothingWaiting) null else message

    /** Fixed copy only: never show a raw transport exception or a server-supplied warning. */
    fun result(data: TodayData, sellFailed: Boolean = false): String = when {
        data.updateRequired -> UPDATE
        data.refreshPending -> REFRESHING
        data.sendPending -> SEND_PENDING
        data.warning != null || data.lastSynced == null || data.syncStatus.health != "synced" -> UNAVAILABLE
        sellFailed || data.syncStatus.waiting > 0 || data.stale -> WAITING
        else -> UPDATED
    }
}
