package com.sunpride.field.sell.ui

import android.graphics.BitmapFactory
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.Image
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import com.sunpride.field.sell.evidence.*
import kotlinx.coroutines.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.sunpride.field.sell.data.*

@Composable fun TruckStockScreen(c: VanController) {
    var damageProduct by remember { mutableStateOf<Product?>(null) }
    ScreenFrame("Stock",message = c.message,trailing = { SyncPill(c) }, scroll = false) {
      LazyColumn(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
       item {
        ListRow("Find a product","Search or scan · stock and price","open-products",onClick = { c.open(Page.PRODUCTS) },glyph = GlyphKind.SEARCH)
        ListRow("Product catalogue","Offline details, images and pack hierarchy","open-catalogue",onClick = { c.open(Page.CATALOGUE) },glyph = GlyphKind.BOX)
        Text("On the truck",style = MaterialTheme.typography.titleMedium,modifier = Modifier.padding(top = 4.dp))
        Text("Available stock includes saved changes on this phone.",style = MaterialTheme.typography.bodyMedium)
        if (c.sync.queued+c.sync.sending > 0) Text("Waiting for sync",Modifier.testTag("stock-pending"))
        if (c.tripClosed) Text(VanRules.stockMessage(com.sunpride.field.sell.pos.StockProblem.TRIP_CLOSED),Modifier.testTag("stock-trip-closed"))
        if (c.products.isEmpty()) Text("No truck stock available. Sync and check with your supervisor.")
       }
        itemsIndexed(c.products, key = { _, product -> product.productId }) { index,product ->
            val stock = c.stock.firstOrNull { it.productId == product.productId } ?: TruckStock(product.productId,0,0)
            Surface(Modifier.fillMaxWidth(),shape = androidx.compose.foundation.shape.RoundedCornerShape(18.dp),color = Look.card,border = androidx.compose.foundation.BorderStroke(1.dp,Look.hairline)) {
                Column(Modifier.padding(14.dp),verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically,horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Column(Modifier.weight(1f)) {
                            Text(product.name,style = MaterialTheme.typography.titleMedium)
                            Text(product.code + (if (stock.damagedBase > 0) " · Damaged ${product.displayQuantity(stock.damagedBase)} ${product.uomCode}" else ""),style = MaterialTheme.typography.bodyMedium,color = Look.muted)
                        }
                        Column(horizontalAlignment = Alignment.End) {
                            Text(product.displayQuantity(stock.availableBase),style = MaterialTheme.typography.headlineMedium,modifier = Modifier.testTag("available-$index"))
                            Text("${product.uomCode} available",style = MaterialTheme.typography.bodyMedium,color = Look.muted)
                        }
                    }
                    // VAN-083: a closed trip records no more damage.
                    if (!c.tripClosed) SecondaryButton("Record damage",{ damageProduct = product },Modifier.testTag("damage-$index"),!c.busy)
                }
            }
        }
        item { Text("This trip's damage records", style = MaterialTheme.typography.titleMedium) }
        if (c.damageRecords.isEmpty()) item { Text("No damage records synced yet.") }
        itemsIndexed(c.damageRecords) { index,record ->
            SectionCard("Damage") {
                val product = c.products.firstOrNull { it.productId == record.productId }
                Text(product?.name ?: "Product",style = MaterialTheme.typography.titleMedium)
                // The unit frozen on the record, not the product's current unit.
                Text("${record.quantityLabel} · ${VanRules.reasonLabel(record.reason)}",Modifier.testTag("damage-quantity-$index"))
                Text(record.statusLabel,Modifier.testTag("damage-status-$index"))
                record.decisionNote?.takeIf { it.isNotBlank() }?.let { Text(it,Modifier.testTag("damage-decision-$index")) }
            }
        }
      }
    }
    damageProduct?.let { product -> DamageDialog(c,product) { damageProduct = null } }
}
@Composable private fun DamageDialog(c: VanController, product: Product, onClose: () -> Unit) {
    var quantity by remember { mutableStateOf("") }
    var reason by remember { mutableStateOf<String?>(null) }
    var note by remember { mutableStateOf("") }
    var photo by remember { mutableStateOf<DamagePhoto?>(null) }
    var camera by remember { mutableStateOf(false) }
    var processing by remember { mutableStateOf(false) }
    var photoMessage by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val base = VanRules.parseQuantity(quantity,product.quantityScale)
    val rules = DamageRules.requirements(c.policy?.damagePolicy,base ?: 0,product.quantityScale,reason)
    val thumbnail by produceState<android.graphics.Bitmap?>(null,photo) {
        value = photo?.let { withContext(Dispatchers.IO) { com.sunpride.field.ui.decodePhotoFile(it.file.path, 720) } }
    }
    DisposableEffect(photo) { val old = photo; onDispose { old?.let { c.discardDamagePhoto(it.sha256) } } }
    fun captured(capture: DamageCapture) {
        camera = false; processing = true; photoMessage = null
        scope.launch {
            try { photo = c.repository.saveDamagePhoto(capture) }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) { photoMessage = VanRules.damagePhotoFailure(e) }
            finally { processing = false }
        }
    }
    Dialog(onDismissRequest = { if (!c.busy && !processing) { if (camera) camera = false else onClose() } },
        properties = DialogProperties(usePlatformDefaultWidth = false,decorFitsSystemWindows = false)) {
        if (camera) Surface(Modifier.fillMaxSize()) { DamageCameraScreen(::captured,{ camera = false },requireLocation = !(com.sunpride.field.BuildConfig.DEBUG && c.fixtureMode)) }
        else Surface(Modifier.fillMaxWidth().safeDrawingPadding().padding(16.dp).imePadding().heightIn(max = 560.dp),shape = SunprideTokens.shapes.large) {
            Column(Modifier.padding(16.dp),verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("Record damage",style = MaterialTheme.typography.titleLarge)
                Column(Modifier.weight(1f,false).verticalScroll(rememberScrollState()),verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text(product.name,style = MaterialTheme.typography.titleMedium)
                    c.message?.let { Text(it,Modifier.testTag("damage-message")) }
                    LabeledField("Quantity ${product.uomCode}",quantity,{ quantity = it },"damage-quantity",numeric = true,maxLength = 24)
                    ReasonPicker(c.policy?.damageReasons ?: emptyList(),reason,{ reason = it },"damage-reason")
                    LabeledField("Note (optional)",note,{ note = it },"damage-note")
                    if (rules.needsApproval) Text("${c.policy!!.damagePolicy!!.approvalFromUnits} units or more: a supervisor must approve this damage — photo required",Modifier.testTag("damage-photo-required"))
                    else if (rules.needsPhoto) Text("A photo is required for this reason",Modifier.testTag("damage-photo-required"))
                    if (!rules.needsApproval) Text("No supervisor approval needed for this damage.",Modifier.testTag("damage-approval"))
                    thumbnail?.let { Image(it.asImageBitmap(),"Damage photo",Modifier.fillMaxWidth().height(112.dp).testTag("damage-thumbnail"),contentScale = ContentScale.Fit) }
                    photoMessage?.let { Text(it) }
                    if (processing) Text("Preparing photo…")
                    SecondaryButton(if (photo == null) "Take photo" else "Retake",{
                        if (c.damagePhotoSource == null) camera = true else {
                            processing = true
                            scope.launch {
                                try { captured(c.damagePhotoSource.invoke()) }
                                catch (e: CancellationException) { throw e }
                                catch (_: Exception) { processing = false; photoMessage = "Could not take photo. Try again." }
                            }
                        }
                    },Modifier.testTag("damage-photo"),!c.busy && !processing)
                    if (c.trip?.status != "active" && c.trip?.startPending != true) Text("Start the trip before recording damage.")
                }
                PrimaryBottomButton("Save damage",{ c.damage(product,base!!,reason!!,note,photo?.sha256,onClose) },
                    !c.busy && !processing && (!rules.needsPhoto || photo != null) && base != null && base > 0 && reason in (c.policy?.damageReasons ?: emptyList()) && (c.trip?.status == "active" || c.trip?.startPending == true),"save-damage")
                SecondaryButton("Cancel",onClose,Modifier.testTag("cancel-damage"),!c.busy && !processing)
            }
        }
    }
}
@Composable fun CustomersScreen(c: VanController) {
    var query by remember { mutableStateOf("") }
    var nearby by remember { mutableStateOf<org.json.JSONObject?>(null) }
    var locationNote by remember { mutableStateOf<String?>(null) }
    val scope=rememberCoroutineScope()
    val context=androidx.compose.ui.platform.LocalContext.current
    fun locate() { scope.launch {
        nearby=runCatching {if(c.callLocationSource!=null) c.callLocationSource.invoke() else com.sunpride.field.sell.location.VanCallLocation.capture(context)}.getOrNull()
        locationNote=if(nearby==null) "Location unavailable. Use search." else null
    } }
    val permission=androidx.activity.compose.rememberLauncherForActivityResult(androidx.activity.result.contract.ActivityResultContracts.RequestMultiplePermissions()) {locate()}
    val filtered = remember(c.customers, query, nearby, c.routeDay) { c.customers.filter { query.isBlank() || it.name.contains(query,true) || it.code.contains(query,true) }.let { rows ->
        val fix=nearby
        val pins=c.routeDay?.optJSONArray("pins")?.let(com.sunpride.field.sell.sync.VanBootstrapCodec::objects).orEmpty()
        if(fix==null) rows else rows.sortedBy {customer ->
            val pin=pins.firstOrNull {it.getString("outletId")==customer.outletId}
            if(pin==null) Double.POSITIVE_INFINITY else android.location.Location("store").apply {latitude=pin.getDouble("latitude");longitude=pin.getDouble("longitude")}
                .distanceTo(android.location.Location("phone").apply {latitude=fix.getDouble("latitude");longitude=fix.getDouble("longitude")}).toDouble()
        }
    } }
    // IP-HOLD: carts parked for customers on this trip; recalling one opens that customer's sale with the cart back in it.
    LaunchedEffect(Unit) { c.refreshHeld() }
    val held = c.heldOf(com.sunpride.field.sell.pos.HeldCartRules.SURFACE_VAN)
    var heldOpen by remember { mutableStateOf(false) }
    val canAdd = c.policy?.routeStoreJson != null || c.policy?.walkInAllowed == true
    val routeSales = c.policy?.routeStoreJson != null
    Box(Modifier.fillMaxSize()) {
    ScreenFrame("Sell",trailing = { SyncPill(c) },message = c.message, scroll = false) {
      LazyColumn(Modifier.fillMaxSize().testTag("sell-customers"), verticalArrangement = Arrangement.spacedBy(12.dp)) {
       item {
        if (held.isNotEmpty()) ListRow("Held carts (${held.size})","Carts you parked for a customer · tap to recall","held-carts-row",onClick = { heldOpen = true },glyph = GlyphKind.RECEIPT)
        LabeledField(if(routeSales) "Search stores" else "Search customers",query,{ query = it },"customer-search",maxLength = 150)
        if(routeSales) {
            SecondaryButton(if(nearby==null) "Nearby" else "Nearby ✓",{
                if(c.callLocationSource!=null || androidx.core.content.ContextCompat.checkSelfPermission(context,android.Manifest.permission.ACCESS_FINE_LOCATION)==android.content.pm.PackageManager.PERMISSION_GRANTED) locate()
                else permission.launch(arrayOf(android.Manifest.permission.ACCESS_FINE_LOCATION,android.Manifest.permission.ACCESS_COARSE_LOCATION))
            },Modifier.testTag("nearby-stores"),!c.busy)
            locationNote?.let {Text(it)}
        }
        if (!canAdd) Text("Connect to add stores.",style = MaterialTheme.typography.bodyMedium)
       }
        (if(routeSales) listOf("all" to "Stores") else listOf("route" to "Stores","unplanned" to "More stores","walk_in" to "Added stores")).forEach { (source,label) ->
            val group = filtered.filter { source=="all" || it.source == source }.let { if (source == "route") it.sortedBy { it.sequence ?: Int.MAX_VALUE } else it }
            item(key = "heading-$source") {
                Text(label,style = MaterialTheme.typography.titleMedium)
                if (group.isEmpty()) Text(if (query.isBlank()) "No stores yet" else "No matching stores",style = MaterialTheme.typography.bodyMedium)
            }
            itemsIndexed(group, key = { _, customer -> "$source:${customer.outletId}" }) { index,customer ->
                ListRow((if (source == "route") "${customer.sequence ?: index+1}. " else "")+customer.name,
                    listOfNotNull(customer.code.takeIf { it.isNotBlank() },VanRules.sourceLabel(customer.source).takeUnless { routeSales }).joinToString(" · "),"customer-$source-$index",onClick = { c.select(customer) })
            }
        }
        // Room so the Add customer button never covers the last row.
        if (canAdd) item { Spacer(Modifier.height(AddFabListPadding)) }
      }
    }
    if (canAdd) AddFab("Add store",{ if (!c.busy) c.open(Page.WALK_IN) },tag = "add-walk-in")
    }
    if (heldOpen) HeldCartsSheet(held,cartEmpty = true,showCustomer = true,message = c.message,onRecall = { heldOpen = false; c.recallVanHeld(it) },onDiscard = { c.discardHeld(it.holdId) },onClose = { heldOpen = false })
}
@Composable fun WalkInScreen(c: VanController) {
    var name by remember { mutableStateOf("") }
    var address by remember { mutableStateOf("") }
    var contact by remember { mutableStateOf("") }
    var reason by remember { mutableStateOf("") }
    val routeStore = c.policy?.routeStoreJson != null
    ScreenFrame("Add store",c::back,action = "Save",actionTag = "save-walk-in",enabled = !c.busy && name.isNotBlank() &&
        (routeStore || c.policy?.walkInAllowed == true && reason.isNotBlank()),
        onAction = { if(routeStore) c.addRouteStore(name,address,contact) else c.walkIn(name,reason) },message = c.message) {
        LabeledField("Store name",name,{ name = it },"walk-in-name",maxLength = 150)
        if(routeStore) {
            LabeledField("Address · optional",address,{ address = it },"new-store-address",maxLength = 500)
            LabeledField("Contact · optional",contact,{ contact = it },"new-store-contact",maxLength = 100)
        } else LabeledField("Reason",reason,{ reason = it },"walk-in-reason")
    }
}
@Composable fun CustomerDetailScreen(c: VanController) {
    val customer = c.selectedCustomer
    val continuing = customer != null && c.sale?.customer?.outletId == customer.outletId
    val canSell = c.callFlow == null || c.currentCall?.optString("outletId") == customer?.outletId
    var noSale by remember(customer?.outletId) { mutableStateOf(false) }
    val elsewhere = c.openElsewhere
    ScreenFrame("Store",c::back,
        action = if (elsewhere != null) "Open that visit" else if (noSale) null else if (continuing) "Continue sale" else "Sell",
        actionTag = if (elsewhere != null) "open-blocking-visit" else "start-sale",
        enabled = !c.busy && (elsewhere != null || customer != null && canSell && VanRules.canSell(c.trip)),
        onAction = { if (elsewhere != null) c.select(elsewhere) else customer?.let(c::startSale) },message = c.message) {
        customer?.let {
            SectionCard("Store") {
                Text(it.name,style = MaterialTheme.typography.titleLarge)
                if (it.code.isNotBlank()) Text(it.code)
                it.address?.let { address -> Text(address) }
            }
        }
        VanCallPanel(c,onNoSaleChanged={noSale=it})
        RouteCollectionCard(c)
        // VAN-019: returns are taken from the customer, like a sale.
        if (customer != null) SecondaryButton(if (c.returnDraft?.customer?.outletId == customer.outletId) "Continue return" else "Add return",
            { c.startReturn(customer) },Modifier.testTag("start-return"),!c.busy && VanRules.canSell(c.trip))
        if (!VanRules.canSell(c.trip)) Text("Start the trip before selling.",style = MaterialTheme.typography.titleMedium)
        else if (c.sale != null && !continuing) Text("Starting a sale here replaces the unfinished sale for ${c.sale!!.customer.name}.",style = MaterialTheme.typography.bodyMedium)
    }
}
