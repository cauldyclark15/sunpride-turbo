package com.sunpride.field.orders

import org.json.JSONObject

/** SP-0317 display-only metadata in the existing optional scheme snapshot.
 * No extra keys are added to strict legacy orderTerms.lines or the quantity-only order wire. */
object OrderPriceSource {
    data class Source(val label: String?, val beforeVat: Boolean)

    /** Decode once per snapshot/screen, not the whole catalogue for every composed line. */
    fun decode(snapshot: String?): Map<Pair<String, String>, Source> = runCatching {
        val prices = snapshot?.let(::JSONObject)?.optJSONArray("prices") ?: return emptyMap()
        val rows = (0 until prices.length()).mapNotNull { prices.optJSONObject(it) }
        rows.mapNotNull { row ->
            val product = row.opt("productId") as? String ?: return@mapNotNull null
            val uom = row.opt("uom") as? String ?: return@mapNotNull null
            val beforeVat = row.opt("vatBasis") == "exclusive"
            val supplied = (row.opt("sourceLabel") as? String)?.takeIf { it.isNotBlank() && it.length <= 240 }
            val label = if (beforeVat && supplied != null && !supplied.contains("before VAT", ignoreCase = true))
                "$supplied · before VAT" else supplied
            (product to uom) to Source(label, beforeVat)
        }.groupBy { it.first }.filterValues { it.size == 1 }.mapValues { it.value.single().second }
    }.getOrDefault(emptyMap())

    fun label(snapshot: String?, productId: String, uom: String): String? = decode(snapshot)[productId to uom]?.label

    fun beforeVat(draft: OrderDraft): Boolean {
        val sources = decode(draft.schemesJson)
        return draft.lines.any { sources[it.productId to it.uom]?.beforeVat == true }
    }
}
