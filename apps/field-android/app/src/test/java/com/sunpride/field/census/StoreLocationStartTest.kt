package com.sunpride.field.census

import org.junit.Assert.*
import org.junit.Test

class StoreLocationStartTest {
    @Test fun missingPrecisePermissionDoesNotTryToLaunchGps() {
        assertEquals(StoreLocationStart.PERMISSION_OFF, StoreLocationStart.attempt({ false },
            { error("Must not check provider") }, { error("Must not launch") }))
    }
    @Test fun locationOffIsDifferentFromNoMobileSignal() {
        assertEquals(StoreLocationStart.LOCATION_OFF, StoreLocationStart.attempt({ true }, { false }, { error("Must not launch") }))
        var launches = 0
        assertEquals(StoreLocationStart.STARTED, StoreLocationStart.attempt({ true }, { true }, { launches++ }))
        assertEquals(1, launches) // no connectivity check at either boundary
    }
    @Test fun androidBackgroundStartRefusalHasAnActionableReason() {
        assertEquals(StoreLocationStart.START_BLOCKED, StoreLocationStart.attempt({ true }, { true },
            { throw IllegalStateException("Android refused start") }))
        assertEquals(StoreLocationStart.START_BLOCKED, StoreLocationStart.attempt({ true }, { true },
            { throw SecurityException("While-in-use restriction") }))
    }
    @Test fun permissionRevokedBetweenPreflightAndRegistrationIsNotReportedAsNoFix() {
        var permission = true
        assertEquals(StoreLocationStart.PERMISSION_OFF, StoreLocationStart.attempt({ permission }, { true },
            { permission = false; throw SecurityException("Permission changed") }))
    }
    @Test fun providerFailuresAreNotMisclassifiedAsPermissionOrSatelliteTimeouts() {
        assertEquals(StoreLocationStart.PROVIDER_ERROR, StoreLocationStart.attempt({ true },
            { throw IllegalStateException("Provider unavailable") }, { error("Must not launch") }))
        assertEquals(StoreLocationStart.PROVIDER_ERROR, StoreLocationStart.attempt({ true }, { true },
            { throw IllegalArgumentException("Registration refused") }))
    }
}
