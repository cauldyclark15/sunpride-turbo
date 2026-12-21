package com.sunpride.field.sync

import com.sunpride.field.auth.AuthFailure
import com.sunpride.field.ui.TodayData
import com.sunpride.field.ui.syncstatus.SyncFeedback
import com.sunpride.field.ui.syncstatus.SyncStatus
import com.sunpride.field.sync.work.SyncWork
import org.junit.Assert.*
import org.junit.Test

class SyncRetryTest {
    @Test fun onlyMissingRepliesWaitForSignalNotRefusalsOrUnreadableData() {
        assertTrue(SyncRetry.waitingForSignal(java.io.IOException("no reply")))
        assertTrue(SyncRetry.waitingForSignal(AuthFailure(AuthFailure.Kind.OFFLINE)))
        for (kind in BootstrapFailure.Kind.entries)
            assertEquals(kind.name, kind == BootstrapFailure.Kind.OFFLINE, SyncRetry.waitingForSignal(BootstrapFailure(kind)))
        assertFalse(SyncRetry.waitingForSignal(IllegalStateException("private details")))
        assertFalse(SyncRetry.waitingForSignal(kotlinx.coroutines.CancellationException("stopped")))
        assertFalse(SyncRetry.waitingForSignal(null))
    }

    @Test fun emptyDownloadRetriesOnFirstWakeupAndAfterProcessRestart() {
        for (health in listOf("retry_pending", "never_synced")) {
            val status = SyncStatus(health = health)
            assertTrue(SyncWork.shouldRun(status))
            for (attempt in 0..3) assertTrue(SyncWork.shouldStart(status, refresh = false, attempt = attempt))
        }
        assertFalse(SyncWork.shouldRun(SyncStatus(health = "synced")))
        assertFalse(SyncWork.shouldRun(SyncStatus(health = "held_for_review")))
        assertFalse(SyncWork.shouldRun(SyncStatus(queued = 1, held = 1, health = "retry_pending",
            heldReasons = listOf(SyncStatus.HELD_EARLIER))))
    }

    @Test fun pendingSendPromisesAutomaticRetryNeverSuccessAndClearsOnlyWhenFinished() {
        for (status in listOf(SyncStatus(), SyncStatus(health = "retry_pending"), SyncStatus(health = "held_for_review"))) {
            val data = TodayData(sendPending = true, syncStatus = status)
            assertEquals(SyncFeedback.SEND_PENDING, SyncFeedback.result(data))
            assertEquals(SyncFeedback.UPDATE, SyncFeedback.result(data.copy(updateRequired = true)))
        }
        assertEquals(SyncFeedback.SEND_PENDING, SyncFeedback.shown(SyncFeedback.SEND_PENDING, SyncStatus(health = "retry_pending")))
        assertEquals(SyncFeedback.SEND_PENDING, SyncFeedback.shown(SyncFeedback.SEND_PENDING, SyncStatus(health = "synced", queued = 1)))
        assertNull(SyncFeedback.shown(SyncFeedback.SEND_PENDING, SyncStatus(health = "synced")))
        assertEquals(SyncFeedback.UNAVAILABLE, SyncFeedback.result(TodayData(warning = "Phone removed")))
    }
}
