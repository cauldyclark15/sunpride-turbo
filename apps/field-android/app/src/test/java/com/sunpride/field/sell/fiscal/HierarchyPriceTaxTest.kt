package com.sunpride.field.sell.fiscal

import com.sunpride.field.sell.data.*
import com.sunpride.field.sell.pos.QuotedLine
import com.sunpride.field.sell.printing.*
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

/** SP-0317: Van selling with office price conditions. The server projection sends the same tax-quote rows
 * as SAP prices (gross selling amount + before-VAT source amount + 12% or exempt), so the unchanged fiscal
 * code splits them. Numbers match apps/api/test/sp317-price-hierarchy.test.js. All SAMPLE data. */
class HierarchyPriceTaxTest {
    private val at = 1_800_000_000_000L
    private val list = "sample-quote"
    private fun quote(product: String, treatment: String, bps: Int, inclusive: Boolean, net: Long?, gross: Long) =
        JSONObject().put("priceListId", list).put("productId", product).put("uomCode", "PC")
            .put("sourcePriceListId", JSONObject.NULL).put("treatment", treatment)
            .put("taxCode", if (treatment == "exempt") "VAT-EXEMPT" else "VAT12").put("taxBasisPoints", bps)
            .put("sourceTaxInclusive", inclusive).put("sourceNetUnitMinor", net?.toString() ?: JSONObject.NULL)
            .put("sourceSellingUnitMinor", gross.toString()).put("sourceKey", "sample-condition-$product")
            .put("sourceVersion", JSONObject.NULL).put("effectiveFrom", at - 1000).put("effectiveTo", JSONObject.NULL)
    private fun line(n: Int, product: String, qty: Long, unit: Long) =
        QuotedLine(n, Product(product, "SAMPLE-$n", "SAMPLE SP-0317 material $n", "PC", 1, emptyList()), qty, unit, qty * unit,
            listOf(list), priceListId = list)

    @Test fun exclusiveNonExemptAdds12PercentExemptHasNoVatAndInclusiveIsUnchanged() {
        val policy = JSONObject().put("taxVersion", 1).put("taxQuotes", JSONArray()
            .put(quote("excl", "vatable", 1200, false, 1250, 1400)) // ₱12.50 + ₱1.50 VAT
            .put(quote("exempt", "exempt", 0, false, 1000, 1000)) // VAT exempt: no VAT
            .put(quote("incl", "vatable", 1200, true, 1120, 1120))) // ₱11.20 VAT inclusive
        val lines = listOf(line(1, "excl", 3, 1400), line(2, "exempt", 2, 1000), line(3, "incl", 1, 1120))
        val tax = FiscalTax.snapshot(lines, policy, list, at)
        assertEquals("7320", tax.getString("totalMinor"))
        assertEquals("4750", tax.getString("vatableSalesMinor")) // 3750 + 1000
        assertEquals("570", tax.getString("vatMinor")) // 450 + 120
        assertEquals("2000", tax.getString("vatExemptMinor"))
        assertEquals(1200, tax.getInt("rateBasisPoints"))
        val exempt = tax.getJSONArray("lines").getJSONObject(1)
        assertEquals("exempt", exempt.getString("treatment"))
        assertEquals(0, exempt.getInt("rateBasisPoints"))
        assertEquals("0", exempt.getString("vatMinor"))
        assertEquals("sample-condition-excl", tax.getJSONArray("lines").getJSONObject(0).getString("sourceKey"))
        // A quote that genuinely lacks tax facts is still refused rather than invented.
        policy.getJSONArray("taxQuotes").getJSONObject(0).remove("treatment")
        assertTrue(runCatching { FiscalTax.snapshot(lines, policy, list, at) }.isFailure)
    }

    @Test fun receiptNamesThePriceSource() {
        val receipt = SaleReceipt("sample-sale", "SAMPLE-1", "SAMPLE buyer",
            listOf(SaleReceiptLine(1, "excl", "SAMPLE SP-0317 material", "PC", "3", 1400, 4200, priceListCode = "Sample · Material price")),
            "PHP", 4200, 4200, 0, at)
        val attempt = PrintAttempt("sample-print", receipt.saleId, PrintKind.ORIGINAL, 0, null, PrintOutcome.NOT_PRINTED, at)
        val paper = ReceiptLayoutFormatter().format(SaleReceiptDocuments.build(receipt, ReceiptHeader(null, null, null), attempt, at))
            .filterIsInstance<ReceiptCommand.Line>().joinToString("\n") { it.text }.replace(Regex("\\s+"), " ")
        assertTrue(paper, paper.contains("Prices: Sample · Material price"))
    }
}
