package com.sunpride.field

/**
 * The beta feature list (SP-0124). Anything not used in the beta yet is hidden here, never
 * deleted: its code, screens and tests stay, and removing it from [FieldFeatures.HIDDEN_IN_BETA]
 * switches it back on. `docs/BETA_FEATURES.md` lists every entry and why.
 */
enum class FieldFeature {
    /** Start/End call, activities, call sheet, orders and visit photos (from Today, Route and Customers). */
    VISITS,

    /** The "Unplanned visit" list on Today (needs [VISITS]). */
    UNPLANNED_VISITS,

    /** The supervisor-only Team page. */
    TEAM,

    /** Key storage and fingerprint rows on Account: technical phone-key details. */
    PHONE_KEY_DETAILS,

    /** Developer tools: the public-key file for `adb pull`. Never part of a release build. */
    DEVELOPER_TOOLS,
}

data class FieldFeatures(val enabled: Set<FieldFeature>) {
    operator fun contains(feature: FieldFeature) = feature in enabled

    companion object {
        /** Switched off in the beta build. Remove an entry (and rebuild) to switch it back on. */
        val HIDDEN_IN_BETA: Set<FieldFeature> = setOf(FieldFeature.UNPLANNED_VISITS, FieldFeature.PHONE_KEY_DETAILS)

        /** Only a debuggable DEV build carries these, whatever the beta list says. */
        val DEVELOPER_ONLY: Set<FieldFeature> = setOf(FieldFeature.DEVELOPER_TOOLS)

        /** Everything on: DEV debug builds and UI tests. */
        val ALL = FieldFeatures(FieldFeature.entries.toSet())

        /** Visits and their screens hidden: the old non-DEV behaviour, kept for existing tests. */
        val READ_ONLY = FieldFeatures(setOf(FieldFeature.TEAM, FieldFeature.PHONE_KEY_DETAILS))

        /** What this build shows. Perf builds include unplanned visits for the release smoke. */
        fun forBuild(flavor: String, debug: Boolean, perf: Boolean = false): FieldFeatures {
            val developer = debug && flavor == "dev"
            val enabled = if (developer) FieldFeature.entries.toSet()
            else FieldFeature.entries.toSet() - DEVELOPER_ONLY - HIDDEN_IN_BETA +
                (if (perf) setOf(FieldFeature.UNPLANNED_VISITS) else emptySet())
            return FieldFeatures(enabled)
        }
    }
}
