package com.sunpride.field.ui

import com.sunpride.field.auth.AuthFailure
import com.sunpride.field.auth.InMemorySessionVault
import com.sunpride.field.auth.ServerError
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class AccountProfileTest {
    private fun me(name: String = "Sample Ana Cruz", role: String = "sales") = JSONObject().put("profile",
        JSONObject().put("active", true).put("name", name).put("email", "ana@example.test").put("role", role))
    private val offline get() = AuthFailure(AuthFailure.Kind.OFFLINE)

    @Test fun readsTheWholeNameEmailAndReadableRoleWithoutConfusingItWithAppMode() {
        val wire = me(role = "super_admin")
        wire.getJSONObject("profile").put("appMode", "mapping").put("positionLabel", "Sample supervisor")
        val value = AccountProfile.from(wire.getJSONObject("profile"))
        assertEquals("Sample Ana Cruz", value.fullName)
        assertEquals("ana@example.test", value.email)
        assertEquals("Super Admin", value.roleLabel)
        for (role in listOf("admin", "sales", "manager", "operations", "approver", "analyst", "viewer", "distributor"))
            assertEquals(role.replaceFirstChar { it.uppercase() }, AccountProfile(null, null, role).roleLabel)
    }

    @Test fun missingNullAndWrongTypeFieldsAreNotRenderedAsNullOrInvented() {
        assertEquals(AccountProfile(null, null, null), AccountProfile.from(JSONObject()))
        assertEquals(AccountProfile(null, null, null), AccountProfile.from(JSONObject()
            .put("name", JSONObject.NULL).put("email", 123).put("role", "  ")))
    }

    @Test fun reopeningOfflineUsesOnlyTheCopyForThisSignInAndOnlineRefreshReplacesIt() {
        val session = InMemorySessionVault().apply { saveSession("sps_sample_a") }
        val saved = InMemorySessionVault()
        val first = AccountProfileRepository(session, saved) { me() }.load()
        assertEquals(first, AccountProfileRepository(session, saved) { throw offline }.load())
        val updated = AccountProfileRepository(session, saved) { me("Sample Ana Santos", "manager") }.load()
        assertEquals("Sample Ana Santos", updated?.fullName)
        assertEquals("Manager", updated?.roleLabel)
        assertEquals(updated, AccountProfileRepository(session, saved) { throw offline }.load())
        session.wipe()
        assertNull(AccountProfileRepository(session, saved) { fail("Signed out must not fetch"); me() }.load())
        session.saveSession("sps_sample_b")
        assertNull(AccountProfileRepository(session, saved) { throw offline }.load())
    }

    @Test fun unavailableCopyAndOlderResponseDoNotInventAnEmail() {
        val session = InMemorySessionVault().apply { saveSession("sps_sample_a") }
        val saved = InMemorySessionVault()
        assertNull(AccountProfileRepository(session, saved) { throw offline }.load())
        val old = me().apply { getJSONObject("profile").remove("email") }
        assertNull(AccountProfileRepository(session, saved) { old }.load()?.email)
        assertNull(AccountProfileRepository(session, saved) { throw offline }.load()?.email)
    }

    @Test fun explicitRefusalClearsTheCopyInsteadOfShowingIt() {
        val session = InMemorySessionVault().apply { saveSession("sps_sample_a") }
        val saved = InMemorySessionVault()
        AccountProfileRepository(session, saved) { me() }.load()
        assertThrows(ServerError::class.java) { AccountProfileRepository(session, saved) { throw ServerError("profile_unavailable") }.load() }
        assertNull(AccountProfileRepository(session, saved) { throw offline }.load())
    }

    @Test fun cachedDisplayHasNoNetworkAndNeverBorrowsAnotherSignInsCopy() {
        val session = InMemorySessionVault().apply { saveSession("sps_sample_a") }
        val saved = InMemorySessionVault()
        val value = AccountProfileRepository(session, saved) { me() }.load()
        val repo = AccountProfileRepository(session, saved) { fail("A local display read cannot fetch"); me() }
        assertEquals(value, repo.cached())
        session.wipe()
        assertNull(repo.cached())
        session.saveSession("sps_sample_b")
        assertNull(repo.cached())
    }

    @Test fun refusalBlocksTheCopyEvenWhenDeletingItFailsAndOldSuccessCannotRestoreIt() {
        val session = InMemorySessionVault().apply { saveSession("sps_sample_a") }
        val stored = InMemorySessionVault()
        AccountProfileRepository(session, stored) { me() }.load()
        val saved = object : com.sunpride.field.auth.SessionVault by stored {
            override fun wipe() { error("Injected storage failure") }
        }
        var action: () -> JSONObject = { throw ServerError("profile_unavailable") }
        val repo = AccountProfileRepository(session, saved) { action() }
        assertThrows(ServerError::class.java) { repo.load() }
        assertNotNull(stored.readSession()) // Reads still work: the latch, not a broken reader, blocks the old copy.
        assertNull(repo.cached())
        action = { throw offline }
        assertNull(repo.load())
        action = {
            action = { throw ServerError("profile_unavailable") }
            assertThrows(ServerError::class.java) { repo.load() }
            me("Delayed old answer")
        }
        assertThrows(CancellationException::class.java) { repo.load() }
        assertNull(repo.cached())
        action = { me("Current answer") }
        assertEquals("Current answer", repo.load()?.fullName)
        assertEquals("Current answer", repo.cached()?.fullName)
    }

    @Test fun lateAnswerCannotSaveOrReturnAnOldAccountAfterSameTokenRenewal() {
        val session = InMemorySessionVault().apply { saveSession("sps_sample_a") }
        val saved = InMemorySessionVault()
        val repo = AccountProfileRepository(session, saved) {
            session.wipe(); session.saveSession("sps_sample_a")
            me()
        }
        assertThrows(CancellationException::class.java) { repo.load() }
        assertNull(saved.readSession())
    }
}
