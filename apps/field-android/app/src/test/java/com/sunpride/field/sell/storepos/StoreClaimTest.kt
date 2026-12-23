package com.sunpride.field.sell.storepos

import com.sunpride.field.sell.pos.CartLine
import com.sunpride.field.sell.pos.CheckoutProblem
import com.sunpride.field.sell.pos.CheckoutRefused
import com.sunpride.field.sell.selling.DiscountClaim
import com.sunpride.field.sell.selling.PrivilegeType
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

/** IP-HH2: the discount claim on a store sale: the same engine and formulas as the van, with tax facts from the store's catalogue. */
class StoreClaimTest {
    private fun row(id: String, price: Long, tax: String?, bps: Int = 1200) = JSONObject().put("productId", id).put("code", "C-$id").put("name", "Product $id").put("uomCode", "PC")
        .put("quantityScale", "1").put("barcodes", JSONArray()).put("availableBase", "50").put("unitPriceMinor", price.toString()).put("sourcePriceListId", "list")
        .put("priceFrom", 1L).put("units", JSONObject().put("PC", "1")).apply { tax?.let { put("taxTreatment", it).put("taxBasisPoints", bps) } }
    private fun config(vararg rows: JSONObject) = StorePosConfig("store", "mode", "reg", "Register 1", "Store", "T-01", "policy", null,
        JSONObject().put("transactionsEnabled", true).put("catalogue", JSONArray(rows.toList())).put("governedPromotions", JSONArray())
            .put("customer", JSONObject().put("outletId", "o").put("code", "S").put("name", "Store").put("address", JSONObject.NULL).put("source", "unplanned").put("sequence", JSONObject.NULL).put("priceListId", "reg")))
    private val senior = DiscountClaim(PrivilegeType.SENIOR, "SC-123456", "Juan Dela Cruz")

    @Test fun theBundleHasToCarryTaxForEveryProductBeforeAClaimIsOffered() {
        assertTrue(StoreCheckout.claimsPossible(config(row("a", 3_900, "vatable"))))
        assertFalse(StoreCheckout.claimsPossible(config(row("a", 3_900, null))))
        assertFalse(StoreCheckout.claimsPossible(config(row("a", 3_900, "vatable"), row("b", 1_000, null))))
        assertFalse(StoreCheckout.claimsPossible(config()))
        // IP-INT3: a product with no price is not sold, so it needs no tax fact.
        assertTrue(StoreCheckout.claimsPossible(config(row("a", 3_900, "vatable"), row("b", 1_000, null).put("unitPriceMinor", JSONObject.NULL))))
    }

    @Test fun aSeniorClaimOnAStoreSaleGivesTwentySevenPesosEightySix() {
        val q = StoreCheckout.quote(config(row("a", 3_900, "vatable")), emptyList(), listOf(CartLine("a", 1)), 100, senior)
        assertEquals(2_786L, q.totalMinor); assertEquals(696L, q.legal!!.privilegeDiscount); assertEquals(418L, q.legal!!.vatRemoved)
        assertEquals(3_900L, StoreCheckout.quote(config(row("a", 3_900, "vatable")), emptyList(), listOf(CartLine("a", 1)), 100).totalMinor)
    }

    @Test fun withoutTaxFactsTheClaimIsRefusedInsteadOfGuessed() {
        val e = runCatching { StoreCheckout.quote(config(row("a", 3_900, null)), emptyList(), listOf(CartLine("a", 1)), 100, senior) }.exceptionOrNull() as CheckoutRefused
        assertEquals(CheckoutProblem.DISCOUNT_TAX_UNKNOWN, e.issues.single().problem)
    }

    @Test fun theStoreReceiptPrintsTheDiscountLines() {
        val receipt = JSONObject("""{"saleId":"s","store":"Store","register":"Register 1","terminal":"T-01","receiptNumber":"SI-1","cashier":"Ana","customer":"Walk-in","soldAt":1700000000000,
            "totalMinor":"2786","tenders":[{"method":"cash","label":"Cash","amountCentavos":"2786","tenderedCentavos":"3000","changeCentavos":"214"}],
            "tax":{"vatableSalesMinor":"0","vatMinor":"0","vatExemptMinor":"3482","zeroRatedMinor":"0"},
            "lines":[{"description":"Pineapple Juice 1L","quantity":"1","uom":"PC","lineTotalCentavos":"2786"}],
            "discountClaim":{"type":"senior","label":"Senior citizen","idNumber":"SC-123456","holderName":"Juan Dela Cruz","applied":true,"privilegeDiscountMinor":"696","vatRemovedMinor":"418"}}""")
        val text = StoreTransactions.document(receipt).elements.joinToString("\n") {
            when (it) { is com.sunpride.field.sell.printing.ReceiptElement.Text -> it.text; is com.sunpride.field.sell.printing.ReceiptElement.Columns -> it.label + " " + it.value; else -> "" }
        }
        assertTrue(text, text.contains("Senior citizen discount -P6.96")); assertTrue(text.contains("VAT removed P4.18"))
        assertTrue(text.contains("Senior citizen: Juan Dela Cruz")); assertTrue(text.contains("ID: SC-123456")); assertTrue(text.contains("TOTAL P27.86"))
    }

    // Beta.28 device: the live store bundle carried no cash tender and no receipt numbers, and every sale ended in "Could not save this change".
    private fun withSetup(c: StorePosConfig, methods: List<String>, invoiceRange: Boolean): StorePosConfig {
        c.details.put("paymentMethods", JSONArray(methods.map { JSONObject().put("code", it).put("label", it).put("referenceRequired", it != "cash") }))
        val ranges = if (invoiceRange) JSONArray().put(JSONObject().put("documentType", "sales_invoice").put("allocationId", "11111111-1111-1111-1111-111111111111")
            .put("seriesId", "22222222-2222-2222-2222-222222222222").put("firstSerial", "1").put("lastSerial", "100").put("nextSerial", "1").put("prefix", "SMP-1")
            .put("deviceId", "d").put("effectiveTo", JSONObject.NULL).put("registration", JSONObject().put("taxBasisPoints", 1200).put("sample", true).put("status", "sample_not_filed"))) else JSONArray()
        c.details.put("fiscal", JSONObject().put("ranges", ranges))
        return c
    }
    @Test fun aStoreWithoutCashOrReceiptNumbersSaysSoUpFrontInPlainWords() {
        val base = { config(row("a", 3_900, "vatable")) }
        assertEquals("No payment types are turned on for this store yet. Ask the office to set them up.", StoreCheckout.setupProblem(withSetup(base(), emptyList(), true)))
        assertEquals("Cash is not turned on for this store yet. Ask the office.", StoreCheckout.setupProblem(withSetup(base(), listOf("gcash", "card"), true)))
        assertEquals("This till has no receipt numbers yet. Tap Sync. If it stays, ask the office to give this handheld a receipt range.", StoreCheckout.setupProblem(withSetup(base(), listOf("cash"), false)))
        assertNull(StoreCheckout.setupProblem(withSetup(base(), listOf("cash", "gcash", "card"), true)))
        assertEquals(setOf("cash", "gcash"), StoreCheckout.enabledTenders(withSetup(base(), listOf("cash", "gcash"), true)))
        // A bundle with no payment block at all is not ready either.
        assertNotNull(StoreCheckout.setupProblem(base()))
    }
}
