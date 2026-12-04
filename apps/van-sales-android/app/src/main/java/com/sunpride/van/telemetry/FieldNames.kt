package com.sunpride.van.telemetry

/** SP-0278: a text field's test tag as a stable field NAME: dynamic ids (a product, a lot, a row number) are cut off. */
object FieldNames {
    /** Tags whose tail is a record id: all of them are one field. */
    private val families = listOf("count-pieces", "count-cases", "batch-count", "store-count", "delivery-accepted", "delivery-short",
        "delivery-rejected", "delivery-damaged", "delivery-batch", "actual")

    fun of(tag: String): String {
        val lower = tag.lowercase()
        families.firstOrNull { lower == it || lower.startsWith("$it-") }?.let { return it.replace('-', '_') }
        val kept = ArrayList<String>()
        for (part in lower.split('-')) {
            if (part.any(Char::isDigit) || part.length >= 12) break
            kept += part
        }
        return kept.joinToString("_").ifEmpty { "field" }.take(40)
    }
}
