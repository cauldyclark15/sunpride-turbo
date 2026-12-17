package com.sunpride.van.ui

import androidx.compose.runtime.*
import com.sunpride.van.AppEnvironment
import com.sunpride.van.VanFeatures
import com.sunpride.van.auth.*
import com.sunpride.van.data.*
import com.sunpride.van.pos.*
import com.sunpride.van.printing.*
import com.sunpride.van.storage.SavedSale
import com.sunpride.van.telemetry.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import org.json.JSONObject
import java.util.UUID

/** VAN-085: shown when the app starts without reaching the office and opens the day saved on this phone. */
internal const val OFFLINE_START = "No signal. Working from the day saved on this phone. Tap Sync now when you have signal."

/** One UI lifetime; no Activity, password persistence, identity selection, or raw error text. */
class VanController(val repository: VanRepository, val environment: AppEnvironment,
    val fixtureMode: Boolean = false,
    /** VAN-017: the one printer for this UI lifetime; the Activity selects and closes it. Tests inject a fake. */
    val printer: ReceiptPrinter = NoPrinter(),
    /** SP-0125: what this build shows (unfinished screens are hidden in release/beta). */
    val features: VanFeatures = VanFeatures.ALL,
    /** Instrumentation can inject actual JPEG bytes; never selected by an intent or available in release. */
    val damagePhotoSource: (suspend () -> com.sunpride.van.evidence.DamageCapture)? = null,
    /** SP-0137: live-location sharing during a trip; [LocationSharing.Disabled] shows nothing and never tracks. */
    val locationSharing: com.sunpride.van.location.LocationSharing = com.sunpride.van.location.LocationSharing.Disabled,
    /** F-106: instrumentation-only sample GPS seam, never selected by intents or available in release. */
    val callLocationSource: (suspend () -> org.json.JSONObject?)? = null,
    private val publicKeyLoader: suspend () -> String? = { null },
    private val fingerprintLoader: suspend () -> String = { "Unavailable" }) {
    init { require(damagePhotoSource == null || fixtureMode && com.sunpride.van.BuildConfig.DEBUG); require(callLocationSource == null || com.sunpride.van.BuildConfig.DEBUG) }
    var storePos by mutableStateOf(com.sunpride.van.storepos.StorePosState(null,null,0,0)); private set
    val storeMode: Boolean get() = storePos.config?.mode == "store"
    /** IP-P0 (SPEC 7.1): cashier-session screens. [page] stays the one page; these flags only come from [StoreSessionNav]. */
    var storeNav by mutableStateOf(StoreNav()); private set
    private fun storeNavEvent(event: StoreNavEvent) {
        val next=StoreSessionNav.reduce(StoreNav(page,storeNav.endSheet,storeNav.countUnlocked),event,storePos.shift!=null)
        storeNav=next; page=next.page
    }
    /** The sheet that shows the X reading before the blind count; only a visible sheet can unlock the count. */
    val endSessionSheet: Boolean get() = storeNav.endSheet && storePos.shift!=null
    val countUnlocked: Boolean get() = storeNav.countUnlocked && storePos.shift!=null
    fun beginOpenSession() { message=null; storeNavEvent(StoreNavEvent.OpenTapped) }
    fun requestEndSession() { message=null; storeNavEvent(StoreNavEvent.EndTapped) }
    fun cancelEndSession() = storeNavEvent(StoreNavEvent.EndCancelled)
    fun confirmEndSession() { message=null; storeNavEvent(StoreNavEvent.EndConfirmed) }
    fun openStoreShift(amount: Long) = command("Session open · float ${com.sunpride.van.pos.PosMoney.format(amount,"PHP")}", form = "till_open") {
        repository.openStoreShift(amount); formOk("till_open"); storeNavEvent(StoreNavEvent.OpenSaved)
    }
    fun closeStoreShift(amount: Long) {
        // Only the count page behind the confirmation may close the session.
        if(!countUnlocked) return
        command("Blind count saved. The office checks any difference.",failure = ::heldAware, form = "till_close", process = "close_day", step = "till_close") {
            val held = repository.heldCount(HeldCartRules.SURFACE_STORE)
            if (held > 0) throw HeldCartsBlock(HeldCartRules.closeBlock(held)!!)
            repository.closeStoreShift(amount); formOk("till_close"); Telemetry.processDone("close_day", "till_closed"); storeNavEvent(StoreNavEvent.CloseSaved)
        }
    }
    /** SP-0278: which form a till or stock action is the submit of. */
    private fun storeForm(kind: String): String? = when (kind) {
        "store.deposit" -> "till_deposit"
        "store.receive", "store.count" -> "store_stock"
        "store.customer" -> "store_customer"
        else -> null
    }
    fun saveStoreAction(kind:String,payload:org.json.JSONObject) = command("Saved securely on this phone. Sync when connected.", form = storeForm(kind)) {
        repository.storeAction(kind,payload)
        storeForm(kind)?.let(::formOk)
        if (kind == "store.deposit") Telemetry.processDone("close_day", "deposit_saved")
        page=Page.HOME
    }
    /** IP-HH1: the sale screen stays up and shows its Complete step; [onSaved] runs once the sale is durably saved. */
    fun saveStoreSale(id:String,lines:List<CartLine>,tenders:List<com.sunpride.van.storepos.StoreTransactions.Tender>,total:Long,phone:String?,pin:String?,points:Long,onSaved:()->Unit={},claim:com.sunpride.van.selling.DiscountClaim?=null) = command("Store sale saved. Printing the receipt…",failure={UserMessages.forStoreSale(it)},
        form = "store_sale", process = "sale", step = "store_checkout", ref = id) {
        // SP-0169: the office refuses a statutory discount it has switched off; never print that receipt.
        check(claim==null||com.sunpride.van.selling.PrivilegeSwitch.offered(policy)){com.sunpride.van.selling.PrivilegeSwitch.OFF_MESSAGE}
        repository.storeSale(id,lines,tenders,total,phone,pin,points,claim)
        formOk("store_sale"); Telemetry.processDone("sale", "store_saved", id)
        // IP-P0 (SPEC 6.5): the invoice prints by itself; the cashier then answers "Did it print?".
        startPrint(id,explicit=false,reason=null,store=true)
        onSaved()
    }
    /** A new store sale starts clean: the previous sale's "Store sale saved. Printing the receipt…" must not show on its Payment step. */
    fun startNewStoreSale() { message=null }
    fun switchStoreMode(pin:String) = command("POS mode updated", form = "pos_mode_switch") {repository.switchPosMode(if(storeMode)"van" else "store",pin);formOk("pos_mode_switch");page=Page.HOME}
    /** Store receipts and their print history (original, reprints, confirmed or skipped), refreshed after every print. */
    var storePrints by mutableStateOf(emptyMap<String,List<PrintAttempt>>())
        private set
    fun refreshStorePrints() { scope?.launch { storePrints=runCatching { repository.storePrintHistories() }.getOrElse { if(it is CancellationException) throw it; storePrints } } }
    /** Print a store receipt again: the original if the cashier has not confirmed a print, else a REPRINT that needs [reason]. */
    fun printStoreReceipt(id:String,reason:String?=null) {
        if (reason != null) Telemetry.formSubmit("receipt_reprint", FormResult.SUCCESS)
        startPrint(id,explicit=true,reason=reason,store=true)
    }
    var page by mutableStateOf(Page.HOME)
        private set
    var routeStep by mutableStateOf<com.sunpride.van.storage.RouteStep?>(null)
        private set
    var routeDestination by mutableStateOf<RouteDestination?>(null)
        private set
    fun openRouteStep(step: com.sunpride.van.storage.RouteStep) {
        val destination = routeDestination(step)
        open(destination.page)
        routeDestination = destination
    }
    /** A selling host sets this while the bottom bar must stay hidden (Payment and Complete). Never saved. */
    var navHidden by mutableStateOf(false)
    /** Work still waiting to leave this phone, and work the office wants a person to look at; for the small sync badge. */
    val syncWaiting: Int get() = if (storeMode) storePos.queued else sync.queued + sync.sending
    /** SP-0190: never shown to the seller; the office keeps refused work. Kept 0 so no screen counts it. */
    val syncReview: Int get() = 0
    var session by mutableStateOf(SessionState())
        private set
    var enrollment by mutableStateOf<EnrollmentState>(EnrollmentState.SignedOut)
        private set
    var trip by mutableStateOf<Trip?>(null)
        private set
    var load by mutableStateOf<Load?>(null)
        private set
    var products by mutableStateOf(emptyList<Product>())
        private set
    var customers by mutableStateOf(emptyList<Customer>())
        private set
    var prices by mutableStateOf(emptyList<PriceLine>())
        private set
    var promotions by mutableStateOf(emptyList<Promotion>())
        private set
    var stock by mutableStateOf(emptyList<TruckStock>())
    /** r6van4: per product, truck stock the office will not let leave for a sale. */
    var heldStock by mutableStateOf(emptyMap<String,Long>())
        private set
    var damageRecords by mutableStateOf(emptyList<DamageRecord>())
        private set
    var policy by mutableStateOf<VanPolicy?>(null)
        private set
    var seller by mutableStateOf<Seller?>(null)
        private set
    var sync by mutableStateOf(SyncStatus())
        private set
    /** The office has not (re)confirmed this phone's access: trip data hidden, saved work kept. */
    var onHold by mutableStateOf(false)
        private set
    /** NF-R5V-5: the office setup gap the last sync named (e.g. no payment methods); null once a sync succeeds. */
    var setupProblem by mutableStateOf<String?>(null)
        private set
    var busy by mutableStateOf(false)
        private set
    var initialized by mutableStateOf(false)
        private set
    var message by mutableStateOf<String?>(null)
        private set
    /** Show plain words on the current screen (no work done). */
    fun say(text: String) { message = text }
    var fingerprint by mutableStateOf("Loading…")
    /** Public key (never secret) an administrator pastes into phone registration. */
    var publicKey by mutableStateOf<String?>(null)
        private set
    var selectedCustomer by mutableStateOf<Customer?>(null)
        private set
    /** VAN-011: the sale being built. In memory only; [SaleDraft.saleId] makes Complete sale safe to repeat. */
    var sale by mutableStateOf<SaleDraft?>(null)
        private set
    /** True while Find product was opened from a sale: tapping a product adds it to the sale. */
    var pickingForSale by mutableStateOf(false)
        private set
    var lastReceipt by mutableStateOf<SaleReceipt?>(null)
        private set
    /** VAN-017: a print or reprint is running; Print buttons stay disabled until it finishes. */
    var printing by mutableStateOf(false)
        private set
    /** Plain-words result of the latest print, shown on Sale saved and Receipts. */
    var printMessage by mutableStateOf<String?>(null)
        private set
    /** IP-P0: the receipt whose "Did it print?" question is on screen (null = none), and whether it is a store receipt. */
    var printQuestionSaleId by mutableStateOf<String?>(null)
        private set
    /** VAN-051: why the last "Print again" did not print (the re-send limit), shown inside the "Did it print?" sheet. */
    var printQuestionNote by mutableStateOf<String?>(null); private set
    private var printQuestionStore by mutableStateOf(false)
    /** The latest print outcome in this session, for the printer check screen. */
    var lastPrint by mutableStateOf<LastPrint?>(null)
        private set
    /** Sales saved on the current trip with their print history (Receipts page and Sale saved). */
    var savedSales by mutableStateOf(emptyList<SavedSale>())
        private set
    /** VAN-022: the trip's cash is counted on this phone, so selling has stopped. */
    var cashCounted by mutableStateOf(false)
        private set
    /** VAN-023: the trip's physical stock is counted on this phone, so stock changes have stopped. */
    var stockCounted by mutableStateOf(false)
        private set
    /** VAN-022: what Count cash shows; refreshed whenever the page opens or a count is saved. */
    var cashSummary by mutableStateOf<com.sunpride.van.storage.CashSummary?>(null)
        private set
    /** Count cash draft; [CashDraft.reconciliationId] makes Save cash count safe to tap twice. In memory only. */
    var cashDraft by mutableStateOf(CashDraft(CashReconciliationRules.newReconciliationId()))
        private set
    /** Count stock draft; [StockDraft.reconciliationId] makes Save count safe to tap twice. In memory only. */
    var stockSummary by mutableStateOf<com.sunpride.van.pos.StockSummary?>(null)
        private set
    var batchCountPositions by mutableStateOf(emptyList<com.sunpride.van.ledger.BatchPosition>())
        private set
    var stockDraft by mutableStateOf(StockDraft(StockReconciliationRules.newCountId()))
        private set
    /** VAN-024: the trip is closed on this phone; nothing more is recorded on it. */
    var tripClosed by mutableStateOf(false)
    var closeOffice by mutableStateOf(com.sunpride.van.pos.CloseOffice.NOT_CLOSED)
        private set
    /** VAN-024: what Close trip shows; refreshed whenever the page opens, after a sync and after closing. */
    var closeSummary by mutableStateOf<TripCloseSummary?>(null)
        private set
    /** Close trip form; [CloseDraft.closeId] makes Close trip safe to tap twice. In memory only. */
    var closeDraft by mutableStateOf(CloseDraft(TripCloseRules.newCloseId()))
        private set
    private var scope: CoroutineScope? = null
    /** SP-0137: what the seller sees about location sharing (Today indicator, consent page). */
    var sharing by mutableStateOf(com.sunpride.van.location.SharingState.NOT_ON_TRIP)
        private set
    /** SP-0137: the seller agreed to location sharing on this phone. */
    var locationConsented by mutableStateOf(false)
        private set
    /** SP-0137: live-location pings waiting on this phone. */
    var pendingPings by mutableIntStateOf(0)
        private set
    private var storeScope: com.sunpride.van.storage.StoreScope? = null
    /** Start trip waiting for the consent page to be answered. */
    private var pendingStart: (suspend () -> Unit)? = null
    private var syncFailureNotice: SyncFailureNotice? = null
    private fun rememberSyncFailure(text: String): String {
        if (text == UserMessages.NO_PAYMENT_METHODS) setupProblem = text
        syncFailureNotice=SyncFailureNotice(text,System.currentTimeMillis())
        return text
    }
    private fun acceptSyncStatus(status: SyncStatus) {
        sync=status
        refreshAcceptWaiting()
        val notice=syncFailureNotice
        if (notice != null && notice.resolved(status) && message==notice.text) {
            message=null; syncFailureNotice=null
        }
    }

    /** SP-0278: phone registration as a process: waiting for the office, then done (or the office removed the phone). */
    private fun trackPhone(state: EnrollmentState) {
        when (state) {
            EnrollmentState.Unregistered -> if (!Telemetry.processOpen("register")) Telemetry.process("register", "awaiting_office", TelemetryIds.STARTED)
            EnrollmentState.Removed -> Telemetry.process("register", "removed", TelemetryIds.FAILED, errorCode = "phone_removed")
            is EnrollmentState.Ready -> if (Telemetry.processOpen("register")) Telemetry.processDone("register", "registered")
            EnrollmentState.SignedOut -> {}
        }
    }

    suspend fun run(restore: Boolean = true): Unit = coroutineScope {
        scope = this
        launch { repository.sessionState.collect { session = it; refreshSharing() } }
        launch { repository.enrollmentState.collect { enrollment = it; trackPhone(it); refreshSharing() } }
        launch { repository.passwordChangeRequired.collect { mustChangePassword = it } }
        launch { repository.officeUpdateRequested.collect { officeUpdate = it; if (it && !Telemetry.processOpen("app_update")) Telemetry.process("app_update", "prompted", TelemetryIds.STARTED) } }
        launch { repository.currentTrip.collect { trip = it; refreshSharing() } }
        launch { repository.load.collect { load = it } }
        launch { repository.products.collect { products = it } }
        launch { repository.customers.collect { customers = it } }
        launch { repository.priceLines.collect { prices = it } }
        launch { repository.promotions.collect { promotions = it } }
        launch { repository.truckStock.collect { stock = it } }
        launch { repository.heldStock.collect { heldStock = it } }
        launch { repository.policy.collect { policy = it } }
        launch { repository.storePos.collect { value ->
            val changed=storePos.config?.mode != value.config?.mode
            storePos=value
            if(changed) { page=Page.HOME; storeNav=StoreNav(); sale=null; selectedCustomer=null; callFlow=null; currentCall=null }
        } }
        launch { repository.damageRecords.collect { damageRecords = it } }
        launch { repository.seller.collect { seller = it } }
        launch { repository.syncStatus.collect(::acceptSyncStatus) }
        launch { repository.onHold.collect { onHold = it } }
        launch { repository.cashCounted.collect { cashCounted = it } }
        launch { repository.stockCounted.collect { stockCounted = it } }
        launch { repository.tripClosed.collect { tripClosed = it; refreshSharing() } }
        launch { repository.closeOffice.collect { closeOffice = it } }
        launch { repository.storeScope.collect { storeScope = it; refreshSharing() } }
        launch { repository.pendingPings.collect { pendingPings = it } }
        launch { fingerprint = try { fingerprintLoader() } catch (_: Exception) { "Unavailable. Check again." } }
        launch { publicKey = try { publicKeyLoader() } catch (_: Exception) { null } }
        if (restore) {
            busy = true
            // VAN-085: the day saved on this phone opens as soon as it is read, without waiting for the office
            // (offline, every request first runs into its timeout). The start-up check and sync carry on behind it.
            val cachedDay = launch { repository.currentTrip.first { it != null }; if (!initialized) { initialized = true; busy = false; refreshSharing() } }
            try {
                repository.restoreSession()
                if (repository.enrollmentState.value is EnrollmentState.Ready && !repository.restoredOffline) { repository.syncNow(); setupProblem = null }
                else if (repository.restoredOffline) message = OFFLINE_START
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                Telemetry.caught(e)
                // A sync refusal is not a connection problem; say what actually happened.
                message = rememberSyncFailure(if (e is com.sunpride.van.sync.VanSyncFailure) syncMessage(e)
                    else AuthMessages.forFailure(e,"Could not connect. Saved work stays on this phone. Try again."))
            }
            finally { cachedDay.cancel(); busy = false; initialized = true; refreshSharing() }
        } else { initialized = true; refreshSharing() }
        awaitCancellation()
    }
    private fun command(success: String? = null,
        /** SP-0130: sign-in and registration pass [AuthMessages] so a wrong password reads as one. */
        failure: (Exception) -> String = { UserMessages.forFailure(it) },
        /** SP-0278: the form and process this action submits; a failure is reported against them (a success is reported by the action itself). */
        form: String? = null, process: String? = null, step: String = "save", ref: String? = null,
        block: suspend () -> Unit) {
        if (busy) return
        scope?.launch {
            busy = true; message = null; submittedForm = null; routeStep = null
            try { block(); if (success != null) message = success }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                Telemetry.caught(e)
                if (form != null && submittedForm != form) Telemetry.formSubmit(form, ErrorKinds.formResult(e))
                if (process != null) Telemetry.processFailed(process, step, e, ref)
                // Debug builds only: type, code and frames, never the message (it can echo server text).
                if (com.sunpride.van.BuildConfig.DEBUG) android.util.Log.w("SunprideVan","command failed: ${e.javaClass.simpleName} " +
                    "${(e as? com.sunpride.van.sync.VanSyncFailure)?.code ?: ""} at " + e.stackTrace.take(8).joinToString(" < ") { "${it.className.substringAfterLast('.')}.${it.methodName}:${it.lineNumber}" })
                routeStep = (e as? com.sunpride.van.storage.RouteRequirement)?.step
                message = failure(e)
            }
            finally { busy = false }
        }
    }
    /** SP-0278: the form whose success the running [command] already reported, so a later failure in the same action is not a second submit. */
    private var submittedForm: String? = null
    private fun formOk(form: String) { submittedForm = form; Telemetry.formSubmit(form, FormResult.SUCCESS) }
    /** SP-0278: a refused or failed attempt: the form stays open and says why, by the rule's fixed code. */
    private fun formRefused(form: String, result: String, vararg codes: Pair<String, String>) {
        codes.forEach { (field, code) -> Telemetry.formFieldError(form, field, code) }
        Telemetry.formSubmit(form, result, codes.map { it.first }.distinct())
    }
    /** SP-0278: the cart's draft-held fields, for `form_abandon.filled_fields`. */
    private fun trackSale() {
        val d = sale ?: return
        Telemetry.formFilled("sale", buildList {
            add("customer"); if (d.lines.isNotEmpty()) add("items"); if (d.manualDiscount != null) add("discount")
            if (d.priceOverride != null) add("price_override"); if (d.creditOverride != null) add("credit_exception"); if (d.claim != null) add("discount_claim")
        })
    }
    private fun trackReturn() {
        val d = returnDraft ?: return
        Telemetry.formFilled("return", buildList { if (d.lines.isNotEmpty()) add("items"); if (d.originalSaleId != null) add("original_sale") })
    }
    /** SP-0278: pages that are a step of a process; moving between pages starts or abandons the process. */
    private fun pageChanged(from: Page, to: Page) {
        try {
            fun inSale(p: Page) = p == Page.SALE || p == Page.CHECKOUT || (p == Page.PRODUCTS && pickingForSale)
            val saleId = sale?.saleId
            if (inSale(from) && !inSale(to) && to != Page.SALE_DONE) {
                Telemetry.formLeave("sale"); Telemetry.processAbandonIfOpen("sale", "left", saleId)
            }
            if (!inSale(from) && inSale(to) && saleId != null) {
                Telemetry.formStart("sale"); trackSale(); Telemetry.process("sale", "cart", TelemetryIds.STARTED, saleId)
            }
            if (to == Page.CHECKOUT && from != Page.CHECKOUT && saleId != null) Telemetry.process("sale", "checkout", TelemetryIds.STARTED, saleId)
            val old = FLOW_STEPS[from]; val next = FLOW_STEPS[to]
            val ref = { process: String -> if (process == "return") returnDraft?.returnId else null }
            if (old != null && next?.first != old.first) Telemetry.processAbandonIfOpen(old.first, old.second, ref(old.first))
            if (next != null && from != to) Telemetry.process(next.first, next.second, TelemetryIds.STARTED, ref(next.first))
        } catch (_: Exception) { /* telemetry never breaks navigation */ }
    }
    /** Plain words for a failed sync; saved work is never lost by a failed sync. */
    internal fun syncMessage(e: Exception): String = when (e) {
        is com.sunpride.van.sync.VanSyncFailure -> UserMessages.forCode(e.code) ?: "The office could not take this work yet. Your work is kept here. Try again."
        is com.sunpride.van.auth.AuthFailure -> e.text
        is com.sunpride.van.auth.NativeApiFailure -> UserMessages.forFailure(e)
        else -> "Could not sync. Your work is kept here. Try again."
    }
    fun open(next: Page) {
        // The cash count is reachable only through End session -> confirmation; the open form only when no session is open.
        if (!StoreSessionNav.mayOpen(next,storeNav,storePos.shift!=null)) return
        if (next != Page.STORE_CLOSE) storeNav = StoreNav(next)
        val from = page
        page = next; message = null; routeStep = null; routeDestination = null
        pageChanged(from, next)
        if (next == Page.RECEIPTS) { printMessage = null; refreshReceipts() }
        if (next == Page.STORE_RECEIPTS) refreshStorePrints()
        if (next == Page.CASH) refreshCash()
        if (next == Page.STOCK_COUNT) refreshStock()
        if (next == Page.CLOSE_TRIP) refreshClose()
    }
    fun back() {
        Telemetry.noteBack()
        val target = when (page) {
            Page.CHANGE_PASSWORD -> Page.ACCOUNT
            Page.WALK_IN, Page.CUSTOMER -> Page.CUSTOMERS
            Page.CHECKOUT -> Page.SALE
            Page.SALE -> Page.CUSTOMER
            Page.RETURN -> Page.CUSTOMER
            Page.STOCK_COUNT -> Page.HOME
            Page.LOCATION_CONSENT -> if (pendingStart != null) Page.START else Page.HOME
            Page.PRODUCTS -> if (pickingForSale && sale != null) Page.SALE else Page.STOCK
            Page.CATALOGUE -> Page.STOCK
            else -> Page.HOME
        }
        if (page == Page.PRODUCTS) pickingForSale = false
        if (page == Page.LOCATION_CONSENT) pendingStart = null
        open(target)
    }
    var callFlow by mutableStateOf<org.json.JSONObject?>(null); private set
    var currentCall by mutableStateOf<org.json.JSONObject?>(null); private set
    private suspend fun refreshCall() {
        val selected = selectedCustomer ?: return
        val config = repository.callConfig(selected.outletId)
        val current = repository.openCall()
        if (selectedCustomer?.outletId == selected.outletId) { callFlow = config; currentCall = current }
    }
    fun select(customer: Customer) {
        selectedCustomer = customer; callFlow = null; currentCall = null; open(Page.CUSTOMER)
        scope?.launch { runCatching { refreshCall() } }
    }
    fun recordCallFlow(kind: String, context: android.content.Context, options: org.json.JSONObject) {
        val selected = selectedCustomer ?: return
        if (busy) return
        scope?.launch {
            busy=true; message=null
            try {
                val fix=if (callLocationSource != null) callLocationSource.invoke() else com.sunpride.van.location.VanCallLocation.capture(context)
                repository.recordCall(kind,selected.outletId,fix,options)
                refreshCall(); message="Call saved on this phone. Sync sends it to the office."
                Telemetry.formSubmit("call_record", FormResult.SUCCESS)
            } catch(e: CancellationException) { throw e }
              catch(e: com.sunpride.callflow.CallFlowRefused) { message=UserMessages.forFailure(e,UserMessages.DEFAULT,passLocal=true); formRefused("call_record", FormResult.VALIDATION_FAILED, "call" to "refused") }
              catch(e: Exception) { Telemetry.caught(e); Telemetry.formSubmit("call_record", ErrorKinds.formResult(e)); message="Could not save call. Check the required fields and sync for access." }
            finally { busy=false }
        }
    }
    fun requestCallGeofence(reason: String, started: Boolean) {
        val selected=selectedCustomer ?: return
        if (busy) return
        scope?.launch {
            busy=true
            try { repository.requestCallGeofence(selected.outletId,reason,if (started) "geofence_end" else "geofence_start"); message="Sent for supervisor approval. Sync after approval and try again with a fresh location." }
            catch (e: CancellationException) { throw e }
            catch (_: Exception) { message="Connect to request approval. No call action was recorded." }
            finally { busy=false }
        }
    }
    fun recordCallFlowStep(options: org.json.JSONObject) {
        val selected=selectedCustomer ?: return
        if (busy) return
        scope?.launch {
            busy=true; message=null
            try { repository.recordCall("call.step",selected.outletId,null,options); refreshCall(); message="Call activity saved on this phone."; Telemetry.formSubmit("call_record", FormResult.SUCCESS) }
            catch(e: CancellationException) { throw e }
            catch(e: com.sunpride.callflow.CallFlowRefused) { message=UserMessages.forFailure(e,UserMessages.DEFAULT,passLocal=true); formRefused("call_record", FormResult.VALIDATION_FAILED, "call" to "refused") }
            catch(e: Exception) { Telemetry.caught(e); Telemetry.formSubmit("call_record", ErrorKinds.formResult(e)); message="Could not save stock check. Sync for access and try again." }
            finally { busy=false }
        }
    }
    fun signIn(email: String, password: String) = command(failure = { AuthMessages.forFailure(it,AuthMessages.SIGN_IN_FALLBACK) },
        form = "sign_in", process = "sign_in", step = "submit") {
        Telemetry.process("sign_in", "submit", TelemetryIds.STARTED)
        repository.signIn(email.trim(),password)
        formOk("sign_in"); Telemetry.processDone("sign_in", "signed_in")
        if (!repository.passwordChangeRequired.value && repository.enrollmentState.value is EnrollmentState.Ready) repository.syncNow()
    }
    var companySignInPending by mutableStateOf(false)
        private set
    /** SP-0187: the office reset this password; only the Set a new password screen shows until it is changed. */
    var mustChangePassword by mutableStateOf(false)
        private set
    /** True when the temporary password from this sign-in is still in memory, so it is not asked for again. */
    val hasTemporaryPassword: Boolean get() = repository.hasTemporaryPassword
    fun setNewPassword(current: String?, next: String, confirm: String) = command(failure = {
        (it as? PasswordChangeFailure)?.problem?.words ?: AuthMessages.forFailure(it,"Could not change your password. Try again shortly.")
    }, form = "set_password") {
        repository.setNewPassword(current,next,confirm)
        formOk("set_password")
        page = Page.HOME
        message = "Password changed. Use your new password next time you sign in."
        if (repository.enrollmentState.value is EnrollmentState.Ready) runCatching { repository.syncNow() }
    }
    fun updateCompanyWaiting(value: Boolean) { companySignInPending=value }
    fun companyKey(): org.json.JSONObject = repository.companyKey()
    fun replacementCode(): org.json.JSONObject = repository.replacementCode()
    fun sapMasters(refresh: Boolean): org.json.JSONObject? = repository.sapMasters(refresh)
    fun sapMasterLifetime(): String? = repository.sapMasterLifetime()
    var officeUpdate by mutableStateOf(false); private set
    fun dismissOfficeUpdate() { Telemetry.processAbandonIfOpen("app_update", "dismissed"); officeUpdate=false }
    /** "Download update": the person accepted; the update itself is carried out by the account page's update panel. */
    fun openOfficeUpdate() { Telemetry.process("app_update", "download_opened", TelemetryIds.STARTED); officeUpdate=false; open(Page.ACCOUNT) }
    fun phonePulse() = command { repository.phoneControls(); officeUpdate=repository.officeUpdateRequested.value }
    fun appUpdates(): com.sunpride.integrity.AppUpdateClient = repository.appUpdates()
    fun signCompanyMessage(message: String): String = repository.signCompanyMessage(message)
    fun companySignIn(tokens: org.json.JSONObject) = command(process = "sign_in", step = "company") {
        Telemetry.process("sign_in", "company", TelemetryIds.STARTED)
        repository.companySignIn(tokens)
        Telemetry.processDone("sign_in", "signed_in")
        if(repository.enrollmentState.value is EnrollmentState.Ready) repository.syncNow()
    }
    fun changePassword(current: String, next: String, confirm: String) = command(failure = {
        (it as? PasswordChangeFailure)?.problem?.words ?: "Could not change your password. Try again shortly."
    }, form = "change_password") {
        repository.changePassword(current,next,confirm)
        formOk("change_password")
        page = Page.ACCOUNT
        message = "Password changed. Your other sign-ins have ended."
    }
    fun signOut() = command { stopSharing(); repository.signOut(); Telemetry.signedOut(); page = Page.HOME; storeNav = StoreNav(); sale = null; pickingForSale = false; lastReceipt = null; savedSales = emptyList(); printMessage = null; returnDraft = null; lastReturn = null; cashSummary = null; cashDraft = CashDraft(CashReconciliationRules.newReconciliationId()); stockSummary = null; stockDraft = StockDraft(StockReconciliationRules.newCountId()); closeSummary = null; closeDraft = CloseDraft(TripCloseRules.newCloseId()) }
    fun checkAgain() = command(failure = { AuthMessages.forFailure(it,AuthMessages.CHECK_FALLBACK) }) { repository.refreshEnrollment(); officeUpdate=repository.officeUpdateRequested.value; if (repository.enrollmentState.value is EnrollmentState.Ready) repository.syncNow() }
    private var quietSyncing = false
    private var quietSyncAt: Long? = null
    /** IP-INT3FIX: a quiet download of the office's stock and prices for the open store sale grid (see StoreStockRefresh). No busy flag, no message. */
    fun refreshStoreStock() {
        val now = System.currentTimeMillis()
        if (!com.sunpride.van.storepos.StoreStockRefresh.due(quietSyncAt, now, busy, quietSyncing)) return
        if (repository.enrollmentState.value !is EnrollmentState.Ready) return
        quietSyncing = true; quietSyncAt = now
        scope?.launch {
            try { repository.syncNow(); setupProblem = null }
            catch (e: CancellationException) { throw e }
            catch (_: Exception) { /* offline is normal on a route; the grid keeps the last download */ }
            finally { quietSyncing = false }
        }
    }
    /** IP-INT3FIX: a cart edit answers the unexplained banner left by an earlier action (it is not about the cart). */
    fun dismissGenericMessage() { if (UserMessages.isGeneric(message)) message = null }
    fun syncNow() = command("Sync finished.",failure = { rememberSyncFailure(syncMessage(it)) }) { repository.syncNow() }
    // Pending state is read from the store (VanRules.status), never from a stale one-off message.
    fun confirmLoad(lines: List<LoadActual>) = command(form = "load_check", process = "load", step = "confirm") {
        repository.confirmLoad(lines); formOk("load_check"); Telemetry.processDone("load", "confirmed")
    }
    fun startTrip(truck: Boolean, route: Boolean, driver: String, helper: String, odometer: Double?, note: String, openingFloatCentavos: Long = 0L) {
        val start: suspend () -> Unit = {
            check(VanRules.canStart(trip,truck,route))
            repository.startTrip(truck,route,driver.takeIf { it.isNotBlank() },helper.takeIf { it.isNotBlank() },odometer,note.takeIf { it.isNotBlank() },openingFloatCentavos)
            formOk("start_trip")
            page = Page.HOME
            refreshSharing()
        }
        // SP-0137: the one-time location consent comes first; the trip starts whatever the answer.
        if (locationSharing.enabled && storeScope != null && !(locationConsented && locationSharing.permitted())) {
            if (busy) return
            pendingStart = start; open(Page.LOCATION_CONSENT)
        } else command(form = "start_trip") { start() }
    }
    /**
     * SP-0137: recompute location sharing from the trip, consent and Android permission, and start or stop the
     * service. Tracking happens only while signed in on a registered phone with the trip on the road.
     */
    fun refreshSharing() {
        val sc = storeScope
        val ready = session.signedIn && enrollment is EnrollmentState.Ready && sc != null
        locationConsented = sc != null && locationSharing.enabled && locationSharing.consented(sc)
        val permitted = locationSharing.enabled && locationSharing.permitted()
        // SP-0278: the location permission changed in Settings while the app was away.
        if (locationSharing.enabled) { if (lastLocationPermitted != null && lastLocationPermitted != permitted) Telemetry.permission("location", if (permitted) "granted" else "denied"); lastLocationPermitted = permitted }
        sharing = if (!locationSharing.enabled || !ready) com.sunpride.van.location.SharingState.NOT_ON_TRIP
            else com.sunpride.van.location.SharingRules.state(trip,tripClosed,locationConsented,permitted)
        // Never decide before the saved trip and session are read: a stale "no trip" would end sharing.
        if (!initialized || !locationSharing.enabled) return
        locationSharing.update(sc,ready && com.sunpride.van.location.TripTracking.shouldTrack(true,trip,tripClosed,locationConsented,permitted))
    }
    private var lastLocationPermitted: Boolean? = null
    private fun stopSharing() { if (locationSharing.enabled) locationSharing.update(storeScope,false) }
    /** Today's "Location sharing" row: the consent page (also to turn it off). */
    fun openLocationSharing() { pendingStart = null; open(Page.LOCATION_CONSENT) }
    /** The seller agreed; the screen then asks Android for the location permission and calls [finishLocationConsent]. */
    fun acceptLocationSharing(onReady: () -> Unit = {}) = changeLocationConsent(true,onReady)
    /** Stop locally immediately, including offline; notify the office without ever re-enabling locally. */
    fun withdrawLocationSharing() = changeLocationConsent(false,::finishLocationConsent)
    private fun changeLocationConsent(accepted: Boolean, onReady: () -> Unit) {
        val sc=storeScope ?: return
        if (busy) return
        if (!accepted) { locationSharing.setConsent(sc,false); refreshSharing() }
        scope?.launch {
            busy=true; message=null
            var saved=false
            try {
                repository.setLocationConsent(accepted)
                if (accepted) locationSharing.setConsent(sc,true)
                refreshSharing(); saved=true
            } catch (e: CancellationException) { throw e }
              catch (_: Exception) { message=if (accepted) "Could not reach the office. Location sharing is still off. Connect and try again."
                  else "Location sharing is off on this phone. Could not tell the office yet. Connect and try again." }
            finally { busy=false }
            if (saved) { Telemetry.formSubmit("location_consent", FormResult.SUCCESS); onReady() }
        }
    }
    /** After the consent page: run a waiting Start trip, else back to Today. */
    fun finishLocationConsent() {
        refreshSharing()
        val start = pendingStart; pendingStart = null
        if (start != null) { page = Page.START; command { start() } }
        else { open(Page.HOME); if (locationConsented && !locationSharing.permitted()) message = LOCATION_OFF_MESSAGE }
    }
    fun damage(product: Product, qty: Long, reason: String, note: String, photoSha256: String? = null, onSaved: () -> Unit) = command(form = "damage_report") {
        try {
            if (!repository.canRemove(product.productId,qty)) {
                message = if (tripClosed) VanRules.stockMessage(StockProblem.TRIP_CLOSED) else if (stockCounted) VanRules.stockMessage(StockProblem.STOCK_COUNTED) else "Not enough stock on the truck"
                formRefused("damage_report", FormResult.VALIDATION_FAILED, "quantity" to if (tripClosed) "trip_closed" else if (stockCounted) "stock_counted" else "not_enough_stock")
            } else {
                repository.recordDamage(product.productId,qty,reason,note.takeIf { it.isNotBlank() },photoSha256)
                formOk("damage_report")
                message = "Damage saved on this phone."; onSaved()
            }
        } catch (e: StockRefused) { message = VanRules.stockMessage(e.problem); formRefused("damage_report", FormResult.VALIDATION_FAILED, "quantity" to e.problem.name.lowercase()) }
    }
    fun discardDamagePhoto(sha: String) { scope?.launch { runCatching { repository.discardDamagePhoto(sha) } } }
    var retailCall by mutableStateOf<com.sunpride.retail.RetailCall?>(null); private set
    var retailSaved by mutableStateOf(false); private set
    var retailLoaded by mutableStateOf(false); private set
    fun refreshRetail() = scope?.launch {
        val draft=sale ?: return@launch
        try {
            val call=repository.retailCall(draft.customer.outletId)
            val saved=repository.retailSaved(draft.saleId)
            if(sale?.saleId==draft.saleId){retailCall=call;retailSaved=saved;retailLoaded=true}
        } catch (cancelled: kotlinx.coroutines.CancellationException) { throw cancelled }
        catch (_: Exception) { if(sale?.saleId==draft.saleId){retailCall=null;retailSaved=false;retailLoaded=false;message="Could not open the downloaded MSL. Reopen this call after signing in."} }
    }
    fun saveRetail(answers: List<com.sunpride.retail.ShelfAnswer>,quantities: Map<String,Long>) = command {
        val draft=checkNotNull(sale);val call=checkNotNull(retailCall)
        repository.saveRetail(call,draft.saleId,answers,quantities)
        if(sale?.saleId==draft.saleId){
            for((id,qty) in quantities) if(qty>0)setSaleLine(id,maxOf(draft.lines.firstOrNull {it.productId==id}?.quantityBase ?: 0L,qty))
            retailSaved=true;message="Availability saved. Absent products are proposed on this editable order."
        }
    }
    fun startSale(customer: Customer) {
        if (tripClosed) {
            message = TRIP_CLOSED_MESSAGE
            return
        }
        if (!VanRules.canSell(trip)) {
            message = VanRules.checkoutMessage(CheckoutProblem.TRIP_NOT_SELLING,null)
            return
        }
        if (cashCounted) {
            message = VanRules.checkoutMessage(CheckoutProblem.CASH_COUNTED,null)
            return
        }
        if (stockCounted) {
            message = VanRules.checkoutMessage(CheckoutProblem.STOCK_COUNTED,null)
            return
        }
        if (sale?.customer?.outletId != customer.outletId) {
            // SP-0278: a draft for another customer is dropped for good: that sale was never finished.
            sale?.let { Telemetry.formLeave("sale"); Telemetry.processAbandonIfOpen("sale", "replaced", it.saleId) }
            discountEpoch++;discountMessage=null;sale = SaleDraft(CheckoutRules.newSaleId(),customer,emptyList())
        }
        selectedCustomer = customer; retailCall=null; retailSaved=false; retailLoaded=false; open(Page.SALE)
        refreshRetail()
    }
    fun continueSale() { sale?.let { selectedCustomer = it.customer; open(Page.SALE) } }
    fun pickProduct() { pickingForSale = true; open(Page.PRODUCTS) }
    /** Adds to the line for this product (one line per product); a quantity of zero removes the line. */
    fun addToSale(productId: String, quantityBase: Long) {
        val draft = sale ?: return
        val current = draft.lines.firstOrNull { it.productId == productId }?.quantityBase ?: 0L
        setSaleLine(productId,Math.addExact(current,quantityBase))
        pickingForSale = false; open(Page.SALE)
    }
    fun setSaleLine(productId: String, quantityBase: Long) {
        val draft = sale ?: return
        val lines = if (quantityBase <= 0) draft.lines.filterNot { it.productId == productId }
            else if (draft.lines.any { it.productId == productId }) draft.lines.map { if (it.productId == productId) it.copy(quantityBase = quantityBase) else it }
            else draft.lines + CartLine(productId,quantityBase)
        sale = draft.copy(lines = lines,manualDiscount=draft.manualDiscount?.copy(lineMinor=draft.manualDiscount.lineMinor.filterKeys{id->lines.any{it.productId==id}},requestId=UUID.randomUUID().toString(),approval=null),priceOverride=draft.priceOverride?.let{it.copy(unitMinor=it.unitMinor.filterKeys{id->lines.any{it.productId==id}},authorization=it.authorization.copy(requestId=UUID.randomUUID().toString(),approval=null))},creditOverride=draft.creditOverride?.copy(requestId=UUID.randomUUID().toString(),approval=null))
        discountMessage=null
        discountEpoch++
        trackSale()
    }

    // ---------------------------------------------------------------- IP-HH2: discount claim, split tender, till day, van day
    private var lockoutRef: com.sunpride.van.security.PinLockout? = null
    /** Wrong-PIN bookkeeping (5 wrong = 10 minutes locked, per person). The app attaches the preferences-backed one at start. */
    val lockout: com.sunpride.van.security.PinLockout get() = lockoutRef ?: com.sunpride.van.security.PinLockout(com.sunpride.van.security.MemoryLockoutStorage()).also { lockoutRef = it }
    fun installLockout(l: com.sunpride.van.security.PinLockout) { lockoutRef = l }
    private fun pinWords(key: String): String? = lockout.lockedForMs(key).takeIf { it > 0 }?.let { "Too many wrong PINs. Try again in ${com.sunpride.van.security.PinLockout.words(it)}." }
    private fun wrongPin(key: String): String = if (lockout.recordFailure(key)) "Too many wrong PINs. Locked for ${com.sunpride.van.security.PinLockout.words(10 * 60_000L)}." else "That PIN was not accepted. ${lockout.triesLeft(key)} tries left."

    /** The server's check of the discount (online only): the phone's own figures stand when it cannot be reached. */
    sealed interface ClaimPreview {
        data object None : ClaimPreview
        data object Checking : ClaimPreview
        data class Matches(val totalMinor: Long) : ClaimPreview
        data class Differs(val serverMinor: Long, val phoneMinor: Long) : ClaimPreview
        data object Offline : ClaimPreview
    }
    var claimPreview by mutableStateOf<ClaimPreview>(ClaimPreview.None)
        private set
    fun setClaim(claim: com.sunpride.van.selling.DiscountClaim?) {
        sale = sale?.copy(claim = claim); claimPreview = ClaimPreview.None; discountEpoch++; discountMessage = null; if (claim != null) previewClaim()
        trackSale()
    }
    fun previewClaim() {
        val draft = sale ?: return; val claim = draft.claim ?: return
        val quote = cartQuote() ?: return; val legal = quote.legal ?: return
        val facts = saleContext().taxFacts ?: return
        val orgUnit = runCatching { JSONObject(checkNotNull(policy?.fiscalJson)).getJSONObject("authority").getString("orgUnitId") }.getOrNull() ?: return
        val lines = quote.lines.map { q -> val tax = facts(q,draft.customer.priceListId) ?: return
            JSONObject().put("productId",q.product.productId).put("description",q.product.name).put("grossCentavos",q.grossMinor).put("promoDiscountCentavos",q.discountMinor)
                .put("taxTreatment",tax.treatment).put("taxBasisPoints",tax.vatBps) }
        val body = JSONObject().put("surface","van").put("orgUnitId",orgUnit).apply { trip?.route?.routeId?.let { put("routeId",it) } }
            .put("discountClaim",claim.json("privilegeDiscountMinor","vatRemovedMinor",null)).put("lines",org.json.JSONArray(lines))
        val signature = draft.saleId to (claim to draft.lines)
        claimPreview = ClaimPreview.Checking
        scope?.launch {
            val result = runCatching { repository.claimPreview(body).getJSONObject("totals").getLong("total") }
            if (sale?.let { it.saleId to (it.claim to it.lines) } != signature) return@launch
            claimPreview = result.fold({ server -> if (server == legal.total) ClaimPreview.Matches(server) else ClaimPreview.Differs(server,legal.total) }, { if (it is CancellationException) throw it; ClaimPreview.Offline })
        }
    }

    /** Van day: the truck this phone belongs to, the crew and the load to accept (null on an older server or a phone with no truck). */
    val vanDay: com.sunpride.van.vanday.VanDayInfo? get() = policy?.vanDay
    var acceptWaiting by mutableStateOf(false)
        private set
    /** Name of the person who just took over the phone here, until the office's own list shows them. */
    var crewPending by mutableStateOf<String?>(null)
        private set
    /** The sales saved on this trip (Today's next store reads them). */
    fun refreshSavedSales() { scope?.launch { savedSales = runCatching { repository.savedSales() }.getOrDefault(savedSales) } }
    fun refreshAcceptWaiting() { val id = trip?.tripId; scope?.launch { acceptWaiting = id != null && runCatching { repository.acceptWaiting(id) }.getOrDefault(false) } }
    fun acceptLoad(counts: Map<String, com.sunpride.van.vanday.AcceptCount>, note: String?) = command("Your count is saved on this phone. Sync sends it to the office.",
        form = "load_accept", process = "load", step = "accept") {
        repository.acceptLoad(checkNotNull(vanDay) { "No load to accept" },counts,note); formOk("load_accept"); Telemetry.processDone("load", "accepted"); acceptWaiting = true; page = Page.HOME
    }
    /** Crew member takes over the phone with their PIN. No sign-out, no change to the phone's registration. [onResult] gets null on success, else the words to show. */
    fun switchCrew(member: com.sunpride.van.vanday.CrewMember, pin: String, onResult: (String?) -> Unit) {
        val key = "crew:${member.profileId}"
        pinWords(key)?.let { Telemetry.formSubmit("crew_switch", FormResult.VALIDATION_FAILED, listOf("pin")); onResult(it); return }
        val info = vanDay ?: run { Telemetry.formSubmit("crew_switch", FormResult.VALIDATION_FAILED); onResult("No van day on this phone yet. Sync first."); return }
        if (busy) return
        scope?.launch {
            busy = true
            try {
                if (repository.switchCrew(info,member,pin)) { lockout.reset(key); crewPending = member.name; message = "${member.name} is on the phone. Sync tells the office."; Telemetry.formSubmit("crew_switch", FormResult.SUCCESS); onResult(null) }
                else { formRefused("crew_switch", FormResult.VALIDATION_FAILED, "pin" to "wrong_pin"); onResult(wrongPin(key)) }
            } catch (e: CancellationException) { throw e } catch (e: Exception) { Telemetry.caught(e); Telemetry.formSubmit("crew_switch", ErrorKinds.formResult(e)); onResult(UserMessages.forFailure(e)) } finally { busy = false }
        }
    }

    /** Till movement with its reason; a supervisor's PIN approves the kinds that need one. [onResult] gets null on success, else the words to show. */
    fun saveCash(kind: com.sunpride.van.storepos.CashKind, amountCentavos: Long, reason: com.sunpride.van.storepos.CashReason, note: String,
        supervisor: com.sunpride.van.storepos.Supervisor?, pin: String, onResult: (String?) -> Unit) {
        val tracked = submitTracker("till_cash_movement", onResult)
        val payload = runCatching { com.sunpride.van.storepos.TillPayloads.cash(kind,amountCentavos,reason.code,note) }.getOrElse { tracked("Check the amount."); return }
        runSupervised("store.cash",payload,kind.overrideKind,if (kind.hasAmount) amountCentavos.toString() else "0",kind.supervisor,supervisor,pin,"${kind.label} saved. Sync sends it to the office.",tracked)
    }
    /** Z reading for the day: every session closed first, a supervisor's PIN, then printed from this phone. */
    fun saveZ(supervisor: com.sunpride.van.storepos.Supervisor?, pin: String, onResult: (String?) -> Unit) {
        val tracked = submitTracker("till_z_reading", onResult)
        scope?.launch {
            // IP-HOLD: parked carts stop the Z reading until they are recalled or discarded.
            val held = runCatching { repository.heldCount(HeldCartRules.SURFACE_STORE) }.getOrDefault(0)
            HeldCartRules.closeBlock(held, "read Z")?.let { tracked(it); return@launch }
            runSupervised("store.read",JSONObject().put("kind","z"),"z_reading","0",true,supervisor,pin,"Z reading saved. Sync sends it to the office.",tracked)
        }
    }
    /** SP-0278: wraps a result callback (null = saved, else the words shown) so the form's submit is reported once, whichever way it ends. */
    private fun submitTracker(form: String, onResult: (String?) -> Unit): (String?) -> Unit = { text ->
        Telemetry.formSubmit(form, if (text == null) FormResult.SUCCESS else FormResult.VALIDATION_FAILED)
        onResult(text)
    }
    private fun runSupervised(kind: String, payload: JSONObject, overrideKind: String?, amount: String, needs: Boolean, supervisor: com.sunpride.van.storepos.Supervisor?, pin: String, success: String, onResult: (String?) -> Unit) {
        if (busy) return
        scope?.launch {
            busy = true; message = null
            try {
                if (!needs) { repository.storeAction(kind,payload); message = success; onResult(null); return@launch }
                val sup = supervisor ?: run { onResult("Choose the supervisor who approves this."); return@launch }
                val key = "sup:${sup.profileId}"
                pinWords(key)?.let { onResult(it); return@launch }
                if (repository.storeSupervised(kind,payload,checkNotNull(overrideKind),amount,sup,pin)) { lockout.reset(key); message = success; onResult(null) } else onResult(wrongPin(key))
            } catch (e: CancellationException) { throw e } catch (e: Exception) { onResult(UserMessages.forFailure(e)) } finally { busy = false }
        }
    }
    /** X reading: any time, nothing stops. Saved for the office to number, and printed from what this phone holds. */
    fun readX(doc: com.sunpride.van.printing.ReceiptDocument) = command("X reading saved. Sync sends it to the office.") {
        repository.storeAction("store.read",JSONObject().put("kind","x")); printReading(doc)
    }
    fun printReading(doc: com.sunpride.van.printing.ReceiptDocument) {
        val s = scope ?: return
        s.launch {
            printMessage = "Printing…"
            printMessage = try { when (val r = printer.print(doc)) {
                is com.sunpride.van.printing.PrintResult.Success -> "Sent to the printer."
                else -> "Could not print. Check the printer and try again." } }
                catch (e: CancellationException) { throw e } catch (_: Exception) { "Could not print. Check the printer and try again." }
        }
    }
    fun cancelSale() {
        sale?.let { Telemetry.formLeave("sale", AbandonReason.NAVIGATE); Telemetry.processAbandonIfOpen("sale", "cancelled", it.saleId) }
        discountEpoch++;discountMessage=null;sale = null; pickingForSale = false; open(Page.HOME)
    }
    /** VAN-012 credit sold here / references used; refreshed when Checkout opens (the store re-checks while saving). */
    var paymentFacts by mutableStateOf(com.sunpride.van.storage.PaymentFacts())
        private set
    suspend fun refreshPaymentFacts() { paymentFacts = runCatching { repository.paymentFacts() }.getOrDefault(com.sunpride.van.storage.PaymentFacts()) }
    fun saleContext(now: Long = System.currentTimeMillis()): CheckoutContext =
        CheckoutContext(VanRules.canSell(trip) && session.signedIn,customers,products,com.sunpride.van.pos.HeldStock.sellable(stock,heldStock),prices,policy,now,trip?.serviceDate,
            paymentFacts.creditUsedMinor,paymentFacts.usedReferences,cashCounted,promotions,stockCounted,
            taxFacts = policy?.fiscalJson?.let { com.sunpride.van.fiscal.FiscalTax.facts(JSONObject(it),now) },
            capRemaining = com.sunpride.van.selling.PrivilegeCap.remainingFn(policy?.privilegeCap,paymentFacts.capUsedMinor,now))
    fun quote(payment: PaymentInput, split: SplitPayment? = null): CheckoutResult? = sale?.let { CheckoutRules.evaluate(CheckoutRequest(it.saleId,it.customer.outletId,it.lines,payment,it.manualDiscount,it.priceOverride,it.creditOverride,it.claim,split),saleContext()) }
    /** Lines and total of the cart alone, before a payment is entered. */
    fun cartQuote(ignoreManual:Boolean=false,ignorePrices:Boolean=false): CheckoutQuote? = sale?.let { CheckoutRules.cartQuote(CheckoutRequest(it.saleId,it.customer.outletId,it.lines,PaymentInput(PaymentMethod.CASH.code),if(ignoreManual)null else it.manualDiscount,if(ignorePrices)null else it.priceOverride,it.creditOverride,it.claim),saleContext()) }
    /** F-124: retire every cart-bound grant when another financial fact changes. */
    fun setSalePrices(input:SalePriceOverride?){
        sale=sale?.let{d->d.copy(priceOverride=input?.copy(authorization=input.authorization.copy(reason=input.authorization.reason.trim(),requestId=UUID.randomUUID().toString(),approval=null)),manualDiscount=d.manualDiscount?.copy(requestId=UUID.randomUUID().toString(),approval=null),creditOverride=null)}
        discountEpoch++;financialMessage=null;discountMessage=null
        if (input != null) Telemetry.formSubmit("sale_price_override", FormResult.SUCCESS); trackSale()
    }
    fun setCreditExceptionReason(reason:String){sale=sale?.copy(creditOverride=FinancialOverride(reason=reason));discountEpoch++;financialMessage=null;trackSale()}
    var financialMessage by mutableStateOf<String?>(null)
        private set
    private fun financialInput(kind:String)=if(kind=="price")sale?.priceOverride?.authorization else sale?.creditOverride
    private fun financialRequest(input:FinancialOverride?=null,kind:String="price"):CheckoutRequest {
        val d=checkNotNull(sale)
        return CheckoutRequest(d.saleId,d.customer.outletId,d.lines,PaymentInput("cash"),d.manualDiscount,if(kind=="price"&&input!=null)d.priceOverride?.copy(authorization=input)else d.priceOverride,if(kind=="credit"&&input!=null)input else d.creditOverride)
    }
    private fun financialFacts(kind:String)=sale?.let{d->cartQuote()?.let{SaleAdjustments.facts(kind,financialRequest(kind=kind),it.lines,saleContext())}}
    private fun financialFingerprint(kind:String)=financialFacts(kind)?.let{com.sunpride.integrity.OfflineApproval.factsHash(it)}
    private fun setFinancialInput(kind:String,input:FinancialOverride){sale=sale?.let{d->if(kind=="price")d.copy(priceOverride=d.priceOverride?.copy(authorization=input))else d.copy(creditOverride=input)}}
    fun requestCartOverride(kind:String)=command{
        require(kind in listOf("price","credit"));val epoch=++discountEpoch;val input=checkNotNull(financialInput(kind));val request=financialRequest(kind=kind)
        val quote=checkNotNull(cartQuote());val facts=checkNotNull(financialFacts(kind));val fingerprint=financialFingerprint(kind);val valid=repository.fiscalLifetime()
        val fiscal=JSONObject(checkNotNull(policy?.fiscalJson));val a=fiscal.getJSONObject("authority")
        val amount=if(kind=="price")SaleAdjustments.priceAmount(request,quote.lines,saleContext())else quote.totalMinor
        val response=repository.fiscalRequest("overrides/request",JSONObject().put("id",input.requestId).put("expectedRequesterId",a.getString("profileId")).put("orgUnitId",a.getString("orgUnitId")).put("kind",kind)
            .put("channel",fiscal.getJSONObject("customerChannels").getString(checkNotNull(request.customerId))).put("amountCentavos",amount.toString()).put("reason",input.reason.trim()).put("facts",facts))
        check(valid()&&epoch==discountEpoch&&financialInput(kind)?.requestId==input.requestId&&financialFingerprint(kind)==fingerprint){"The cart changed; request this exception again"}
        financialMessage=if(response.getBoolean("requiresSecond"))"$kind request saved. Another person must approve this exact cart."else"$kind reason recorded within your current authority. Sync checks it again."
    }
    fun checkCartOverride(kind:String)=command{
        require(kind in listOf("price","credit"));val epoch=++discountEpoch;val input=checkNotNull(financialInput(kind));val fingerprint=financialFingerprint(kind);val valid=repository.fiscalLifetime()
        val response=try{repository.fiscalRequest("overrides/status",JSONObject().put("id",input.requestId))}catch(e:Exception){if(epoch==discountEpoch&&financialFingerprint(kind)==fingerprint&&e is NativeApiFailure&&e.status in 400..499)setFinancialInput(kind,input.copy(approval=null,denied=true));throw e}
        check(valid()&&epoch==discountEpoch&&financialInput(kind)?.requestId==input.requestId&&financialFingerprint(kind)==fingerprint){"The cart changed; request this exception again"}
        if(!response.isNull("grant"))acceptCartOverride(kind,response.getString("grant"),true)else{
            val status=response.getString("status");setFinancialInput(kind,input.copy(approval=null,denied=status!="within_own_limit"));financialMessage="$kind: "+when(status){"within_own_limit"->"Reason recorded within your authority.";"rejected"->"The office refused this request.";"consumed"->"Already used. Check the saved invoice.";else->"Waiting for another authorized person."}
        }
    }
    fun acceptCartOverride(kind:String,token:String,renewed:Boolean=false){
        val input=financialInput(kind)?:return;val q=cartQuote()?:return;val updated=input.copy(approval=token.trim(),denied=input.denied&&!renewed)
        val problem=SaleAdjustments.authorize(kind,financialRequest(updated,kind),q.lines,saleContext());discountEpoch++
        if(problem!=null){setFinancialInput(kind,input.copy(approval=null,denied=true));financialMessage=VanRules.checkoutMessage(problem,null);return};setFinancialInput(kind,updated);financialMessage="$kind approval matches this cart. SAP and current authority are still checked on sync."
    }
    var sapCreditMessage by mutableStateOf<String?>(null)
        private set
    private fun sapCreditSummary(response:JSONObject)=when(response.getString("phase")){
        "approved"->"${if(response.optString("source")=="sample")"SAMPLE · " else ""}SAP approved this exact invoice. Its ordinary account limit is unchanged."
        "rejected"->"Credit control or SAP refused this request. The invoice remains unsaved."
        "awaiting_sap"->"Finance approved; awaiting SAP. This does not yet permit the invoice."
        else->"Waiting for a different Finance approver. This does not yet permit the invoice."
    }
    /** F-404 report earlier credit first; the provider never approves an unknown phone backlog. */
    fun requestSapCredit(reason:String)=command{
        require(reason.trim().length in 3..300){"Enter a credit exception reason"}
        val draft=checkNotNull(sale);repository.syncNow();refreshPaymentFacts()
        check(sale?.saleId==draft.saleId&&(paymentFacts.creditUsedMinor[draft.customer.outletId]?:0L)==0L){"Sync or resolve earlier credit invoices before requesting another exception"}
        val quote=checkNotNull(cartQuote());val snapshot=checkNotNull(CreditExposure.view(draft.customer,saleContext()));val code=checkNotNull(snapshot.customerCode)
        val epoch=discountEpoch;val valid=repository.fiscalLifetime()
        val key=UUID.nameUUIDFromBytes(("SAP-credit|${draft.saleId}|${quote.totalMinor}|${reason.trim()}").toByteArray(Charsets.UTF_8)).toString()
        val body=JSONObject().put("customerCode",code).put("outletId",draft.customer.outletId).put("amountCentavos",quote.totalMinor).put("sourceType","van_sale").put("sourceId",draft.saleId).put("tripId",checkNotNull(trip).tripId).put("idempotencyKey",key).put("reason",reason.trim())
        val answer=repository.creditException("request-override",body,draft.saleId,quote.totalMinor){valid()&&epoch==discountEpoch&&sale?.saleId==draft.saleId&&cartQuote()?.totalMinor==quote.totalMinor}
        sapCreditMessage=sapCreditSummary(answer)
    }
    fun checkSapCredit()=command{
        val draft=checkNotNull(sale);val quote=checkNotNull(cartQuote());val row=checkNotNull(SapCreditExceptions.state(draft.saleId,saleContext()))
        val epoch=discountEpoch;val valid=repository.fiscalLifetime();val code=checkNotNull(CreditExposure.view(draft.customer,saleContext())?.customerCode)
        val answer=repository.creditException("exception/status",JSONObject().put("id",row.getString("id")).put("customerCode",code),draft.saleId,quote.totalMinor){valid()&&epoch==discountEpoch&&sale?.saleId==draft.saleId&&cartQuote()?.totalMinor==quote.totalMinor}
        sapCreditMessage=sapCreditSummary(answer)
    }
    /** F-112: check the current cart through the existing SAP gateway, not a local credit calculator. */
    fun checkSaleCredit()=command{
        val draft=checkNotNull(sale);val quote=checkNotNull(cartQuote());val valid=repository.fiscalLifetime()
        val view=checkNotNull(CreditExposure.view(draft.customer,saleContext()))
        val code=checkNotNull(view.customerCode)
        repository.checkCredit(JSONObject().put("outletId",draft.customer.outletId).put("customerCode",code).put("amountCentavos",quote.totalMinor))
        check(valid()&&sale?.saleId==draft.saleId){"The sale changed while credit was checked"}
        message="Credit refreshed. Complete sale still checks the current snapshot; SAP confirms the saved invoice on sync."
    }
    var discountMessage by mutableStateOf<String?>(null)
        private set
    private var discountEpoch=0L
    fun setSaleDiscounts(input:ManualDiscountInput?){
        sale=sale?.let{d->d.copy(manualDiscount=input?.copy(reason=input.reason.trim(),requestId=UUID.randomUUID().toString(),approval=null),priceOverride=d.priceOverride?.let{it.copy(authorization=it.authorization.copy(requestId=UUID.randomUUID().toString(),approval=null))},creditOverride=d.creditOverride?.copy(requestId=UUID.randomUUID().toString(),approval=null))}
        discountMessage=null
        discountEpoch++
        if (input != null) Telemetry.formSubmit("sale_discount", FormResult.SUCCESS); trackSale()
    }
    private fun discountFingerprint():String?=sale?.let{draft->cartQuote()?.let{com.sunpride.integrity.OfflineApproval.factsHash(ManualDiscounts.facts(draft.saleId,draft.customer.outletId,it.lines))}}
    fun requestDiscountApproval()=command{
        val epoch=++discountEpoch
        val draft=checkNotNull(sale);val quote=checkNotNull(cartQuote());val fingerprint=discountFingerprint()
        val input=draft.manualDiscount?:ManualDiscountInput(reason="Applied governed promotion",requestId=draft.saleId)
        val fiscal=JSONObject(checkNotNull(policy?.fiscalJson));val authority=fiscal.getJSONObject("authority")
        val valid=repository.fiscalLifetime()
        val response=repository.fiscalRequest("overrides/request",JSONObject().put("id",input.requestId).put("expectedRequesterId",authority.getString("profileId")).put("orgUnitId",authority.getString("orgUnitId"))
            .put("kind","discount").put("channel",fiscal.getJSONObject("customerChannels").getString(draft.customer.outletId))
            .put("amountCentavos",ManualDiscounts.amount(quote.lines).toString()).put("reason",ManualDiscounts.reason(input))
            .put("facts",ManualDiscounts.facts(draft.saleId,draft.customer.outletId,quote.lines)))
        check(epoch==discountEpoch&&valid()&&sale?.saleId==draft.saleId&&discountFingerprint()==fingerprint&&(sale?.manualDiscount?.requestId?:draft.saleId)==input.requestId){"The cart changed; request approval again"}
        sale=checkNotNull(sale).copy(manualDiscount=input)
        discountMessage=if(response.getBoolean("requiresSecond"))"Request saved. The office must approve this exact cart; use Check approval." else "Reason recorded within your authority. The transaction is checked again on sync."
    }
    fun checkDiscountApproval()=command{
        val epoch=++discountEpoch
        val draft=checkNotNull(sale);val id=draft.manualDiscount?.requestId?:draft.saleId
        val fingerprint=discountFingerprint();val valid=repository.fiscalLifetime()
        val response=try{repository.fiscalRequest("overrides/status",JSONObject().put("id",id))}catch(error:Exception){
            if(epoch==discountEpoch&&sale?.saleId==draft.saleId&&discountFingerprint()==fingerprint&&error is NativeApiFailure&&error.status in 400..499){
                discountEpoch++;sale=sale?.copy(manualDiscount=(sale?.manualDiscount?:ManualDiscountInput(reason="Applied governed promotion",requestId=id)).copy(approval=null,denied=true))
            }
            throw error
        }
        check(epoch==discountEpoch&&valid()&&sale?.saleId==draft.saleId&&discountFingerprint()==fingerprint&&(sale?.manualDiscount?.requestId?:draft.saleId)==id){"The cart changed; request approval again"}
        if(!response.isNull("grant"))acceptDiscountApproval(response.getString("grant"),renewed=true)
        else {
            val status=response.getString("status")
            sale=sale?.copy(manualDiscount=(sale?.manualDiscount?:ManualDiscountInput(reason="Applied governed promotion",requestId=id)).copy(approval=null,denied=status!="within_own_limit"))
            discountMessage=when(status){"rejected"->"The office refused this discount. Change the cart or ask for a new decision.";"consumed"->"This approval was already used. Check the saved invoice before trying again.";"within_own_limit"->"Within your authority; sync checks the current rule again.";else->"Still waiting for a second person in the office."}
        }
    }
    fun pasteDiscountApproval(token:String)=acceptDiscountApproval(token,false)
    private fun acceptDiscountApproval(token:String,renewed:Boolean){
        val draft=sale?:return;val quote=cartQuote()?:return
        discountEpoch++
        if(token.isBlank()||ManualDiscounts.amount(quote.lines)==0L){discountMessage="Paste an approval for a discounted cart first.";return}
        val old=draft.manualDiscount?:ManualDiscountInput(reason="Applied governed promotion",requestId=draft.saleId)
        val input=old.copy(approval=token.trim(),denied=old.denied&&!renewed)
        val problem=ManualDiscounts.authorize(CheckoutRequest(draft.saleId,draft.customer.outletId,draft.lines,PaymentInput("cash"),input,draft.priceOverride,draft.creditOverride),quote.lines,saleContext())
        if(problem!=null){discountMessage=VanRules.checkoutMessage(problem,null);return}
        sale=draft.copy(manualDiscount=input);discountMessage="Approval matches this cart. Changes, expiry or withdrawn authority can still refuse sync."
    }
    /** Payment methods the office allows (cash only until the policy says otherwise). */
    val paymentMethods: List<PaymentMethod> get() = policy?.paymentMethods ?: PaymentMethod.CASH_ONLY
    /** The store validates again in the saving transaction; a refusal keeps the cart so the seller can fix it. */
    fun completeSale(payment: PaymentInput, expectedTotalMinor: Long, split: SplitPayment? = null) = command(form = "sale", process = "sale", step = "checkout", ref = sale?.saleId) {
        val draft = checkNotNull(sale)
        Telemetry.formField("sale", "payment_method", true)
        try {
            val receipt = repository.completeSale(CheckoutRequest(draft.saleId,draft.customer.outletId,draft.lines,payment,draft.manualDiscount,draft.priceOverride,draft.creditOverride,draft.claim,split),expectedTotalMinor)
            formOk("sale"); Telemetry.processDone("sale", "saved", draft.saleId)
            lastReceipt = receipt; sale = null; page = Page.SALE_DONE; printMessage = null
            // VAN-017: the sale is saved first; the receipt prints after, and a printer problem never touches the sale.
            startPrint(receipt.saleId,explicit = false,reason = null)
        } catch (e: CheckoutRefused) {
            message = e.issues.joinToString("\n") { issue -> VanRules.checkoutMessage(issue.problem,issue.productId?.let { id -> products.firstOrNull { it.productId == id }?.name }) }
            formRefused("sale", FormResult.VALIDATION_FAILED, *e.issues.map { (if (it.productId != null) "items" else "checkout") to it.problem.name.lowercase() }.distinct().toTypedArray())
        }
    }
    fun recordCollection(paymentId: String,saleId: String,amount: Long,method: String,reference: String?,onSaved: () -> Unit) = command(form = "collection") {
        repository.recordCollection(paymentId,saleId,amount,method,reference)
        formOk("collection")
        savedSales=repository.savedSales();refreshPaymentFacts();onSaved()
        message="Collection and Official Receipt saved on this phone. Preview before printing; sync for office confirmation."
    }
    /** [onVoided] runs only after the void is saved, so a refused code keeps the dialog (and what was typed) open. */
    fun voidSale(saleId: String, reason: String?, note: String?, code: String?, onVoided: () -> Unit = {}) = command(form = "sale_void") {
        try {
            repository.voidSale(saleId,reason,note,code)
            formOk("sale_void")
            onVoided()
            message = "Sale voided. The stock is back on the truck."
            savedSales = repository.savedSales()
            refreshPaymentFacts()
            startPrint(saleId,explicit = false,reason = null)
        } catch (e: VoidRefused) { message = VanRules.voidMessage(e.problem); formRefused("sale_void", FormResult.VALIDATION_FAILED, "form" to e.problem.name.lowercase()) }
    }
    // IP-HOLD: carts parked on this phone. Local only; they block closing the till, the Z reading and the trip until recalled or discarded.
    var heldCarts by mutableStateOf(emptyList<HeldCart>()); private set
    var heldAutoRecall by mutableStateOf<HeldCart?>(null); private set
    fun refreshHeld() { scope?.launch { heldCarts = runCatching { repository.heldCarts(HeldCartRules.SURFACE_STORE) + repository.heldCarts(HeldCartRules.SURFACE_VAN) }.getOrElse { if (it is CancellationException) throw it; heldCarts } } }
    fun heldOf(surface: String): List<HeldCart> = heldCarts.filter { it.surface == surface }
    fun holdCart(surface: String, name: String?, note: String?, customer: Customer?, lines: List<HeldLine>, totalLabel: String, done: (String?) -> Unit) {
        val s = scope ?: return done("Try again in a moment.")
        s.launch {
            try {
                repository.holdCart(surface, name, note, customer?.outletId, customer?.name, lines, totalLabel)
                Telemetry.formSubmit("hold_cart", FormResult.SUCCESS)
                // NF-R5V-3: a discount claim, manual discount or override belongs to the held cart's customer, not the next cart.
                if (surface == com.sunpride.van.pos.HeldCartRules.SURFACE_VAN) sale?.let {
                    // SP-0278: the cart is parked, not lost: the sale form closes as a saved draft.
                    Telemetry.formLeave("sale", AbandonReason.SAVED_DRAFT); Telemetry.processAbandonIfOpen("sale", "held", it.saleId)
                    sale = it.afterHold(CheckoutRules.newSaleId()); discountEpoch++; discountMessage = null; claimPreview = ClaimPreview.None
                }
                refreshHeld(); done(null)
            }
            catch (e: CancellationException) { throw e } catch (e: IllegalStateException) { Telemetry.formSubmit("hold_cart", FormResult.VALIDATION_FAILED); done(e.message ?: "Could not hold this cart.") } catch (e: Exception) { Telemetry.caught(e); Telemetry.formSubmit("hold_cart", FormResult.ERROR); done(UserMessages.forFailure(e)) }
        }
    }
    fun discardHeld(holdId: String) { scope?.launch { runCatching { repository.discardHeld(holdId) }; refreshHeld() } }
    fun discardAllHeld(surface: String) { scope?.launch { runCatching { repository.discardAllHeld(surface) }; refreshHeld() } }
    /** A recalled cart is back in the cart: the parked copy is gone. */
    fun heldRecalled(holdId: String) { if (heldAutoRecall?.holdId == holdId) heldAutoRecall = null; discardHeld(holdId) }
    /** Van: pick a parked cart from the customer list; its customer's sale opens and the cart is brought back into it. */
    fun recallVanHeld(cart: HeldCart) {
        val customer = customers.firstOrNull { it.outletId == cart.customerId } ?: run { message = "That customer is not on this trip any more. Discard the cart."; return }
        heldAutoRecall = cart
        startSale(customer)
        if (page != Page.SALE) heldAutoRecall = null
    }
    private fun heldAware(e: Exception): String = if (e is HeldCartsBlock) e.message ?: "Held carts must be dealt with first." else UserMessages.forFailure(e)
    // IP-REFUND (van): refund items of a saved sale. [refundId] is made when the sheet opens, so a retry after a failure never refunds twice.
    var refundModel by mutableStateOf<RefundSheetModel?>(null); private set
    var refundError by mutableStateOf<String?>(null); private set
    var refundDone by mutableStateOf<com.sunpride.van.storage.RefundResult?>(null); private set
    var refundsBySale by mutableStateOf(emptyMap<String, Long>()); private set
    private var refundSaleId: String? = null
    private var refundId: String = ""
    fun refreshRefunds() { val id = trip?.tripId ?: return; scope?.launch { refundsBySale = runCatching { repository.refundsMade(id) }.getOrDefault(emptyList()).groupBy { it.saleId }.mapValues { (_, v) -> v.sumOf { it.totalMinor } } } }
    fun openRefund(saleId: String) {
        scope?.launch {
            try {
                val ctx = repository.refundContext(saleId)
                refundSaleId = saleId; refundId = java.util.UUID.randomUUID().toString(); refundError = null
                Telemetry.formShown("refund"); Telemetry.formStart("refund"); Telemetry.process("return", "refund", TelemetryIds.STARTED, refundId)
                refundModel = RefundSheetModel(ctx.receiptNumber, ctx.customerName, ctx.receipt, ctx.lines, ctx.prior, ctx.policy, ctx.problem ?: if (ctx.fullyRefunded) "Everything on this receipt is already refunded." else null, ctx.refundNumber, ctx.refundedMinor)
            } catch (e: CancellationException) { throw e } catch (e: com.sunpride.van.storage.RefundNotAllowed) { message = e.message } catch (e: Exception) { Telemetry.caught(e); message = UserMessages.forFailure(e) }
        }
    }
    fun cancelRefund() {
        Telemetry.formLeave("refund", AbandonReason.BACK); Telemetry.processAbandonIfOpen("return", "cancelled", refundId.ifEmpty { null })
        refundModel = null; refundError = null; refundSaleId = null
    }
    fun confirmRefund(sub: RefundSubmission) {
        val saleId = refundSaleId ?: run { refundError = "This refund is no longer open. Close it and open Refund items again."; return }
        if (busy) { refundError = "Still saving. Wait a moment."; return }
        val s = scope ?: run { refundError = "The app is not ready. Close it and open it again."; return }
        s.launch {
            busy = true; refundError = null
            try {
                val result = repository.recordRefund(com.sunpride.van.storage.RefundRequest(refundId, saleId, sub.picks, sub.reason.code, sub.note, sub.expectedMinor, sub.code.takeIf { it.isNotBlank() }))
                refundModel = null; refundSaleId = null; refundDone = result
                Telemetry.formSubmit("refund", FormResult.SUCCESS); Telemetry.processDone("return", "refunded", refundId)
                refreshRefunds()
                printRefundSlip(result.refundId, reprint = false)
            } catch (e: CancellationException) { throw e } catch (e: com.sunpride.van.storage.RefundNotAllowed) {
                refundError = e.message?.takeIf { it.isNotBlank() } ?: REFUND_FAILED; formRefused("refund", FormResult.VALIDATION_FAILED, "items" to "not_allowed")
            }
            catch (e: Throwable) { Telemetry.caught(e); Telemetry.formSubmit("refund", FormResult.ERROR); refundError = UserMessages.forFailure(e, REFUND_FAILED) } finally { busy = false }
        }
    }
    fun printRefundSlip(refundId: String, reprint: Boolean = true) {
        val s = scope ?: return
        s.launch {
            val facts = runCatching { repository.refundSlip(refundId) }.getOrNull()
            if (facts == null) printMessage = "Could not find that refund slip." else printRefundFacts(facts, reprint)
        }
    }
    fun finishRefund() { refundDone = null; printMessage = null; refreshReceipts() }
    // IP-REFUND (till): the same sheet at the register; a supervisor's PIN approves above the office's amount.
    var storeRefundModel by mutableStateOf<RefundSheetModel?>(null); private set
    var storeRefundError by mutableStateOf<String?>(null); private set
    var storeRefundDone by mutableStateOf<RefundSlipFacts?>(null); private set
    private var storeRefundSale: String? = null
    private var storeRefundId: String = ""
    fun openStoreRefund(receipt: JSONObject) {
        val config = storePos.config ?: return
        val ctx = com.sunpride.van.storepos.StoreRefunds.context(config, storePos.rows, receipt, storePos.shift != null, receipt.optString("_status") == "voided")
        storeRefundSale = receipt.getString("saleId"); storeRefundId = UUID.randomUUID().toString(); storeRefundError = null
        Telemetry.formStart("store_refund"); Telemetry.process("return", "store_refund", TelemetryIds.STARTED, storeRefundId)
        storeRefundModel = RefundSheetModel(receipt.getString("receiptNumber"), receipt.optString("customer").ifEmpty { null }, receipt, ctx.lines, ctx.prior, ctx.policy,
            ctx.problem ?: if (ctx.fullyRefunded) "Everything on this receipt is already refunded." else null, ctx.refundNumber, ctx.refundedMinor)
    }
    fun cancelStoreRefund() {
        Telemetry.formLeave("store_refund", AbandonReason.BACK); Telemetry.processAbandonIfOpen("return", "cancelled", storeRefundId.ifEmpty { null })
        storeRefundModel = null; storeRefundError = null; storeRefundSale = null
    }
    fun confirmStoreRefund(sub: RefundSubmission) {
        // Never a silent tap: every early exit tells the cashier in the sheet.
        val saleId = storeRefundSale ?: run { storeRefundError = "This refund is no longer open. Close it and open Refund items again."; return }
        if (busy) { storeRefundError = "Still saving. Wait a moment."; return }
        val s = scope ?: run { storeRefundError = "The app is not ready. Close it and open it again."; return }
        s.launch {
            busy = true; storeRefundError = null
            try {
                val sup = sub.supervisor
                val key = sup?.let { "sup:${it.profileId}" }
                key?.let { pinWords(it) }?.let { storeRefundError = it; return@launch }
                val slip = repository.storeRefund(storeRefundId, saleId, sub.picks, sub.reason.code, sub.note, sub.expectedMinor, sup, sub.pin)
                if (slip == null) { storeRefundError = wrongPin(checkNotNull(key)); formRefused("store_refund", FormResult.VALIDATION_FAILED, "pin" to "wrong_pin"); return@launch }
                key?.let { lockout.reset(it) }
                storeRefundModel = null; storeRefundSale = null; storeRefundDone = slip
                Telemetry.formSubmit("store_refund", FormResult.SUCCESS); Telemetry.processDone("return", "store_refunded", storeRefundId)
                printRefundFacts(slip, reprint = false)
            } catch (e: CancellationException) { throw e } catch (e: com.sunpride.van.storage.RefundNotAllowed) {
                storeRefundError = e.message?.takeIf { it.isNotBlank() } ?: REFUND_FAILED; formRefused("store_refund", FormResult.VALIDATION_FAILED, "items" to "not_allowed")
            }
            catch (e: Throwable) { Telemetry.caught(e); Telemetry.formSubmit("store_refund", FormResult.ERROR); storeRefundError = UserMessages.forFailure(e, REFUND_FAILED) } finally { busy = false }
        }
    }
    /** [refundId] null = the refund just saved (its Done dialog is open); else any credit memo saved on this register. */
    fun printStoreRefundSlip(refundId: String?) {
        val s = scope ?: return
        s.launch {
            val facts = refundId?.let { runCatching { repository.storeRefundSlip(it) }.getOrNull() } ?: storeRefundDone.takeIf { refundId == null }
            if (facts == null) printMessage = "Could not find that credit memo on this register." else printRefundFacts(facts, reprint = true)
        }
    }
    fun finishStoreRefund() { storeRefundDone = null; printMessage = null }
    private fun printRefundFacts(facts: RefundSlipFacts, reprint: Boolean) {
        val s = scope ?: return
        if (printing) return
        s.launch {
            printing = true; printMessage = "Printing…"
            printMessage = try { printRefundSlipWords(printer, RefundSlip.document(facts, reprint)) }
                catch (e: CancellationException) { throw e } catch (e: Throwable) { Telemetry.caught(e); "Could not print. Check the printer and try again." }
            Telemetry.process("receipt_print", "slip", if (printMessage?.startsWith("Slip sent") == true) TelemetryIds.COMPLETED else TelemetryIds.FAILED, errorCode = if (printMessage?.startsWith("Slip sent") == true) null else "slip_not_printed")
            printing = false
        }
    }
    /** VAN-019: the return being captured. In memory only; [ReturnDraft.returnId] makes Save return safe to repeat. */
    var returnDraft by mutableStateOf<ReturnDraft?>(null)
        private set
    var lastReturn by mutableStateOf<ReturnReceipt?>(null)
        private set
    /** Sales saved here and quantities already returned against them; refreshed when a return opens. */
    var returnFacts by mutableStateOf<ReturnContext?>(null)
        private set
    fun startReturn(customer: Customer) {
        if (tripClosed) { message = TRIP_CLOSED_MESSAGE; return }
        if (!VanRules.canSell(trip)) { message = VanRules.returnMessage(ReturnProblem.TRIP_NOT_OPEN,null); return }
        if (stockCounted) { message = VanRules.returnMessage(ReturnProblem.STOCK_COUNTED,null); return }
        if (returnDraft?.customer?.outletId != customer.outletId) returnDraft = ReturnDraft(ReturnRules.newReturnId(),customer,null,emptyList())
        selectedCustomer = customer; open(Page.RETURN)
        scope?.launch { returnFacts = runCatching { repository.returnContext() }.getOrNull() }
    }
    fun addReturnLine(line: ReturnLineInput) { returnDraft = returnDraft?.let { it.copy(lines = it.lines + line) }; trackReturn() }
    fun removeReturnLine(index: Int) { returnDraft = returnDraft?.let { d -> d.copy(lines = d.lines.filterIndexed { i,_ -> i != index }) }; trackReturn() }
    fun linkReturnSale(saleId: String?) { returnDraft = returnDraft?.copy(originalSaleId = saleId); trackReturn() }
    fun cancelReturn() {
        Telemetry.processAbandonIfOpen("return", "cancelled", returnDraft?.returnId)
        returnDraft = null; open(Page.CUSTOMER)
    }
    fun returnContext(): ReturnContext = ReturnContext(VanRules.canSell(trip) && session.signedIn,customers,products,
        returnFacts?.sales ?: emptyList(),returnFacts?.returnedBase ?: emptyMap(),policy=returnFacts?.policy?:ReturnPolicy.DEFAULT)
    fun returnResult(note: String): ReturnResult? = returnDraft?.let { ReturnRules.evaluate(ReturnRequest(it.returnId,it.customer.outletId,it.originalSaleId,it.lines,note),returnContext()) }
    /** The store validates again in the saving transaction; a refusal keeps the draft so the seller can fix it. */
    fun saveReturn(note: String,acknowledgementJson: String? = null,photoJson: String? = null) = command(form = "return", process = "return", step = "capture", ref = returnDraft?.returnId) {
        val draft = checkNotNull(returnDraft)
        try {
            lastReturn = repository.recordReturn(ReturnRequest(draft.returnId,draft.customer.outletId,draft.originalSaleId,draft.lines,note.takeIf { it.isNotBlank() },acknowledgementJson,photoJson))
            formOk("return"); Telemetry.processDone("return", "saved", draft.returnId)
            returnDraft = null; page = Page.RETURN_DONE
        } catch (e: ReturnRefused) {
            message = e.issues.joinToString("\n") { issue -> VanRules.returnMessage(issue.problem,issue.productId?.let { id -> products.firstOrNull { it.productId == id }?.name }) }
            formRefused("return", FormResult.VALIDATION_FAILED, *e.issues.map { (if (it.productId != null) "items" else "return") to it.problem.name.lowercase() }.distinct().toTypedArray())
        } catch (_: ReturnReplayConflict) {
            message = "This return was already saved with different details. Cancel it and record a new return."
            formRefused("return", FormResult.VALIDATION_FAILED, "return" to "replay_conflict")
        }
    }
    /** Print the receipt again: the original if it never reached paper, else a REPRINT copy that needs [reason]. */
    fun printReceipt(saleId: String, reason: String? = null) {
        if (reason != null) Telemetry.formSubmit("receipt_reprint", FormResult.SUCCESS)
        startPrint(saleId,explicit = true,reason = reason)
    }
    fun refreshReceipts() {
        scope?.launch { savedSales = runCatching { repository.savedSales() }.getOrElse { if (it is CancellationException) throw it; savedSales } }
    }
    private fun startPrint(saleId: String, explicit: Boolean, reason: String?, store: Boolean = false, fromQuestion: Boolean = false) {
        if (printing) return
        val s = scope ?: return
        printing = true; printMessage = "Printing…"
        Telemetry.process("receipt_print", if (explicit) "reprint" else "print", TelemetryIds.STARTED, saleId)
        s.launch {
            try {
                // The H10P cannot report paper, so the print is always attempted and the seller answers "Did it print?".
                val result = if (store) repository.storePrintReceipt(printer,saleId,explicit,reason) else repository.printReceipt(printer,saleId,explicit,reason)
                printMessage = VanRules.printMessage(result)
                lastPrint = LastPrint(System.currentTimeMillis(),printMessage!!,result is PrintJobResult.Printed)
                val sent = when (result) {
                    is PrintJobResult.Printed -> result.attempt.kind != PrintKind.VOID
                    is PrintJobResult.Failed -> result.attempt?.let { it.kind != PrintKind.VOID && it.mayHaveReachedPaper } == true
                    is PrintJobResult.Refused -> false
                }
                when {
                    sent -> Telemetry.process("receipt_print", "awaiting_answer", TelemetryIds.STARTED, saleId)
                    result is PrintJobResult.Printed -> Telemetry.processDone("receipt_print", "printed", saleId)
                    else -> Telemetry.process("receipt_print", "print", TelemetryIds.FAILED, saleId, if (result is PrintJobResult.Refused) "refused" else "not_printed")
                }
                if (sent) { printQuestionSaleId = saleId; printQuestionStore = store; printQuestionNote = null }
                // VAN-051: a refused "Print again" keeps the question open with the reason; it still needs Yes or Skip.
                else if (fromQuestion && result is PrintJobResult.Refused) { printQuestionSaleId = saleId; printQuestionStore = store; printQuestionNote = printMessage }
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { Telemetry.caught(e); Telemetry.processFailed("receipt_print", "print", e, saleId); printMessage = "Could not print. The sale is saved. Try again." }
            finally {
                printing = false
                savedSales = runCatching { repository.savedSales() }.getOrDefault(savedSales)
                if (store) storePrints = runCatching { repository.storePrintHistories() }.getOrDefault(storePrints)
            }
        }
    }
    /** "Yes, printed": from now on another copy is a REPRINT. */
    fun answerPrinted() { printQuestionSaleId?.let { Telemetry.processDone("receipt_print", "confirmed", it) }; settlePrintQuestion(PrintOutcome.CONFIRMED,"Printed. Thank you.") }
    /** "Skip, no paper": the receipt is recorded as unprinted for the office. */
    fun answerSkipped() { printQuestionSaleId?.let { Telemetry.processAbandoned("receipt_print", "skipped_no_paper", it) }; settlePrintQuestion(PrintOutcome.SKIPPED,"Receipt skipped, no paper. The office will see it as not printed.") }
    /** "Print again": still the original, because nothing has been confirmed yet. */
    fun answerPrintAgain() {
        val id = printQuestionSaleId ?: return
        val store = printQuestionStore
        printQuestionSaleId = null
        startPrint(id,explicit = true,reason = null,store = store,fromQuestion = true)
    }
    /** VAN-051: re-sends left for the receipt on the "Did it print?" sheet, from its saved print history. */
    fun printAgainLeft(): Int? {
        val id = printQuestionSaleId ?: return null
        val history = if (printQuestionStore) storePrints[id] else savedSales.firstOrNull { it.receipt.saleId == id }?.prints
        return history?.let(com.sunpride.van.printing.ReprintRules::printAgainLeft)
    }
    fun dismissPrintQuestion() { printQuestionSaleId?.let { Telemetry.processAbandonIfOpen("receipt_print", "dismissed", it) }; printQuestionSaleId = null; printQuestionNote = null }
    /** Ask again for a receipt that was sent but never answered (for example the app was closed first). */
    fun askDidItPrint(saleId: String, store: Boolean) { printQuestionSaleId = saleId; printQuestionStore = store }
    private fun settlePrintQuestion(outcome: PrintOutcome, text: String) {
        val id = printQuestionSaleId ?: return
        val store = printQuestionStore
        scope?.launch {
            try {
                if (store) repository.storeSettlePrint(id,outcome) else repository.settlePrint(id,outcome)
                printQuestionSaleId = null; printQuestionNote = null; printMessage = text
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { Telemetry.caught(e); printMessage = "Could not save your answer. Try again." }
            finally {
                savedSales = runCatching { repository.savedSales() }.getOrDefault(savedSales)
                if (store) storePrints = runCatching { repository.storePrintHistories() }.getOrDefault(storePrints)
            }
        }
    }
    /** VAN-074: why Count cash has no expected cash; the screen shows it instead of "Loading…" forever. */
    var cashProblem by mutableStateOf<String?>(null); private set
    fun refreshCash() {
        scope?.launch {
            cashProblem = null
            cashSummary = try {
                kotlinx.coroutines.withTimeoutOrNull(20_000L) { repository.cashSummary() } ?: run {
                    cashProblem = "The expected cash could not be worked out on this phone. Go back and open Count cash again; if it stays, sync and tell your supervisor."; null }
            } catch (e: CancellationException) { throw e }
                catch (e: CashRefused) { message = VanRules.cashMessage(e.problem); cashProblem = message; null }
                catch (e: Exception) {
                    if (com.sunpride.van.BuildConfig.DEBUG) android.util.Log.w("SunprideVan","cash summary failed: ${e.javaClass.simpleName} at " +
                        e.stackTrace.take(8).joinToString(" < ") { "${it.className.substringAfterLast('.')}.${it.methodName}:${it.lineNumber}" })
                    cashProblem = "The expected cash could not be worked out on this phone. Sync, then open Count cash again; if it stays, tell your supervisor."; null }
        }
    }
    fun refreshStock() {
        scope?.launch {
            batchCountPositions=repository.batchPositions().filter {it.status in setOf("available","damaged")}
            stockSummary = try { repository.stockSummary() } catch (e: CancellationException) { throw e }
                catch (e: StockRefused) { message = VanRules.stockMessage(e.problem); null } catch (_: Exception) { null }
        }
    }
    fun editCash(draft: CashDraft) { cashDraft = draft }
    /** The store recomputes the expected cash and checks the code in the saving transaction; a refusal keeps the draft. */
    fun saveCashCount(expectedMinor: Long) = command(form = "cash_count", process = "close_day", step = "cash_count") {
        val draft = cashDraft
        val counts = draft.pieces.mapValues { (_, text) -> CashReconciliationRules.parsePieces(text) ?: -1L }
        try {
            val result = repository.countCash(CashCountRequest(draft.reconciliationId,counts,draft.reasonCode,draft.note.takeIf { it.isNotBlank() },
                draft.code.takeIf { it.isNotBlank() },expectedMinor))
            cashSummary = repository.cashSummary()
            formOk("cash_count"); Telemetry.process("close_day", "cash_counted", TelemetryIds.STARTED)
            message = if (result.varianceMinor == 0L) "Cash count saved. It matches." else "Cash count saved: ${VanRules.varianceLabel(result.varianceMinor,result.currency)}."
        } catch (e: CashRefused) {
            formRefused("cash_count", FormResult.VALIDATION_FAILED, "pieces" to e.problem.name.lowercase())
            message = VanRules.cashMessage(e.problem)
            if (e.problem == CashProblem.EXPECTED_CHANGED || e.problem == CashProblem.ALREADY_COUNTED) cashSummary = repository.cashSummary()
        }
    }
    fun editStock(draft: StockDraft) { stockDraft = draft }
    /** The store rechecks the expected projection and every rule in its transaction. */
    fun saveStockCount() = command(form = "stock_count", process = "close_day", step = "stock_count") {
        val summary = checkNotNull(stockSummary)
        val lines = summary.lines.map { line ->
            val text = stockDraft.counts[line.productId to line.status] ?: ""
            StockCountLine(line.productId,line.status,line.expectedBase,VanRules.parseQuantity(text,line.quantityScale) ?: -1L,
                stockDraft.reasons[line.productId to line.status])
        }
        try {
            val result = repository.countStock(StockCountRequest(stockDraft.reconciliationId,lines,
                stockDraft.note.takeIf { it.isNotBlank() },stockDraft.code.takeIf { it.isNotBlank() },batchCountPositions.map {b->val p=products.single {it.productId==b.productId};BatchCountLine(b,VanRules.parseQuantity(stockDraft.batchCounts["${b.lotId}:${b.status}"]?:"",p.quantityScale)?:-1L)}))
            stockSummary = repository.stockSummary()
            formOk("stock_count"); Telemetry.process("close_day", "stock_counted", TelemetryIds.STARTED)
            message = if (result.varianceLines == 0) "Stock count saved. It matches." else "Stock count saved. Truck stock now matches your count."
        } catch (e: StockRefused) {
            formRefused("stock_count", FormResult.VALIDATION_FAILED, "counts" to e.problem.name.lowercase())
            message = VanRules.stockMessage(e.problem)
            if (e.problem == StockProblem.EXPECTED_CHANGED || e.problem == StockProblem.ALREADY_COUNTED) stockSummary = repository.stockSummary()
        }
    }
    fun refreshClose() {
        scope?.launch {
            closeSummary = try { repository.closeSummary() } catch (e: CancellationException) { throw e }
                catch (e: TripCloseRefused) { message = VanRules.closeMessage(e.problem); null } catch (_: Exception) { null }
        }
    }
    fun editClose(draft: CloseDraft) { closeDraft = draft }
    /** Sync from Close trip, then read the checklist again (waiting work may have gone out). */
    fun syncForClose() = command("Sync finished. Check the list again.") {
        try { repository.syncNow() } finally { closeSummary = runCatching { repository.closeSummary() }.getOrDefault(closeSummary) }
    }
    /** The store repeats the whole checklist and compares the confirmed exceptions in its transaction; a refusal keeps the form. */
    fun closeTrip() = command(failure = ::heldAware, form = "close_trip", process = "close_day", step = "close_trip") {
        val held = repository.heldCount(HeldCartRules.SURFACE_VAN)
        if (held > 0) throw HeldCartsBlock(HeldCartRules.closeBlock(held, "close the trip")!!)
        val summary = checkNotNull(closeSummary)
        val draft = closeDraft
        val km = draft.odometer.takeIf { it.isNotBlank() }?.let { it.trim().toDoubleOrNull() ?: Double.NaN }
        try {
            repository.closeTrip(TripCloseRequest(draft.closeId,summary.checklist.reviewCode.takeIf { draft.reviewed },km,draft.note.takeIf { it.isNotBlank() }))
            closeSummary = repository.closeSummary()
            formOk("close_trip"); Telemetry.processDone("close_day", "trip_closed")
            message = "Trip closed on this phone. Hand the cash and truck to the office. The office confirms the cash, then the trip closes there."
        } catch (e: TripCloseRefused) {
            formRefused("close_trip", FormResult.VALIDATION_FAILED, "close" to e.problem.name.lowercase())
            message = VanRules.closeMessage(e.problem)
            if (e.problem == CloseProblem.EXCEPTIONS_CHANGED) closeDraft = draft.copy(reviewed = false)
            closeSummary = runCatching { repository.closeSummary() }.getOrDefault(summary)
        }
    }
    fun walkIn(name: String, reason: String) = command(form = "walk_in_customer") {
        repository.addWalkInCustomer(name.trim(),reason.trim()); formOk("walk_in_customer"); page = Page.CUSTOMERS
    }
}
/** A return being captured for one customer (VAN-019); [originalSaleId] links it to a sale saved on this phone. */
data class ReturnDraft(val returnId: String, val customer: Customer, val originalSaleId: String?, val lines: List<ReturnLineInput>)
/** VAN-017: the latest print result in this session, shown on the printer check. */
data class LastPrint(val at: Long, val text: String, val printed: Boolean)
/** VAN-022 Count cash form: pieces typed per denomination (centavos → text), reason, note and supervisor code. */
data class CashDraft(val reconciliationId: String, val pieces: Map<Long,String> = emptyMap(), val reasonCode: String? = null,
    val note: String = "", val code: String = "")
/** VAN-023 Count stock form: decimal quantities are kept as text until parsed against each product scale. */
data class StockDraft(val reconciliationId: String, val counts: Map<Pair<String,String>,String> = emptyMap(),
    val reasons: Map<Pair<String,String>,String?> = emptyMap(), val note: String = "", val code: String = "",val batchCounts: Map<String,String> = emptyMap())
/** VAN-024 Close trip form: the seller ticked "I have checked these", end odometer text and note. */
data class CloseDraft(val closeId: String, val reviewed: Boolean = false, val odometer: String = "", val note: String = "",
    /** VAN-081: typed only when the phone does not know the trip's start reading. */
    val startOdometer: String = "")
/** SP-0278: a page that is a step of a process, with the step's name. */
private val FLOW_STEPS = mapOf(
    Page.LOAD to ("load" to "check"), Page.ACCEPT_LOAD to ("load" to "accept"),
    Page.CASH to ("close_day" to "cash_count"), Page.STOCK_COUNT to ("close_day" to "stock_count"), Page.CLOSE_TRIP to ("close_day" to "close_trip"),
    Page.STORE_CLOSE to ("close_day" to "till_close"), Page.STORE_DEPOSIT to ("close_day" to "deposit"),
    Page.RETURN to ("return" to "capture"))
const val LOCATION_OFF_MESSAGE = "Location sharing is off. Allow location for Sunpride Van (and turn location on), then check Today."
const val TRIP_CLOSED_MESSAGE = "This trip is closed on this phone. Nothing more can be recorded on it."
const val REFUND_FAILED = "The refund could not be saved. Nothing was taken. Try again, or sync and try again."
/** A sale being built for one customer (VAN-011). */
data class SaleDraft(val saleId: String, val customer: Customer, val lines: List<CartLine>,val manualDiscount:ManualDiscountInput? = null,val priceOverride:SalePriceOverride?=null,val creditOverride:FinancialOverride?=null,
    /** IP-HH2: the statutory discount the cashier entered (type, ID, name); worked out by [com.sunpride.van.selling.Privilege]. */
    val claim: com.sunpride.van.selling.DiscountClaim? = null) {
    /** NF-R5V-3: after Hold the screen is clear for the next customer: same outlet, new sale id, no lines, no discount or override. */
    fun afterHold(newSaleId: String): SaleDraft = SaleDraft(newSaleId, customer, emptyList())
}

/**
 * The refund slip goes through the same connect-then-print steps as a receipt (a printer that was never connected in this session
 * reports Disconnected otherwise). Plain words for the cashier; the H10P cannot report paper, so success never claims paper.
 */
suspend fun printRefundSlipWords(printer: com.sunpride.van.printing.ReceiptPrinter, document: com.sunpride.van.printing.ReceiptDocument): String =
    when (val state = printer.connect()) {
        is com.sunpride.van.printing.PrinterStatus.Ready -> when (val result = printer.print(document)) {
            is com.sunpride.van.printing.PrintResult.Success -> "Slip sent to the printer. Check that it came out: this printer cannot tell if the paper ran out."
            is com.sunpride.van.printing.PrintResult.Error -> "Could not print: ${com.sunpride.van.printing.PrinterWords.status(result.status)}. Tap Print refund slip again."
            is com.sunpride.van.printing.PrintResult.Unsupported -> "Could not print. Check the printer and try again."
        }
        else -> "Could not print: ${com.sunpride.van.printing.PrinterWords.status(state)}. Tap Print refund slip again."
    }
