package com.sunpride.field.sell.ui

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import com.sunpride.field.sell.storage.RouteStep

enum class RouteSection { COLD_CHAIN, CONTAINERS }
data class RouteDestination(val page: Page, val section: RouteSection? = null, val checkpoint: String? = null)
fun routeDestination(step: RouteStep): RouteDestination = when (step) {
    RouteStep.LOAD_OUT_TEMPERATURE -> RouteDestination(Page.ROUTE_OPS, RouteSection.COLD_CHAIN, "load_out")
    RouteStep.TEMPERATURE -> RouteDestination(Page.ROUTE_OPS, RouteSection.COLD_CHAIN, "interval")
    RouteStep.DELIVERY_TEMPERATURE -> RouteDestination(Page.ROUTE_OPS, RouteSection.COLD_CHAIN, "delivery")
    RouteStep.CONTAINERS -> RouteDestination(Page.ROUTE_OPS, RouteSection.CONTAINERS)
    RouteStep.STOCK_COUNT -> RouteDestination(Page.STOCK_COUNT)
    RouteStep.QUALITY_REVIEW -> RouteDestination(Page.SYNC)
}

/** Independent of the stop/delivery store, including when that store changes. */
data class ContainerSelection(val outletId: String = "", val action: String = "count") {
    fun at(outletId: String) = copy(outletId = outletId, action = if (outletId.isBlank()) "count" else action)
    val movements: List<Pair<String, String>> get() = if (outletId.isBlank()) listOf("count" to "Count on the van")
        else listOf("issue" to "Issue to store", "receive" to "Receive from store", "count" to "Count at store")
}

@Composable fun RouteRecoveryButton(step: RouteStep?, enabled: Boolean, onStep: (RouteStep) -> Unit) {
    step?.let { SecondaryButton(it.button, { onStep(it) }, Modifier.testTag("route-fix-${it.name.lowercase()}"), enabled) }
}
