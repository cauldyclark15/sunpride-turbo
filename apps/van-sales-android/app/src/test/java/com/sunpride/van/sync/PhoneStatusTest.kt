package com.sunpride.van.sync

import com.sunpride.van.data.SyncStatus
import java.io.File
import org.junit.Assert.*
import org.junit.Test

/** SP-0249: office telemetry uses the same retained-work count as the phone's sync status. */
class PhoneStatusTest {
    @Test fun parkedWorkCountsOnceAndOfficeReceivedWorkIsNotUnsent() {
        val status = SyncStatus(queued = 2, sending = 1, held = 3, phoneOnly = 4,
            savedSales = 2, savedReturns = 1, review = 5, received = 6, sapPending = 7)
        assertEquals(status.queued + status.sending + status.held + status.phoneOnly, SyncHealth.waiting(status))
        assertEquals(4, SyncHealth.waiting(SyncStatus(phoneOnly = 4, savedSales = 2, savedReturns = 1)))
        assertEquals(0, SyncHealth.waiting(SyncStatus(review = 5, received = 6, sapPending = 7)))
    }

    @Test fun officeCheckReportsTheCanonicalCountNotAnIncompleteSubtotal() {
        // Production wiring only: no Android repository or installed phone is simulated by this assertion.
        val source = File("src/main/java/com/sunpride/van/data/VanRepository.kt").readText()
        val count = source.substringAfter("return auth.phoneCommands(").substringBefore(") { kind ->")
        assertTrue("Office checks must include retained phone-only work", count.contains("SyncHealth.waiting(it)"))
    }
}
