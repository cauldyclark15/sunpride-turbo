package com.sunpride.field.sell.storage

import org.junit.Assert.*
import org.junit.Test

class OfflineGrantTest {
    @Test fun downloadedGrantHasNoTimeLimitButExplicitHoldsStillStopIt() {
        val grant = SyncMetaRow("v2|sample", "sample-device", cursor = "cursor", scopeFingerprint = "scope",
            authorizationEpoch = "epoch", leaseExpiresAt = 1000, cacheExpiresAt = 1000)
        for (at in listOf(999L, 1000L, 45L * 24 * 3_600_000, Long.MAX_VALUE)) assertTrue(grant.authorizes(at))
        assertFalse(grant.copy(held = true).authorizes(999))
        assertFalse(grant.copy(cursor = null).authorizes(999))
        assertFalse(grant.copy(scopeFingerprint = null).authorizes(999))
        assertFalse(grant.copy(authorizationEpoch = null).authorizes(999))
    }
}
