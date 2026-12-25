package com.sunpride.field.sell.callflow

import com.sunpride.field.sell.storage.openVisitMessage
import org.junit.Assert.assertEquals
import org.junit.Test

class OpenVisitMessageTest {
    @Test fun namesTheStoreThatIsStillOpen() {
        assertEquals("Visit still open at Aling Nena Store. End it first.", openVisitMessage("Aling Nena Store"))
        assertEquals("Finish your open visit first.", openVisitMessage(null))
        assertEquals("Finish your open visit first.", openVisitMessage(" "))
    }
}
