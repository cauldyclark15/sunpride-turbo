package com.sunpride.field.ui

import java.security.MessageDigest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SessionIndexKeyTest {
    @Test fun aDisplaySnapshotReadsTheProtectedVaultOnlyOnce() {
        var reads = 0
        assertEquals(sessionIndexKey("sps_SAMPLE"), signedSessionIndexKey { reads++; "sps_SAMPLE" })
        assertEquals(1, reads)
        for (invalid in listOf(null, "", "spa_ACCESS", "not-a-session"))
            assertNull(signedSessionIndexKey { invalid })
    }
    @Test fun everySnapshotStillObservesReplacementAndRemoval() {
        var session: String? = "sps_first"
        var reads = 0
        val read = { reads++; session }
        val first = signedSessionIndexKey(read)
        session = "sps_second"
        assertNotEquals(first, signedSessionIndexKey(read))
        session = null
        assertNull(signedSessionIndexKey(read))
        assertEquals(3, reads)
    }
    @Test fun existingPhoneIndexesRemainByteForByteIdentical() {
        val samples = listOf("", "sps_SAMPLE", "sample-é-日-😀") + (0..255).map { "sample-session-$it" }
        samples.forEach { session ->
            val previous = MessageDigest.getInstance("SHA-256").digest(session.toByteArray(Charsets.UTF_8))
                .joinToString("") { byte -> "%02x".format(byte.toInt() and 255) }
            assertEquals(previous, sessionIndexKey(session))
            assertEquals(64, sessionIndexKey(session).length)
        }
    }
}
