package com.sunpride.field.sell.printing

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** SP-0192: a Route Sales refund has no invoice series, so its slip must not call itself a credit memo or print tax lines. */
class RefundSlipTest {
    private val facts = RefundSlipFacts("TRIP-1-ABCD1234-0002", "TRIP-1-ABCD1234-0001", "Sample store", "Sample seller", null,
        listOf(SlipLine("Sample product", "PC", 1, 100)), 100, 0, 0, 100, 0, 0, emptyList(), "Customer changed their mind", false, null, 0)

    private fun words(f: RefundSlipFacts) = RefundSlip.document(f).elements.joinToString("\n") { it.toString() }

    @Test fun plainRefundSlipHasNoCreditMemoOrTaxLines() {
        val slip = words(facts.copy(creditMemo = false))
        assertTrue(slip.contains("REFUND TRIP-1-ABCD1234-0002"))
        assertTrue(slip.contains("REFUND TOTAL"))
        assertFalse(slip.contains("CREDIT MEMO"))
        assertFalse(slip.contains("VAT"))
    }

    @Test fun creditMemoSlipIsUnchangedAndTheChoiceSurvivesSaving() {
        assertTrue(words(facts).contains("CREDIT MEMO / REFUND"))
        assertTrue(words(facts).contains("VAT exempt"))
        assertEquals(false, RefundSlipFacts.fromJson(facts.copy(creditMemo = false).toJson()).creditMemo)
    }
}
