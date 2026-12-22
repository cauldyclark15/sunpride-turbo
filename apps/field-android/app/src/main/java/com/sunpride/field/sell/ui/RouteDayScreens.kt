package com.sunpride.field.sell.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.sunpride.field.sell.pos.OpeningFloat
import com.sunpride.field.sell.pos.PosMoney

/** Wave 1: no plan, route order or office hand-off between stores. */
@Composable fun HomeScreen(c: VanController) {
    LaunchedEffect(c.trip?.tripId,c.sync.queued,c.sync.sending) { c.refreshSavedSales() }
    val trip = c.trip
    val selling = VanRules.canSell(trip) && !c.cashCounted && !c.stockCounted && !c.tripClosed
    val total = c.savedSales.filter { !it.isCollection && it.void == null }.sumOf { it.receipt.totalMinor }
    ScreenFrame("Today",message = c.message,trailing = { SyncPill(c) }) {
        when {
            c.onHold -> {
                Text("Sign in again",Modifier.testTag("on-hold"))
                SecondaryButton("Try again",c::syncNow,enabled = !c.busy)
            }
            trip == null -> {
                Text("Your van stock",style = MaterialTheme.typography.titleLarge)
                Text("Open your loaded stock to begin.")
                PrimaryBottomButton("Start day",c::openRouteDay,!c.busy,"open-route-day")
            }
            c.tripClosed -> {
                Text("Day ended",style = MaterialTheme.typography.headlineMedium,modifier = Modifier.testTag("trip-status"))
                RouteAuditCard(c)
                RouteCashHandinCard(c)
                ListRow("Receipts",PosMoney.format(total,"PHP"),"day-receipts",onClick = { c.open(Page.RECEIPTS) },glyph = GlyphKind.RECEIPT)
            }
            trip.status == "loaded" && !trip.startPending -> {
                SectionCard(trip.vehicle?.plateNumber ?: "Van stock") {
                    Text("${c.products.size} ${if(c.products.size==1) "product" else "products"}",style = MaterialTheme.typography.headlineMedium)
                }
                PrimaryBottomButton("Start day",{ c.open(if(c.routeDay?.optJSONObject("stockIn")?.optBoolean("confirmed")==false) Page.LOAD else Page.START) },!c.busy,"start-day")
            }
            selling -> {
                SectionCard(trip.vehicle?.plateNumber ?: "Sales") {
                    Text(PosMoney.format(total,"PHP"),style = MaterialTheme.typography.headlineMedium)
                    Text("${c.savedSales.count { !it.isCollection && it.void == null }} sales",Modifier.testTag("trip-status"))
                }
                PrimaryBottomButton("Next store",{ c.open(Page.CUSTOMERS) },!c.busy,"new-sale")
                ListRow("Receipts",tag = "day-receipts",onClick = { c.open(Page.RECEIPTS) },glyph = GlyphKind.RECEIPT)
                ListRow("End day",tag = "open-close-trip",onClick = { c.open(Page.CLOSE_TRIP) },glyph = GlyphKind.TRUCK)
            }
            trip.status == "loading" -> {
                PrimaryBottomButton("Check load",{ c.open(Page.LOAD) },!c.busy,"day-check-load")
            }
            else -> PrimaryBottomButton("End day",{ c.open(Page.CLOSE_TRIP) },!c.busy,"open-close-trip")
        }
    }
}

@Composable fun StartTripScreen(c: VanController) {
    val trip = c.trip
    var truck by remember(trip?.tripId) { mutableStateOf(false) }
    var odometer by remember(trip?.tripId) { mutableStateOf("") }
    var skip by remember(trip?.tripId) { mutableStateOf<String?>(null) }
    var floatPesos by remember(trip?.tripId) { mutableStateOf("0") }
    val km = odometer.takeIf { it.isNotBlank() }?.toDoubleOrNull()
    val validKm = odometer.isBlank() || km != null && km.isFinite() && km in 0.0..10_000_000.0
    val floatCentavos = OpeningFloat.centavos(floatPesos)
    val counts = remember(trip?.tripId) { mutableStateMapOf<String,String>() }
    val actual = c.stock.associate { row ->
        val product=c.products.firstOrNull { it.productId==row.productId }
        row.productId to product?.let { VanRules.parseQuantity(counts[row.productId] ?: it.displayQuantity(row.availableBase+row.damagedBase),it.quantityScale) }
    }
    ScreenFrame("Start day",c::back,action = "Start day",actionTag = "start-trip",
        enabled = !c.busy && VanRules.canStart(trip,truck,true) && validKm && (km != null || skip != null) && OpeningFloat.valid(floatCentavos) && actual.values.all { it != null && it >= 0L },
        onAction = { c.startTrip(truck,true,"","",km,skip?.let { "Checks skipped: $it" } ?: "",checkNotNull(floatCentavos),actual.mapValues { checkNotNull(it.value) }) },message = c.message) {
        Text("Stock in",style=MaterialTheme.typography.titleMedium)
        c.stock.forEach { row -> c.products.firstOrNull { it.productId==row.productId }?.let { product ->
            LabeledField(product.name,counts[row.productId] ?: product.displayQuantity(row.availableBase+row.damagedBase),{counts[row.productId]=it},"stock-in-${row.productId}",numeric=true,maxLength=24)
        } }
        Confirmation(trip?.vehicle?.plateNumber ?: "My van",truck,{ truck = it },"confirm-truck")
        LabeledField("Opening cash",floatPesos,{ floatPesos = it },"opening-cash",numeric = true,maxLength = 12)
        LabeledField("Odometer · km",odometer,{ odometer = it },"odometer",numeric = true,maxLength = 20)
        Text("Missing a reading? Choose why.")
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf("No meter","Not available").forEach { reason ->
                FilterChip(selected = skip == reason,onClick = { skip = reason },label = { Text(reason) },modifier = Modifier.heightIn(min = 48.dp).testTag("skip-${reason.replace(' ','-')}"))
            }
        }
    }
}
