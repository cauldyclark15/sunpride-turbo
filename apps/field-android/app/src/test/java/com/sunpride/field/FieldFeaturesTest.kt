package com.sunpride.field

import org.junit.Assert.*
import org.junit.Test

class FieldFeaturesTest {
    @Test fun betaReleaseShowsTheProductFeaturesAndHidesTheBetaList() {
        val beta = FieldFeatures.forBuild("beta", debug = false)
        assertTrue(FieldFeature.VISITS in beta)
        assertTrue(FieldFeature.TEAM in beta)
        assertFalse(FieldFeature.UNPLANNED_VISITS in beta)
        assertFalse(FieldFeature.PHONE_KEY_DETAILS in beta)
        assertFalse(FieldFeature.DEVELOPER_TOOLS in beta)
        assertEquals(FieldFeature.entries.toSet() - FieldFeatures.HIDDEN_IN_BETA - FieldFeatures.DEVELOPER_ONLY, beta.enabled)
    }
    @Test fun developerToolsNeedADebuggableDevBuild() {
        assertEquals(FieldFeature.entries.toSet(), FieldFeatures.forBuild("dev", debug = true).enabled)
        listOf("beta" to true, "dev" to false, "staging" to true, "prod" to false).forEach { (flavor, debug) ->
            assertFalse("$flavor/$debug", FieldFeature.DEVELOPER_TOOLS in FieldFeatures.forBuild(flavor, debug))
            assertTrue("$flavor/$debug", FieldFeature.VISITS in FieldFeatures.forBuild(flavor, debug))
        }
    }
    @Test fun hiddenEntriesAreNeverTheCoreVisitFlow() {
        assertFalse(FieldFeature.VISITS in FieldFeatures.HIDDEN_IN_BETA)
        assertFalse(FieldFeature.TEAM in FieldFeatures.HIDDEN_IN_BETA)
    }
    @Test fun perfBuildIsTheBetaListPlusUnplannedVisits() {
        val perf = FieldFeatures.forBuild("dev", debug = false, perf = true)
        assertEquals(FieldFeatures.forBuild("dev", debug = false).enabled + FieldFeature.UNPLANNED_VISITS, perf.enabled)
        assertFalse(FieldFeature.DEVELOPER_TOOLS in perf)
        assertFalse(FieldFeature.PHONE_KEY_DETAILS in perf)
        assertFalse(FieldFeature.UNPLANNED_VISITS in FieldFeatures.forBuild("beta", debug = false))
    }
    @Test fun issueLinkIsNotPartOfEitherFeatureModel() {
        for (type in listOf(FieldFeatures::class.java, com.sunpride.field.sell.VanFeatures::class.java)) {
            assertFalse(type.declaredFields.any { it.name.contains("reportIssue", ignoreCase = true) })
            assertFalse(type.declaredMethods.any { it.name.contains("reportIssue", ignoreCase = true) })
        }
    }
}
