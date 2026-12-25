package com.sunpride.field.ui.truckstock

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** SP-0408: the box is 328 dp wide on the Redmi; points are 0..10000 of the box. */
class AuditSignatureTest {
    private val width = 328f
    private fun x(dp: Float) = (dp / width * 10000).toInt()

    @Test fun accidentalMarksDoNotCount() {
        assertFalse(isSignature(emptyList(), width))
        assertFalse(isSignature(listOf(listOf(100 to 100)), width))
        assertFalse(isSignature(listOf(listOf(x(40f) to 4000, x(43f) to 4200)), width))
        // A scroll that began in the box: long up and down, barely sideways.
        assertFalse(isSignature(listOf(listOf(x(200f) to 9000, x(206f) to 5000, x(212f) to 0)), width))
        // Two such scrolls, one on each side of the box.
        assertFalse(isSignature(listOf(listOf(x(60f) to 9000, x(66f) to 0), listOf(x(260f) to 9000, x(268f) to 0)), width))
    }
    @Test fun shortSignaturesAndInitialsCount() {
        assertTrue(isSignature(listOf(listOf(x(40f) to 3000, x(70f) to 6000, x(90f) to 3000)), width))
        // Two initials written as separate small strokes.
        assertTrue(isSignature(listOf(listOf(x(40f) to 3000, x(54f) to 7000), listOf(x(60f) to 3000, x(74f) to 7000)), width))
        assertTrue(isSignature(listOf(listOf(x(100f) to 5000, x(124.5f) to 5000)), width))
    }
}
