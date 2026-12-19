package com.sunpride.field.sell

/** Build-only features for the Field app's Sell area. */
enum class VanFeature {
    /** Practice data, never part of a release build. */
    DEVELOPER_TOOLS,
}

data class VanFeatures(val enabled: Set<VanFeature>) {
    operator fun contains(feature: VanFeature) = feature in enabled

    companion object {
        val HIDDEN_IN_RELEASE: Set<VanFeature> = setOf(VanFeature.DEVELOPER_TOOLS)
        val ALL = VanFeatures(VanFeature.entries.toSet())

        fun forBuild(debug: Boolean): VanFeatures {
            val enabled = if (debug) VanFeature.entries.toSet() else VanFeature.entries.toSet() - HIDDEN_IN_RELEASE
            return VanFeatures(enabled)
        }
    }
}
