package com.sunpride.field.sell.storage

import java.util.concurrent.TimeUnit
import org.junit.Assert.*
import org.junit.Test

class VanAuthorizationTest {
    private fun downloaded() = SyncMetaRow(
        fullAuthSubject="v2|sample-seller",deviceId="sample-phone",cursor="sample-cursor",
        scopeFingerprint="sample-scope",authorizationEpoch="sample-epoch",
        leaseExpiresAt=1L,cacheExpiresAt=1L,
    )
    @Test fun downloadedRouteWorkHasNoOfflineTimeLimit() {
        assertTrue(downloaded().authorizes(TimeUnit.DAYS.toMillis(365)))
    }
    @Test fun anExplicitHoldStillStopsOldDownloadedWork() {
        assertFalse(downloaded().copy(held=true).authorizes(TimeUnit.DAYS.toMillis(365)))
    }
    @Test fun missingScopeOrAuthorizationNeverBecomesPermission() {
        assertFalse(downloaded().copy(cursor=null).authorizes(0))
        assertFalse(downloaded().copy(scopeFingerprint=null).authorizes(0))
        assertFalse(downloaded().copy(authorizationEpoch=null).authorizes(0))
    }
}
