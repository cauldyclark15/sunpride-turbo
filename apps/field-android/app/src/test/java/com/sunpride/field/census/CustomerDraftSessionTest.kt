package com.sunpride.field.census

import org.junit.Assert.*
import org.junit.Test

class CustomerDraftSessionTest {
    private val draft = CustomerCapture.Draft(CustomerCapture.Form(registeredName = "Draft before refresh",
        firstName = "Ana", email = "unfinished@", details = mapOf("salesOfficeCode" to "typed"),
        customFields = mapOf("notes" to "still typing")), null, byteArrayOf(1, 2, 3))

    @Test fun recreationAndRefreshKeepTheNewestFormBeforeItsDiskWriteFinishes() {
        val session = CustomerDraftSession()
        val form = session.forOwner("session/account/device/scope")
        form.keep(draft)
        val rebuilt = session.forOwner("session/account/device/scope")
        assertSame(form, rebuilt)
        assertEquals(draft.form, rebuilt.draft!!.form)
        assertArrayEquals(draft.photo, rebuilt.draft!!.photo)
        assertEquals(1, rebuilt.savedCount)
    }

    @Test fun anotherAccountOrScopeCannotInheritOrFinishTheOldFormWrite() {
        val session = CustomerDraftSession()
        val form = session.forOwner("first")
        val pending = form.checkpoint(draft) { fail("Old session must not write") }
        session.forOwner("second")
        assertFalse(pending())
        assertNull(form.draft)
        session.forOwner("first") // A -> B -> A does not resume retired memory
        assertNull(form.draft)
    }
}
