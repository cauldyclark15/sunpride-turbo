package com.sunpride.field.orders

import com.sunpride.field.storage.AccountOpenOrders
import com.sunpride.field.storage.AccountSummary
import com.sunpride.field.storage.OrderPriceList
import com.sunpride.field.storage.OrderTerms
import com.sunpride.field.storage.OrderTermsCodec
import com.sunpride.field.storage.OrderUnit
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.util.UUID

class OrderPriceSourceTest {
    private fun snapshot(basis: String? = null, label: String? = null): String {
        val price = JSONObject().put("productId", "sample-material").put("uom", "PC")
            .put("priceListId", JSONObject.NULL).put("unitPriceCentavos", 1250)
        if (basis != null) price.put("conditionId", "sample-condition").put("combination", "general").put("vatBasis", basis)
        if (label != null) price.put("sourceLabel", label)
        return JSONObject().put("engineVersion", 1).put("outletId", "sample-customer")
            .put("quotedAt", 0).put("validUntil", 10000).put("channelKey", "sample")
            .put("accountLinked", false).put("products", JSONArray()).put("prices", JSONArray().put(price))
            .put("promotions", JSONArray()).put("authority", JSONArray()).toString()
    }
    private fun draft(snapshot: String?): OrderDraft = OrderDraft(
        draftId = UUID.randomUUID().toString(), clientVisitId = "sample-call", checkInRequestId = "sample-checkin",
        plannedVisitId = null, outletId = "sample-customer", serviceDate = "2026-12-09", customerId = null,
        customerCode = "SAMPLE", territoryId = null, territoryCode = null, routeId = null, catalogRevision = 1,
        lines = listOf(OrderDraftLine("sample-material", "SAMPLE", "SAMPLE SP-0317 material", "PC", 2, 1250)),
        createdAt = 1000, updatedAt = 1000, priceList = OrderPriceList("sample-list", "SAMPLE", "Price conditions", "PHP", true),
        schemesJson = snapshot)

    @Test fun oldPricesHaveNoNewLabelAndKeepTheirAmountsAndWire() {
        assertNull(OrderPriceSource.label(null, "sample-material", "PC"))
        assertNull(OrderPriceSource.label(snapshot(), "sample-material", "PC"))
        val old = draft(snapshot())
        assertFalse(OrderPriceSource.beforeVat(old))
        assertEquals(2500L, OrderSubmission.totals(old).totalMinor)
        assertEquals(old, OrderDraftCodec.decode(OrderDraftCodec.encode(old)))
        assertEquals(setOf("productId", "uom", "quantity"), OrderSubmission.activity(old).getJSONArray("lines")
            .getJSONObject(0).keys().asSequence().toSet())
    }

    @Test fun additiveMetadataPassesTheUnchangedLegacyCodecAndSchemeParser() {
        for (basis in listOf("inclusive", "exclusive")) {
            val raw = snapshot(basis, "Sample · Material price · " + if (basis == "inclusive") "VAT inclusive" else "before VAT")
            val original = draft(raw)
            val terms = OrderTerms(original.outletId, original.priceList, listOf(OrderUnit("sample-material", "PC", 1250)), raw)
            // These codecs/evaluator are unchanged from the pre-SP-0317 client.
            val decoded = OrderTermsCodec.decode(OrderTermsCodec.encode(terms))
            assertEquals(terms.lines, decoded.lines)
            assertEquals(terms.priceList, decoded.priceList)
            val reopened = OrderDraftCodec.decode(OrderDraftCodec.encode(original.copy(schemesJson = decoded.schemesJson)))
            assertEquals(2500L, OrderSubmission.totals(reopened).totalMinor)
            assertNull(OrderSubmission.totals(reopened).schemeProblem)
            assertEquals(OrderPriceSource.label(raw, "sample-material", "PC"), OrderPriceSource.label(reopened.schemesJson, "sample-material", "PC"))
            assertTrue(OrderSubmission.sameActivity(OrderSubmission.activity(original.copy(schemesJson = snapshot())), OrderSubmission.activity(original)))
        }
    }

    @Test fun labelsAreUnitSpecificAndExclusiveAlwaysSaysBeforeVat() {
        val inclusive = snapshot("inclusive", "Customer price · VAT inclusive")
        assertEquals("Customer price · VAT inclusive", OrderPriceSource.label(inclusive, "sample-material", "PC"))
        assertNull(OrderPriceSource.label(inclusive, "sample-material", "CS"))
        assertNull(OrderPriceSource.label(inclusive, "another-material", "PC"))
        assertEquals("Customer price · before VAT", OrderPriceSource.label(snapshot("exclusive", "Customer price"), "sample-material", "PC"))
        assertEquals("Material price · before VAT", OrderPriceSource.label(snapshot("exclusive", "Material price · before VAT"), "sample-material", "PC"))
        assertNull(OrderPriceSource.label("not json", "sample-material", "PC"))
    }

    @Test fun exclusiveCurrentOrOtherQueuedOrdersNeverCertifyWithinCredit() {
        val summary = AccountSummary("sample-customer", "2026-12-09", "available", 100000L, null, AccountOpenOrders(0, 0))
        val old = draft(snapshot())
        assertEquals("Within the customer's credit limit", OrderSubmission.creditCheck(old, summary).label)
        val exclusive = draft(snapshot("exclusive", "Material price · before VAT"))
        assertEquals("Credit", OrderSubmission.creditCheck(exclusive, summary).label)
        assertEquals("Credit", OrderSubmission.creditCheck(old, summary, listOf(exclusive.copy(submittedRequestId = "sample-queued"))).label)
        assertFalse(OrderSubmission.creditCheck(exclusive, summary).blocking)
    }

    /** SP-0317 confirmed rules: the server sends the gross (net + 12% VAT, or net for a VAT-exempt material). */
    private fun grossSnapshot(exempt: Boolean, gross: Int, label: String): String {
        val raw = JSONObject(snapshot("exclusive", label))
        raw.getJSONArray("prices").getJSONObject(0).put("unitPriceCentavos", gross).put("grossKnown", true)
            .put("vatExempt", exempt).put("netUnitCentavos", 1250).put("vatRateBasisPoints", if (exempt) 0 else 1200)
        return raw.toString()
    }

    @Test fun exclusivePricesWithKnownGrossCountTheirGrossForCreditAndKeepTheServerLabel() {
        // ₱12.50 before VAT + 12% = ₱1.50 VAT → ₱14.00 per unit; 2 units = ₱28.00.
        val label = "Sample · Material price · ₱12.50 before VAT + 12% VAT"
        val raw = grossSnapshot(false, 1400, label)
        val order = draft(raw).copy(lines = listOf(OrderDraftLine("sample-material", "SAMPLE", "SAMPLE SP-0317 material", "PC", 2, 1400)))
        assertFalse(OrderPriceSource.beforeVat(order))
        assertEquals(label, OrderPriceSource.label(raw, "sample-material", "PC"))
        assertEquals(2800L, OrderSubmission.totals(order).totalMinor)
        val summary = AccountSummary("sample-customer", "2026-12-09", "available", 100000L, null, AccountOpenOrders(0, 0))
        assertEquals("Within the customer's credit limit", OrderSubmission.creditCheck(order, summary).label)
        val tight = summary.copy(creditLimitMinor = 2000L)
        assertTrue(OrderSubmission.creditCheck(order, tight).warning)
        // Additive keys still pass the unchanged legacy codec.
        val terms = OrderTerms(order.outletId, order.priceList, listOf(OrderUnit("sample-material", "PC", 1400)), raw)
        assertEquals(terms.lines, OrderTermsCodec.decode(OrderTermsCodec.encode(terms)).lines)
        assertEquals(setOf("productId", "uom", "quantity"), OrderSubmission.activity(order).getJSONArray("lines")
            .getJSONObject(0).keys().asSequence().toSet())
    }

    @Test fun vatExemptExclusivePriceHasNoVatAndIsNotBeforeVat() {
        val raw = grossSnapshot(true, 1250, "Material price · before VAT, VAT exempt")
        val order = draft(raw)
        assertFalse(OrderPriceSource.beforeVat(order))
        assertEquals("Material price · before VAT, VAT exempt", OrderPriceSource.label(raw, "sample-material", "PC"))
        assertEquals(2500L, OrderSubmission.totals(order).totalMinor)
    }
}
