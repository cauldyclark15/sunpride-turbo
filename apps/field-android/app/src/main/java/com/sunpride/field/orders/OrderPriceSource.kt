package com.sunpride.field.orders

import org.json.JSONObject

/** SP-0317 display-only metadata in the existing optional scheme snapshot.
 * No extra keys are added to strict legacy orderTerms.lines or the quantity-only order wire.
 * A VAT-exclusive price whose snapshot says grossKnown=true already carries 12% VAT (or none for a
 * VAT-exempt material) in its unit amount, so it counts normally. Only an exclusive amount without a
 * known gross (an older server snapshot) stays "before VAT" and keeps credit advisory unknown. */
object OrderPriceSource {
    data class Source(val label: String?, val beforeVat: Boolean)

    /** Decode once per snapshot/screen, not the whole catalogue for every composed line. */
    fun decode(snapshot: String?): Map<Pair<String, String>, Source> = runCatching {
        val prices = snapshot?.let(::JSONObject)?.optJSONArray("prices") ?: return emptyMap()
        val rows = (0 until prices.length()).mapNotNull { prices.optJSONObject(it) }
        rows.mapNotNull { row ->
            val product = row.opt("productId") as? String ?: return@mapNotNull null
            val uom = row.opt("uom") as? String ?: return@mapNotNull null
            val beforeVat = row.opt("vatBasis") == "exclusive" && row.opt("grossKnown") != true
            val supplied = (row.opt("sourceLabel") as? String)?.takeIf { it.isNotBlank() && it.length <= 240 }
            val label = if (beforeVat && supplied != null && !supplied.contains("before VAT", ignoreCase = true))
                "$supplied · before VAT" else supplied
            (product to uom) to Source(label, beforeVat)
        }.groupBy { it.first }.filterValues { it.size == 1 }.mapValues { it.value.single().second }
    }.getOrDefault(emptyMap())

    fun label(snapshot: String?, productId: String, uom: String): String? = decode(snapshot)[productId to uom]?.label

    /** True only for exclusive amounts whose gross is not known (credit stays unknown). */
    fun beforeVat(draft: OrderDraft): Boolean {
        val sources = decode(draft.schemesJson)
        return draft.lines.any { sources[it.productId to it.uom]?.beforeVat == true }
    }
}
