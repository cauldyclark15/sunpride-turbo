package com.sunpride.field.sync

import com.sunpride.field.ui.TodayData
import com.sunpride.field.ui.syncstatus.SyncFeedback
import com.sunpride.field.ui.syncstatus.SyncStatus
import org.junit.Assert.*
import org.junit.Test

class SyncRefreshTest {
    @Test fun onlyAnExplicitRefreshControlIsPending() {
        for (kind in BootstrapFailure.Kind.entries)
            assertEquals(kind.name, kind == BootstrapFailure.Kind.RESTART, SyncRefresh.pending(BootstrapFailure(kind)))
        assertFalse(SyncRefresh.pending(IllegalStateException("RESTART")))
        assertFalse(SyncRefresh.pending(kotlinx.coroutines.CancellationException("stopped")))
        for (reason in listOf("cursor_invalid", "invalid_cursor", "cursor_expired", "scope_changed", "snapshot_changed", "rebootstrap_required")) {
            assertTrue(SyncRefresh.requested(409, reason))
            assertFalse(SyncRefresh.requested(503, reason))
        }
        for (reason in listOf(null, "idempotency_conflict", "device_revoked", "unauthorized", "future_conflict"))
            assertFalse(SyncRefresh.requested(409, reason))
    }

    @Test fun delayedRecoveryCanRunForAHeldOrEmptyOutboxButNeverEarlierWork() {
        assertEquals(30L, SyncRefresh.DELAY_SECONDS)
        assertTrue(SyncRefresh.shouldRun(SyncStatus(health = "never_synced")))
        assertTrue(SyncRefresh.shouldRun(SyncStatus(health = "held_for_review")))
        assertTrue(SyncRefresh.shouldRun(SyncStatus(held = 1, health = "held_for_review", heldReasons = listOf(SyncStatus.HELD_ACCESS))))
        assertFalse(SyncRefresh.shouldRun(SyncStatus(held = 1, health = "held_for_review", heldReasons = listOf(SyncStatus.HELD_EARLIER))))
        assertFalse(SyncRefresh.shouldRun(SyncStatus(health = "synced")))
        assertTrue(SyncRefresh.shouldRun(SyncStatus(queued = 1, health = "synced")))
    }

    @Test fun anOrdinaryWorkersRetryCanRefreshAfterItsLastRowWasSent() {
        val emptyHeld = SyncStatus(health = "held_for_review")
        assertFalse(com.sunpride.field.sync.work.SyncWork.shouldStart(emptyHeld, refresh = false, attempt = 0))
        assertTrue(com.sunpride.field.sync.work.SyncWork.shouldStart(emptyHeld, refresh = false, attempt = 1))
        assertTrue(com.sunpride.field.sync.work.SyncWork.shouldStart(emptyHeld, refresh = true, attempt = 0))
        val earlier = emptyHeld.copy(held = 1, heldReasons = listOf(SyncStatus.HELD_EARLIER))
        assertFalse(com.sunpride.field.sync.work.SyncWork.shouldStart(earlier, refresh = true, attempt = 1))
    }

    @Test fun backgroundRefreshStopsAfterThreeAttemptsRatherThanSpinning() {
        assertEquals(listOf(true, true, false, false), (0..3).map(SyncRefresh::retry))
    }

    @Test fun unfinishedRefreshNeverClaimsThePhoneIsUpToDate() {
        for (status in listOf(SyncStatus(), SyncStatus(health = "held_for_review"), SyncStatus(health = "synced", lastSuccess = 1))) {
            val pending = TodayData(refreshPending = true, syncStatus = status)
            assertEquals(SyncFeedback.REFRESHING, SyncFeedback.result(pending))
            assertEquals(SyncFeedback.UPDATE, SyncFeedback.result(pending.copy(updateRequired = true)))
        }
        assertEquals(SyncFeedback.UNAVAILABLE, SyncFeedback.result(TodayData(warning = "Phone removed")))
        assertEquals(SyncFeedback.UNAVAILABLE, SyncFeedback.result(TodayData(warning = "Sign in again")))
    }

    @Test fun successfulBackgroundRecoveryRetiresTheEarlierRefreshMessage() {
        assertEquals(SyncFeedback.REFRESHING,
            SyncFeedback.shown(SyncFeedback.REFRESHING, SyncStatus(health = "held_for_review")))
        assertNull(SyncFeedback.shown(SyncFeedback.REFRESHING, SyncStatus(health = "synced")))
    }
}
