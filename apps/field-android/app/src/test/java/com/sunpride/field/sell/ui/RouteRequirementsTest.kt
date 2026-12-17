package com.sunpride.field.sell.ui

import com.sunpride.field.sell.storage.*
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

/** Synthetic JVM facts; exercises the same checks called inside Start trip / Unload, not a live phone. */
class RouteRequirementsTest {
    private val now = 1_800_000_000_000L
    private fun reading(checkpoint: String = "load_out", age: Long = 0, outlet: String? = null, excursion: Boolean = false, decision: String? = null) =
        JSONObject().put("kind", "temperature").put("capturedAt", now - age).put("decision", decision)
            .put("facts", JSONObject().put("checkpoint", checkpoint).put("outletId", outlet).put("excursion", excursion))
    private fun container(code: String, label: String, quantity: String? = null) =
        JSONObject().put("typeCode", code).put("label", label).put("quantity", quantity ?: JSONObject.NULL)
    private fun refusal(step: RouteStep, block: () -> Unit): RouteRequirement {
        val e = assertThrows(RouteRequirement::class.java, block)
        assertEquals(step, e.step)
        assertEquals(e.explanation, UserMessages.forFailure(e))
        assertNotEquals(UserMessages.DEFAULT, UserMessages.forFailure(e))
        assertTrue(step.button.isNotBlank())
        return e
    }

    @Test fun startWithoutTemperatureNamesLoadOutAndLinksToItsCheckpoint() {
        val e = refusal(RouteStep.LOAD_OUT_TEMPERATURE) { RouteRequirements.temperature(emptyList(), now, 60, "load_out") }
        assertTrue(e.explanation.contains("load-out temperature"))
        assertEquals(RouteDestination(Page.ROUTE_OPS, RouteSection.COLD_CHAIN, "load_out"), routeDestination(e.step))
        RouteRequirements.temperature(listOf(reading()), now, 60, "load_out")
    }
    @Test fun unloadWithoutReadingAndWithStaleReadingUsesConfiguredMinutes() {
        refusal(RouteStep.TEMPERATURE) { RouteRequirements.temperature(emptyList(), now, 60, "interval") }
        val e = refusal(RouteStep.TEMPERATURE) { RouteRequirements.temperature(listOf(reading(age = 60 * 60_000L + 1)), now, 60, "interval") }
        assertTrue(e.explanation.contains("last 60 minutes"))
        assertEquals("interval", routeDestination(e.step).checkpoint)
        val custom = refusal(RouteStep.TEMPERATURE) { RouteRequirements.temperature(listOf(reading(age = 31 * 60_000L)), now, 30, "interval") }
        assertTrue(custom.explanation.contains("last 30 minutes"))
        RouteRequirements.temperature(listOf(reading(age = 60 * 60_000L)), now, 60, "interval")
        RouteRequirements.temperature(listOf(reading("interval")), now, 60, "interval")
    }
    @Test fun latestWrongCheckpointOrStoreStillRefusesAndIsoTimeWorks() {
        refusal(RouteStep.LOAD_OUT_TEMPERATURE) { RouteRequirements.temperature(listOf(reading("interval")), now, 60, "load_out") }
        refusal(RouteStep.DELIVERY_TEMPERATURE) { RouteRequirements.temperature(listOf(reading("delivery", outlet = "other")), now, 60, "delivery", "store") }
        RouteRequirements.temperature(listOf(reading("delivery", outlet = "store").put("capturedAt", java.time.Instant.ofEpochMilli(now).toString())), now, 60, "delivery", "store")
    }
    @Test fun qualityReviewStillBlocksStartButNotUnloadAndReleasedDecisionWorks() {
        val readings = listOf(reading(excursion = true), reading())
        refusal(RouteStep.QUALITY_REVIEW) { RouteRequirements.temperature(readings, now, 60, "load_out") }
        assertEquals(Page.SYNC, routeDestination(RouteStep.QUALITY_REVIEW).page)
        RouteRequirements.temperature(readings, now, 60, "interval")
        RouteRequirements.temperature(listOf(reading(excursion = true, decision = "released")), now, 60, "load_out")
    }
    @Test fun unloadNamesEachUncountedContainerAndZeroIsARealCount() {
        val positions = listOf(container("crate", "Crates"), container("tray", "Trays"), container("pallet", "Pallets"))
        val e = refusal(RouteStep.CONTAINERS) { RouteRequirements.containers(positions) }
        listOf("Crates", "Trays", "Pallets", "On the van", "enter 0").forEach { assertTrue(e.explanation.contains(it)) }
        assertEquals(RouteSection.CONTAINERS, routeDestination(e.step).section)
        val remaining = refusal(RouteStep.CONTAINERS) { RouteRequirements.containers(positions.map { if (it.getString("typeCode") == "crate") it.put("quantity", "0") else it }) }
        assertFalse(remaining.explanation.contains("Crates,"))
        RouteRequirements.containers(positions.map { it.put("quantity", "0") })
        RouteRequirements.containers(emptyList())
    }
    @Test fun missingFinalStockHasItsOwnButtonAndCompletedPrerequisitesPass() {
        refusal(RouteStep.STOCK_COUNT) { RouteRequirements.finalStock(false) }
        assertEquals(Page.STOCK_COUNT, routeDestination(RouteStep.STOCK_COUNT).page)
        RouteRequirements.temperature(listOf(reading("interval")), now, 60, "interval")
        RouteRequirements.finalStock(true)
        RouteRequirements.containers(listOf(container("crate", "Crates", "3"), container("tray", "Trays", "0"), container("pallet", "Pallets", "0")))
    }
    @Test fun containerPickerStartsOnVanAndCannotIssueToVan() {
        val initial = ContainerSelection()
        assertEquals("", initial.outletId)
        assertEquals("count", initial.action)
        assertEquals(listOf("count" to "Count on the van"), initial.movements)
        val store = initial.at("first-customer").copy(action = "issue")
        assertEquals(3, store.movements.size)
        assertEquals(ContainerSelection(), store.at(""))
        assertEquals(initial, ContainerSelection()) // a stop's selected customer is not a constructor input
    }
    @Test fun unknownFailuresStillDoNotExposeRawDetails() {
        assertEquals(UserMessages.DEFAULT, UserMessages.forFailure(IllegalStateException("https://private.test token=secret")))
    }
}
