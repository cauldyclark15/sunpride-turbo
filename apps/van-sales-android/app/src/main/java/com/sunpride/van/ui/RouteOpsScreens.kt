package com.sunpride.van.ui

import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.foundation.layout.heightIn
import androidx.compose.ui.unit.dp
import androidx.compose.ui.platform.testTag
import com.sunpride.van.ledger.BatchPosition
import com.sunpride.van.sync.VanBootstrapCodec
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.height
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInParent
import com.sunpride.van.storage.RouteRequirement
import com.sunpride.van.storage.RouteStep
import org.json.JSONObject

/** F-104/F-114/F-115/F-116/F-121 adapters, not a second call-flow engine. All saves are local. */
@Composable fun RouteOpsScreen(c: VanController) {
    val scope=rememberCoroutineScope()
    var saved by remember { mutableStateOf(emptyList<JSONObject>()) }
    var batches by remember { mutableStateOf(emptyList<BatchPosition>()) }
    var snapshot by remember { mutableStateOf<JSONObject?>(null) }
    var scorecard by remember { mutableStateOf<JSONObject?>(null) }
    var targets by remember {mutableStateOf(com.sunpride.catalogue.TargetProgressView())}
    var containers by remember { mutableStateOf(emptyList<JSONObject>()) }
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }
    var temperature by remember { mutableStateOf("") }
    var checkpoint by remember { mutableStateOf(if(c.trip?.status in setOf("active","reconciling","review_required") || c.trip?.startPending==true) "delivery" else "load_out") }
    var customer by remember { mutableStateOf(c.selectedCustomer?.outletId?:c.customers.firstOrNull()?.outletId?:"") }
    var container by remember(c.trip?.tripId) { mutableStateOf(ContainerSelection()) }
    var type by remember { mutableStateOf("crate") }
    var quantity by remember { mutableStateOf("") }
    var product by remember { mutableStateOf(c.products.firstOrNull()?.productId?:"") }
    var reloadQuantity by remember { mutableStateOf("") }
    var note by remember { mutableStateOf("") }
    val routeScroll=rememberScrollState()
    var coldChainTop by remember { mutableIntStateOf(0) }
    var containersTop by remember { mutableIntStateOf(0) }
    var problem by remember { mutableStateOf<RouteStep?>(null) }
    suspend fun focus(destination: RouteDestination) {
        destination.checkpoint?.let { checkpoint=it }
        if(destination.section==RouteSection.CONTAINERS) {
            container=ContainerSelection(); quantity=""
            type=containers.firstOrNull {it.isNull("quantity")}?.getString("typeCode")?:type
        }
        // Align the section at the top, not merely a tiny anchor at the bottom of the viewport.
        withFrameNanos { }
        when(destination.section) {
            RouteSection.COLD_CHAIN -> routeScroll.animateScrollTo(coldChainTop)
            RouteSection.CONTAINERS -> routeScroll.animateScrollTo(containersTop)
            null -> {}
        }
    }
    fun recover(step: RouteStep) {
        val destination=routeDestination(step)
        if(destination.page==Page.ROUTE_OPS) scope.launch { focus(destination) } else c.openRouteStep(step)
    }
    suspend fun refresh() { val next=c.repository.routeSnapshot(); saved=c.repository.routeObservations(); batches=c.repository.batchPositions();scorecard=c.repository.routeScorecard();containers=c.repository.routeContainerPosition();targets=kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO){c.repository.targetProgress(false)};snapshot=next }
    fun save(block: suspend ()->Unit) { if(busy) return; scope.launch {
        busy=true; message=null; problem=null
        try { block(); com.sunpride.van.telemetry.Telemetry.formSubmit("route_ops", com.sunpride.van.telemetry.FormResult.SUCCESS); refresh(); message="Saved on this phone. Pending sync." }
        catch(e: CancellationException) { throw e }
        catch(e: Exception) {
            com.sunpride.van.telemetry.Telemetry.caught(e); com.sunpride.van.telemetry.Telemetry.formSubmit("route_ops", com.sunpride.van.telemetry.ErrorKinds.formResult(e))
            problem=(e as? RouteRequirement)?.step
            message=UserMessages.forFailure(e,"Could not save this step. Try again, or ask your supervisor.",passLocal=true)
        }
        finally { busy=false }
    } }
    LaunchedEffect(c.trip?.tripId,c.busy,c.repository.sapMasterLifetime()) { if(!c.busy)refresh() }
    LaunchedEffect(snapshot!=null,c.routeDestination) {
        if(snapshot!=null) c.routeDestination?.let { focus(it) }
    }
    ScreenFrame("Route controls",c::back,scrollState=routeScroll,bottomContent=if(message!=null) { {
        Text(message?:"",Modifier.testTag("message"))
        RouteRecoveryButton(problem,!busy && !c.busy,::recover)
    } } else null) {
        Text("Saved on this phone. Sent at the next sync.",style=MaterialTheme.typography.bodyMedium)
        val state=snapshot?.optString("settlementState")?.takeIf { it!="null" && it.isNotEmpty() }
        if(c.tripClosed) Text(when(state) { "pending_supervisor"->"Pending supervisor";"rejected"->"Returned for correction · office follow-up needed";"posted"->"Posted";"approved_pending_sap"->"Approved · waiting for SAP";else->"Done here · waiting to sync" },Modifier.testTag("local-settlement-state"))
        scorecard?.let {card->SectionCard("Daily scorecard") {
            Text("Sales before returns · ${routeMoney(card.optString("salesCentavos"))}",Modifier.testTag("route-scorecard-sales"))
            Text("Calls · ${card.optInt("calls")} of ${card.optInt("plannedCalls")} planned stores")
            Text("Strike rate · ${if(card.isNull("strikeRateBasisPoints")) "Needs actual stop facts" else "${card.getInt("strikeRateBasisPoints")/100.0}%"}")
            Text("Drop size · ${routeMoney(card.optString("dropSizeCentavos"))}")
            Text("Returns · ${card.optInt("returnDocuments")} documents · refunded ${routeMoney(card.optString("refundsCentavos"))}")
            Text("Collected · ${routeMoney(card.optString("collectedCentavos"))}")
            Text("Cash variance · ${routeMoney(card.optString("cashVarianceCentavos"))} · stock differences ${if(card.isNull("stockVarianceLines")) "Not counted" else card.getInt("stockVarianceLines")}")
            Text("Monthly sales · ${routeMoney(card.optString("monthSalesCentavos"))} / target ${routeMoney(card.optString("monthTargetCentavos"))}")
            card.optJSONObject("prior")?.let {prior->Text("Previous trip ${prior.optString("date")} · ${routeMoney(prior.optString("salesCentavos"))}")}
            Text(if(card.optBoolean("localProjection")) "Includes work saved here and not yet reflected by the office." else "From the last authorized office snapshot.",style=MaterialTheme.typography.bodySmall)
        } }
        if(c.trip!=null){
            com.sunpride.catalogue.TargetProgressCard(targets)
            SecondaryButton("Refresh month targets",{scope.launch{busy=true;try{targets=kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO){c.repository.targetProgress(true)}}finally{busy=false}}},enabled=!busy&&!c.busy)
        }
        SectionCard("Actual stop times") {
            Choice("Stop store",customer,c.customers.map {it.outletId to it.name}) {customer=it}
            SecondaryButton("Arrived",{save {c.repository.recordStop(customer,"arrival")}},enabled=!busy && !c.tripClosed && customer.isNotBlank())
            SecondaryButton("Left store",{save {c.repository.recordStop(customer,"departure")}},enabled=!busy && !c.tripClosed && customer.isNotBlank())
            saved.filter {it.getString("kind")=="stop"}.takeLast(8).forEach {o->val f=o.getJSONObject("facts");Text("${f.getString("phase")} · ${o.optString("outletName").takeIf {it.isNotBlank() && it!="null"}?:c.customers.firstOrNull {it.outletId==f.optString("outletId")}?.name?:"Store"}")}
        }
        Box(Modifier.height(1.dp).onGloballyPositioned {coldChainTop=it.positionInParent().y.toInt()}.testTag("route-cold-chain"))
        SectionCard("Cold chain") {
            val interval=snapshot?.getJSONObject("policies")?.getJSONObject("cold_chain")?.getInt("intervalMinutes")
            Text("Record at load-out, every ${interval?:60} minutes and each delivery. Out-of-band readings go to office review.")
            Choice("Checkpoint",checkpoint,listOf("load_out" to "Load-out","interval" to "Interval","delivery" to "Delivery")) { checkpoint=it }
            if(checkpoint=="delivery") Choice("Delivery store",customer,c.customers.map { it.outletId to it.name }) { customer=it }
            LabeledField("Temperature (°C)",temperature,{temperature=it},"route-temperature",maxLength=8)
            val deci=runCatching { java.math.BigDecimal(temperature).movePointRight(1).intValueExact() }.getOrNull()
            PrimaryBottomButton("Save temperature",{save { c.repository.recordTemperature(checkNotNull(deci),checkpoint,customer.takeIf { checkpoint=="delivery" }); temperature="" }},!busy && !c.tripClosed && deci in -1000..600,"save-temperature")
            saved.filter { it.getString("kind")=="temperature" }.takeLast(8).reversed().forEach {
                val f=it.getJSONObject("facts")
                Text("${f.getInt("deciC")/10.0} °C · ${f.getString("checkpoint").replace('_',' ')} · ${if(f.optBoolean("excursion") || f.optBoolean("lateFromPrior")) "Needs quality review" else "Recorded"}")
            }
        }
        Box(Modifier.height(1.dp).onGloballyPositioned {containersTop=it.positionInParent().y.toInt()}.testTag("route-container-count"))
        SectionCard("Crates and trays") {
            Choice("Store",container.outletId,listOf("" to "On the van · physical count")+c.customers.map { it.outletId to it.name }) { container=container.at(it) }
            val types=snapshot?.getJSONObject("policies")?.getJSONObject("returnables")?.getJSONArray("items")?.let(VanBootstrapCodec::objects)?.map { it.getString("code") to it.getString("label") }?:emptyList()
            Choice("Container",type,types) {type=it}
            Choice("Movement",container.action,container.movements) {container=container.copy(action=it)}
            LabeledField("Number of containers",quantity,{quantity=it},"route-containers",numeric=true,maxLength=8)
            PrimaryBottomButton("Save container movement",{save {c.repository.recordReturnable(container.outletId.takeIf {it.isNotBlank()},type,container.action,checkNotNull(quantity.toLongOrNull()));quantity=""}},!busy && !c.tripClosed && (container.outletId.isNotBlank() || container.action=="count") && quantity.toLongOrNull()?.let {it>=0}==true,"save-containers")
            containers.forEach {row->Text("${row.optString("label",row.getString("typeCode"))} on van · ${if(row.isNull("quantity")) "Count first" else row.getString("quantity")}")}
        }
        SectionCard("Batch stock · earliest expiry first") {
            if(batches.isEmpty()) Text("No batch-tracked stock in this snapshot.")
            batches.sortedBy {it.expiresAt?:Long.MAX_VALUE}.forEach { b->
                val p=c.products.firstOrNull {it.productId==b.productId}
                Text("${p?.name?:"Product"} · ${b.batch} · ${p?.displayQuantity(b.quantityBase)?:b.quantityBase} ${p?.uomCode?:"base units"}")
                Text("${b.expiresAt?.let {java.time.Instant.ofEpochMilli(it).atZone(java.time.ZoneId.of("Asia/Manila")).toLocalDate()}?:"No expiry"} · ${b.qualityStatus} · ${b.status}",style=MaterialTheme.typography.bodySmall)
            }
        }
        SectionCard("Request a reload") {
            Choice("Product",product,c.products.map {it.productId to it.name}) {product=it}
            LabeledField("Pieces to request",reloadQuantity,{reloadQuantity=it},"reload-quantity",numeric=true)
            LabeledField("Reason",note,{note=it},"reload-note")
            PrimaryBottomButton("Save reload request",{save {val p=c.products.single {it.productId==product};c.repository.requestReload(product,checkNotNull(VanRules.parseQuantity(reloadQuantity,p.quantityScale)),note)}},!busy && !c.tripClosed && note.isNotBlank() && reloadQuantity.toLongOrNull()?.let {it>0}==true,"save-reload")
            Text("A request does not add stock. Office approval and a physical receipt are required.")
            snapshot?.optJSONArray("reloads")?.let(VanBootstrapCodec::objects)?.forEach {reload->
                val events=VanBootstrapCodec.objects(reload.getJSONArray("events"))
                val dispatched=events.firstOrNull {it.getString("kind")=="dispatched"}
                Text(if(events.any {it.getString("kind")=="received"}) "Reload received" else if(dispatched!=null) "Reload dispatched · still in transit" else "Reload awaits office approval / dispatch")
                if(dispatched!=null && events.none {it.getString("kind")=="received"}) SecondaryButton("Confirm exact dispatched quantities received",{save {c.repository.receiveReload(reload.getString("id"))}},enabled=!busy && !c.tripClosed)
            }
        }
        SectionCard("Unload and complete locally") {
            Text("Before unloading, record a current temperature, count each container type on the van, and count final stock. Count cash before Close trip. The warehouse independently checks the received stock.")
            Text("Keep unlinked or unapproved pickup bags separate. They travel on the custody manifest, not in owned or sellable stock; the office checks each bag before financial credit.")
            PrimaryBottomButton("Save unload manifest",{save {c.repository.recordUnload()}},!busy && !c.tripClosed,"save-unload")
            SecondaryButton("Close trip locally",{c.open(Page.CLOSE_TRIP)},enabled=!busy && c.stockCounted && c.cashCounted)
        }
    }
}
private fun routeMoney(value: String?): String = value?.toLongOrNull()?.let {java.text.NumberFormat.getCurrencyInstance(java.util.Locale.forLanguageTag("en-PH")).format(java.math.BigDecimal.valueOf(it,2))}?:"Not available"
/** Every option visible as a chip (no hidden dropdown menu); the picked one is filled. */
@OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
@Composable internal fun Choice(label: String,value: String,items: List<Pair<String,String>>,onChange:(String)->Unit) {
    Text(label,style=MaterialTheme.typography.labelMedium)
    androidx.compose.foundation.layout.FlowRow(horizontalArrangement=androidx.compose.foundation.layout.Arrangement.spacedBy(8.dp)) {
        items.forEach { item->FilterChip(selected=item.first==value,onClick={onChange(item.first)},label={Text(item.second)},
            modifier=Modifier.heightIn(min=48.dp).testTag("choice-${label.lowercase().replace(' ','-')}-${item.first.ifBlank {"none"}}")) }
    }
}
