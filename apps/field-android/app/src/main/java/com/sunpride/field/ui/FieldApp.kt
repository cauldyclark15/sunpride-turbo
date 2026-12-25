package com.sunpride.field.ui

import androidx.compose.foundation.layout.PaddingValues

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Build
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.compose.ui.graphics.Color
import androidx.core.net.toUri
import com.sunpride.field.AppEnvironment
import com.sunpride.field.BuildConfig
import com.sunpride.field.FieldFeature
import com.sunpride.field.FieldFeatures
import com.sunpride.field.auth.EnrollmentState
import com.sunpride.field.device.DeviceSigner
import com.sunpride.field.ui.syncstatus.SyncDetails
import com.sunpride.field.ui.syncstatus.SupportDetails
import com.sunpride.field.telemetry.Telemetry
import com.sunpride.field.telemetry.TrackForm
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

// Legacy pure mapping retained for compatibility tests; non-ready states never render a pill.
enum class StatusPill(val label: String) {
    OFFLINE("Offline"), UNREGISTERED("Waiting for admin"), READY("Synced"), REMOVED("Phone removed");
    val background: Color get() = when (this) {
        OFFLINE, UNREGISTERED -> SunprideTokens.yellow
        READY -> SunprideTokens.success
        REMOVED -> SunprideTokens.danger
    }
    val foreground: Color get() = if (this == REMOVED) SunprideTokens.snow else SunprideTokens.ink
    companion object {
        fun of(state: EnrollmentState) = when (state) {
            EnrollmentState.SignedOut -> OFFLINE
            EnrollmentState.Unregistered -> UNREGISTERED
            is EnrollmentState.Ready -> READY
            EnrollmentState.Removed -> REMOVED
        }
    }
}


/**
 * Store detail "Edit" (header Edit and the "Edit customer" button). The form sends a change request linked to the
 * existing store (census.capture kind=change); the office approves it on the web New stores tab and Approve updates
 * that store, never a new one.
 */
const val STORE_EDIT_ENABLED = true

@Composable
fun FieldApp(
    environment: AppEnvironment, dark: Boolean, debug: Boolean = false, backend: FieldBackend? = null,
    onKeyLoaded: (DeviceKeyInfo) -> Unit = {},
    visitLocation: com.sunpride.field.ui.diagnosticvisit.VisitLocation? = null,
    // SP-0124: the build's feature list; `debug` alone keeps the old all-on / visits-off test shapes.
    features: FieldFeatures = if (debug) FieldFeatures.ALL else FieldFeatures.READ_ONLY,
    // SP-0128: fingerprint/face sign-in; null where the host has no FragmentActivity (tests, previews).
    biometrics: BiometricGate? = null,
    // SP-0140: the one-time battery/autostart guide for location sharing; null in tests that don't cover it.
    batteryGuide: com.sunpride.field.location.BatteryGuideHost? = null,
    initialDrafts: Boolean = false,
    initialStockRequest: String? = null,
    customerDraftSession: com.sunpride.field.census.CustomerDraftSession = remember { com.sunpride.field.census.CustomerDraftSession() },
    // SP-0192: builds the Sell area for a person whose Selling is on (tests pass practice data; never called for anyone else).
    sellHostFactory: (android.content.Context, com.sunpride.field.sell.auth.SellAccess) -> com.sunpride.field.sell.SellHost =
        { ctx, access -> com.sunpride.field.sell.SellHost.create(ctx, access) },
) {
    val visits = FieldFeature.VISITS in features
    // Name typed into an empty customer search, carried into the Add a store form.
    var censusName by rememberSaveable { mutableStateOf("") }
    // The store being edited in the store form (Store › Edit); null when adding a new store.
    var censusEdit by rememberSaveable { mutableStateOf<String?>(null) }
    // Edit store changes the office has not applied yet, by store id (label shown on the store page).
    var storeChanges by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    var storeChangesTick by remember { mutableStateOf(0) }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val location = remember(visitLocation) { visitLocation ?: com.sunpride.field.ui.diagnosticvisit.AndroidVisitLocation(context) }
    val offline = com.sunpride.field.ui.syncstatus.rememberOffline()
    val controller = remember(backend) { FieldController(backend ?: UnconfiguredBackend, scope,
        awaitCachedFrame = { androidx.compose.runtime.withFrameNanos { }; androidx.compose.runtime.withFrameNanos { } },
        onKeyLoaded = onKeyLoaded) }
    androidx.compose.runtime.DisposableEffect(controller) { onDispose { controller.dispose() } }
    // Reference downloads and other optional warm-up follow the first usable screen, not its
    // local-data read. No fixed sleep or new offline rule: just let Android draw that screen first.
    var backgroundReady by remember(controller) { mutableStateOf(false) }
    LaunchedEffect(controller.launchSettled) {
        if (controller.launchSettled) {
            androidx.compose.runtime.withFrameNanos { }; androidx.compose.runtime.withFrameNanos { }
            backgroundReady = true
        }
    }
    // SP-0140: "fully drawn" = the launch reached a usable screen (logcat `Fully drawn`, timed by
    // scripts/measure-performance.sh); a no-op where the host reports nothing (tests, previews).
    androidx.activity.compose.ReportDrawnWhen { controller.launchSettled }
    var page by rememberSaveable { mutableStateOf("home") }
    // Where a drill-down page (Account, Sync, a tool) opened from, so Back and the arrow return there.
    var origin by rememberSaveable { mutableStateOf("home") }
    // FLD-132: each page keeps its own remembered state (Stores search, list scroll) while you move between
    // tabs. A new session (sign-out, expiry, removal) starts a fresh epoch so nothing typed carries over.
    val pages = androidx.compose.runtime.saveable.rememberSaveableStateHolder()
    var pagesEpoch by rememberSaveable { mutableStateOf(0) }
    // FLD-075: the Sync screen always re-reads the durable outbox, whatever queued work since Today last loaded.
    LaunchedEffect(page) { if (page == "sync") controller.refreshCache() }
    LaunchedEffect(page, controller.state, controller.mustChangePassword) {
        if (page == "account") controller.loadAccount()
    }
    fun go(next: String) {
        if (page !in FieldNav.overlayPages) origin = page
        page = next
    }
    // The Messages list is drawn under the app header; a chat, search or picker brings its own bar instead.
    var chatAtRoot by remember { mutableStateOf(true) }
    var customerFolder by rememberSaveable { mutableStateOf(com.sunpride.field.ui.customers.CustomerFolder.APPROVED) }
    var customerId by rememberSaveable { mutableStateOf<String?>(null) }
    val customer = customerId?.let { id -> controller.today.customers.firstOrNull { it.outletId == id } }
    LaunchedEffect(page, customerId, controller.today, storeChangesTick, backend) {
        if (page != "customer") return@LaunchedEffect
        val stores = controller.today.customers.associate { c -> c.outletId to com.sunpride.field.census.CensusRules.Current(
            c.name, (c.address ?: c.account?.address).orEmpty(), c.contactName.orEmpty(), c.contactPhone.orEmpty()) }
        val changes = try { kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { backend?.storeChanges().orEmpty() } }
            catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (_: Exception) { emptyList() }
        // The office's decisions (refreshed with each sync, since controller.today changes then): an accepted change
        // clears the label, a rejected one says "Change not approved: <reason>" once on its store page.
        val decisions = if (changes.isEmpty()) emptyMap() else try {
            kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { backend?.storeDecisions().orEmpty() } }
            catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (_: Exception) { emptyMap() }
        val seen = if (decisions.isEmpty()) emptySet() else try {
            kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { backend?.seenRejections().orEmpty() } }
            catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (_: Exception) { emptySet() }
        storeChanges = com.sunpride.field.census.CensusRules.waitingChanges(changes, stores, System.currentTimeMillis(), decisions, seen)
        val shown = customerId?.let { com.sunpride.field.census.CensusRules.rejectionsToMark(changes, decisions, it, seen) }.orEmpty()
        if (shown.isNotEmpty()) try {
            kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { backend?.markRejectionsSeen(shown) } }
            catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (_: Exception) {}
    }
    // SP-0128: a sealed session waits for the system prompt; the app starts once it is opened (or the
    // person chose the password), and again after a later successful unlock from the password screen.
    val locked = biometrics?.step == BiometricGate.Step.LOCKED
    LaunchedEffect(controller, locked, biometrics?.unlocks) {
        if (!locked) controller.start(configured = environment.isReady)
    }
    LaunchedEffect(biometrics) { if (biometrics?.step == BiometricGate.Step.LOCKED) biometrics.unlock() }
    // Only a real sign-out / session expiry (signed in → signed out) refreshes the gate; the launch itself must
    // keep the gate's message (e.g. "fingerprints changed").
    var wasSignedIn by remember { mutableStateOf(false) }
    LaunchedEffect(biometrics, controller.state) {
        val signedIn = controller.state != EnrollmentState.SignedOut
        if (wasSignedIn && !signedIn) biometrics?.signedOut()
        wasSignedIn = signedIn
    }
    if(controller.officeUpdate && controller.state != EnrollmentState.SignedOut) {
        LaunchedEffect(Unit) { Telemetry.updatePrompt("shown", null) } // SP-0277
        androidx.compose.material3.AlertDialog(onDismissRequest={ Telemetry.updatePrompt("dismissed", null); controller.dismissOfficeUpdate() },
            title={ androidx.compose.material3.Text("Update app") },
            text={ androidx.compose.material3.Text("Your saved work stays here.") },
            confirmButton={ androidx.compose.material3.TextButton(onClick={
                Telemetry.updatePrompt("accepted", null); Telemetry.process("app_update", "store_opened", "started")
                val (market,web)=PlayStoreUpdate.uris(context.packageName)
                try { context.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW,market.toUri()).setPackage(PlayStoreUpdate.PLAY_PACKAGE)) }
                catch (_: android.content.ActivityNotFoundException) { openLink(context,web) }
            }) { androidx.compose.material3.Text("Update") } },
            dismissButton={ androidx.compose.material3.TextButton(onClick={ Telemetry.updatePrompt("dismissed", null); controller.dismissOfficeUpdate() }) { androidx.compose.material3.Text("Later") } })
    }
    val signOut = { Telemetry.formAbandonAll("session_end"); controller.signOut(); biometrics?.signedOut(); page = "home"; Unit }
    // Whatever ends the session (sign-out, expiry, removal), the next person starts on a clean sign-in screen.
    // Draft ownership follows the signed-in account/device/scope, not transient refresh epochs.
    val draftOwner = backend?.customerDraftOwner
    val censusDraft = customerDraftSession.forOwner(draftOwner)
    LaunchedEffect(controller.state, controller.launchSettled) {
        if (controller.launchSettled && controller.state == EnrollmentState.SignedOut) {
            page = "home"; pagesEpoch++; censusDraft.reset()
        }
    }
    // AND-020: each visit to the Team page asks the server again (saved copy when offline).
    LaunchedEffect(controller, page, controller.state) {
        if (page == "team" && controller.state is EnrollmentState.Ready) controller.loadTeam()
    }
    LaunchedEffect(controller, controller.state, controller.mustChangePassword) {
        if (controller.state == EnrollmentState.Unregistered && !controller.mustChangePassword) controller.checkAgain(quiet = true)
        while (controller.state == EnrollmentState.Unregistered && !controller.mustChangePassword) {
            delay(com.sunpride.field.auth.Enrollment.POLL_INTERVAL_MS)
            controller.checkAgain(quiet = true)
        }
    }
    // This only starts support after visible sign-in/biometric unlock. The Service owns its lifetime.
    LaunchedEffect(controller.state, locked) {
        if (backend is LiveFieldBackend && !locked) com.sunpride.field.FieldPhoneSupport.start(context)
    }
    LaunchedEffect(controller) {
        com.sunpride.integrity.PhoneSupportEvents.runs.collect { runs ->
            if (runs > 0) controller.phoneSupportFinished()
        }
    }
    var now by remember { mutableStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) { while (true) { delay(1_000); now = System.currentTimeMillis() } }
    // SP-0140: list screens only need minute precision; re-rendering every outlet row each second costs
    // CPU and battery on an entry-level phone. The sync pill keeps the 1-second clock.
    val minuteNow by remember { androidx.compose.runtime.derivedStateOf { now / 60_000 * 60_000 } }
    // Do not compose an empty Home and start its readers before the saved screen has loaded.
    val ready = controller.state is EnrollmentState.Ready && controller.launchSettled
    val openDrafts = { censusDraft.openList = true; censusName = ""; censusEdit = null; go("census") }
    LaunchedEffect(ready, censusDraft, backend, draftOwner) {
        if (ready && backend != null && !censusDraft.loaded) {
            val owner = backend.customerDraftOwner
            val session = censusDraft.session
            val saved = runCatching { kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { backend.customerDraft() } }
            if (saved.isSuccess && backend.customerDraftOwner == owner && censusDraft.session == session)
                runCatching { censusDraft.restoreIfUnloaded(saved.getOrNull()) }
        }
    }
    LaunchedEffect(ready, censusDraft.savedCount) {
        runCatching { com.sunpride.field.census.CustomerDraftReminders.update(context, if (ready) censusDraft.savedCount else 0) }
    }
    var notificationOpened by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(ready, initialDrafts) {
        if (ready && initialDrafts && !notificationOpened) { notificationOpened = true; openDrafts() }
    }
    val fieldStatus = controller.today.syncStatus.copy(offline = offline)
    // FLD-147: the upload worker runs outside the UI; when it finishes, refresh the pill and the Photos card.
    val photoRuns by com.sunpride.field.evidence.EvidenceWork.runs.collectAsState()
    LaunchedEffect(photoRuns) { if (photoRuns > 0 && ready) controller.photosChanged() }
    // FLD-122: likewise for the visit/form sync worker, so a mid-sync "Held" never stays frozen on screen.
    val syncRuns by com.sunpride.field.sync.work.SyncWork.runs.collectAsState()
    LaunchedEffect(syncRuns) { if (syncRuns > 0 && ready) controller.backgroundSyncFinished() }
    // F-616 prefetch after a verified snapshot/sync, never on every one-second UI pulse.
    LaunchedEffect(backend,ready,controller.today.lastSynced,backgroundReady) {
        if(ready && backgroundReady && controller.today.lastSynced!=null) {
            val epoch = backend?.authorizationEpoch
            val refreshed = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
                val job=kotlin.coroutines.coroutineContext[kotlinx.coroutines.Job]
                runCatching { backend?.warmCustomerSetup() }
                runCatching { backend?.warmCatalogueImages { job?.isActive!=false } }
                val states = runCatching { backend?.customerDraftStates() }.getOrNull()
                val book = runCatching { com.sunpride.field.census.CustomerDrafts.parse(backend?.customerDraft()) }.getOrNull()
                states to book
            }
            if (backend?.authorizationEpoch == epoch && censusDraft.loaded) {
                val imported = refreshed.second?.saved?.filter { it.existingCustomerId != null }
                val book = imported?.let { censusDraft.customers.mergeImported(it) } ?: censusDraft.customers
                val next = refreshed.first?.let { book.reconcile(it) } ?: book
                // SP-0277: a submitted customer the server confirmed completes customer_enrollment; one sent back reopens it.
                book.awaitingConfirmation.filter { a -> next.awaitingConfirmation.none { it.id == a.id } }.forEach { a ->
                    val back = next.saved.any { it.id == a.id }
                    Telemetry.process("customer_enrollment", if (back) "returned" else "accepted", if (back) "failed" else "completed",
                        ref = a.id, errorCode = if (back) "returned_to_draft" else null)
                }
                censusDraft.replace(next)
            }
        }
    }
    // SP-0136 live map: the work day that bounds location sharing (consent, Start/End day, indicator).
    val workDayHost = remember(backend) { backend?.workDay }
    // Read off the main thread (it resolves the signed-in account through the encrypted session).
    var dayState by remember { mutableStateOf<com.sunpride.field.location.WorkDayView?>(null) }
    var dayRefresh by remember { mutableStateOf(0) }
    LaunchedEffect(workDayHost, ready, dayRefresh) {
        while (true) {
            dayState = if (!ready || workDayHost == null) null else runCatching {
                kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { workDayHost.view(System.currentTimeMillis()) }
            }.getOrNull()
            delay(5_000)
        }
    }
    val dayView = dayState.takeIf { ready }
    // SP-0140: the phone's battery restriction, re-read with the day state (and after returning from Settings).
    var guideView by remember { mutableStateOf<com.sunpride.field.location.BatteryGuideView?>(null) }
    var resumes by remember { mutableStateOf(0) }
    val lifecycleOwner = androidx.lifecycle.compose.LocalLifecycleOwner.current
    androidx.compose.runtime.DisposableEffect(lifecycleOwner) {
        val observer = androidx.lifecycle.LifecycleEventObserver { _, event ->
            if (event == androidx.lifecycle.Lifecycle.Event.ON_RESUME) resumes++
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }
    val updates = rememberFieldUpdates(environment, offline, resumes, locked)
    LaunchedEffect(batteryGuide, ready, dayRefresh, dayState, page, resumes) {
        guideView = if (!ready || batteryGuide == null) null else runCatching {
            kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { batteryGuide.view() }
        }.getOrNull()
    }
    /** After location is set up: the battery guide once per phone where it matters, else home. */
    fun afterLocationSetup() {
        val guide = batteryGuide ?: run { page = "home"; return }
        scope.launch {
            val show = runCatching {
                kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { guide.shouldShow() }
            }.getOrDefault(false)
            page = if (show) "location-battery" else "home"
        }
    }
    var dayBusy by remember { mutableStateOf(false) }
    var askedLocation by rememberSaveable { mutableStateOf(false) }
    /** [process] (SP-0277): day_start / day_end, recorded as started then completed or failed. */
    fun dayAction(after: () -> Unit = {}, process: String? = null, block: (com.sunpride.field.location.WorkDayHost, Long) -> Unit) {
        val host = workDayHost ?: return
        scope.launch {
            dayBusy = true
            if (process != null) Telemetry.process(process, "request", "started")
            val done = runCatching { kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { block(host, System.currentTimeMillis()) } }
            if (process != null) done.exceptionOrNull().let { e ->
                Telemetry.process(process, "request", if (e == null) "completed" else "failed", errorCode = e?.javaClass?.simpleName) }
            dayBusy = false; dayRefresh++
            after()
        }
    }
    val locationLauncher = androidx.activity.compose.rememberLauncherForActivityResult(
        androidx.activity.result.contract.ActivityResultContracts.RequestMultiplePermissions()) { answers ->
        askedLocation = true
        Telemetry.permissions(context, answers)
        // The day starts either way: without permission the card and indicator say "Location off".
        dayAction(after = {
            val perms = com.sunpride.field.location.LocationShare.permissions(context)
            if (perms.location) afterLocationSetup() else page = "home"
        }, process = "day_start") { h, t -> h.startDay(t) }
    }
    val requestLocation = { locationLauncher.launch(com.sunpride.field.ui.location.LocationPermissionRequest.permissions()) }
    // SP-0141: the phone's Back key and the on-screen ‹ take the same one step up; only Today (and the
    // sign-in / unlock / waiting screens) hand Back to the system, which leaves the app.
    val backStep = BackNavigation.step(BackState(locked = locked, signedIn = controller.state != EnrollmentState.SignedOut,
        ready = ready, page = page, origin = origin, visitOpen = controller.diagnostic != null, visitsEnabled = visits,
        photoCaptureOpen = controller.photoCaptureOpen, activityFormOpen = controller.activityForm != null,
        orderOpen = controller.orderOpen, orderReview = controller.orderReview, callSheetOpen = controller.callSheetOpen))
    val goBack: () -> Unit = {
        Telemetry.back() // SP-0277: a form closed by this step was left with Back
        when (val step = backStep) {
            BackStep.ClosePhoto -> controller.closePhotoCapture()
            BackStep.CloseActivityForm -> controller.closeActivityForm()
            BackStep.CloseOrderReview -> controller.closeOrderReview()
            BackStep.CloseOrder -> controller.closeOrder()
            BackStep.CloseCallSheet -> controller.closeCallSheet()
            BackStep.CloseVisit -> controller.closeDiagnostic()
            is BackStep.ToPage -> {if(page=="workforce")controller.closeWorkforce();page = step.page}
            BackStep.Exit -> Unit
        }
    }
    androidx.activity.compose.BackHandler(enabled = backStep != BackStep.Exit, onBack = goBack)
    // SP-0147: a chat notification tap opens Messages at its conversation once the app is ready.
    val chatTap = com.sunpride.chat.ui.rememberChatLaunch()
    // E2E-001: becoming ready (registration finished, sign-in) opens on Today, not a leftover tab.
    var wasReady by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(ready, controller.launchSettled) {
        // The initial SignedOut value is not an ended session. Activity recreation
        // must not reset the restored page before the saved account has been opened.
        if (!ready && !controller.launchSettled) return@LaunchedEffect
        page = FieldNav.pageOnReady(wasReady, ready, page, targeted = chatTap != null || initialStockRequest != null)
        wasReady = ready
    }
    LaunchedEffect(chatTap, ready) { if (ready && chatTap != null) page = "messages" }
    // Opening the app (or coming back from Settings with permission) restarts a running day's service.
    LaunchedEffect(workDayHost, dayView?.started, dayView?.locationAllowed) {
        if (dayView?.started == true && dayView.locationAllowed) dayAction { h, t -> h.resume(t) }
    }
    LaunchedEffect(initialStockRequest,ready) { if(ready&&initialStockRequest!=null)page="truckstock" }
    var stockRequestUnread by remember { mutableStateOf(0) }
    LaunchedEffect(ready,controller.today.lastSynced,page,backgroundReady) {
        stockRequestUnread=if(ready && backgroundReady)kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
            runCatching { com.sunpride.field.ui.truckstock.StockRequests.objects(controller.domainForms("truckweek",false)?.optJSONArray("requests")).count {it.optBoolean("unread")} }.getOrDefault(0)
        } else 0
    }
    val summaryUnread = if (ready && backgroundReady) com.sunpride.field.chat.rememberFieldUnread() else 0
    // SP-0192: the Sell area exists only while the office has Selling on for this person. Nobody else gets its store,
    // its download, its printer or scanner, or its background sender: none of it is even built.
    val sellOn = ready && !locked && !controller.mustChangePassword && controller.selling
    val sellHost = remember(sellOn, backend) {
        if (sellOn) controller.sellAccess()?.let { access -> sellHostFactory(context, access) } else null
    }
    androidx.compose.runtime.DisposableEffect(sellHost) {
        controller.sellSync = sellHost?.let { host -> { host.repository.syncNow() } }
        // SP-0408: Truck selling names an open Field visits visit and can open it.
        sellHost?.controller?.fieldVisit = {
            controller.openTrackedVisit()?.let { visit ->
                com.sunpride.field.sell.ui.VanController.OtherVisit(visit.outlet) {
                    page = "home"; origin = "home"; controller.openDiagnostic(visit)
                }
            }
        }
        onDispose { if (sellHost != null) controller.sellSync = null; sellHost?.close() }
    }
    if (sellHost != null && backgroundReady) com.sunpride.field.sell.SellRuntime(sellHost)
    // SP-0195: the person's App mode decides the tabs (at most four) and what Home is. Truck selling without a Sell area
    // (switched off, locked) shows Field visits, so the bar never offers a Sell tab that cannot open.
    val mode = controller.appMode.let { if (it == AppMode.SELLING && sellHost == null) AppMode.VISITS else it }
    val modeTabs = FieldNav.tabs(mode)
    // A page of a tab this mode hides (the office changed the mode, Switch mode, a link) lands on the mode's Home.
    // Nothing unsent is touched: it stays saved on the phone and keeps sending.
    LaunchedEffect(mode, page, ready) {
        if (ready) FieldNav.pageForMode(page, mode).let { if (it != page) {
            if (page == "workforce") controller.closeWorkforce()
            page = it; origin = "home"
        } }
    }
    LaunchedEffect(ready, mode, page, controller.today) {
        if (ready && ((mode == AppMode.MAPPING && page == "home") || page in setOf("customers", "customer-list")))
            controller.refreshMappingSaves()
    }
    val customerEntries = remember(controller.today.customers, controller.mappingSaves, censusDraft.customers) {
        com.sunpride.field.ui.customers.CustomerFolders.build(controller.today.customers, controller.mappingSaves, censusDraft.customers)
    }
    val addCustomer: ((String) -> Unit)? = if (visits) ({ typed -> censusName = typed; censusEdit = null; go("census") }) else null
    fun openCustomerEntry(entry: com.sunpride.field.ui.customers.CustomerFolders.Entry) {
        when {
            entry.draft != null || entry.activeDraft != null -> {
                entry.draft?.let { censusDraft.replace(censusDraft.customers.select(it.id)) }
                censusDraft.openList = false; censusName = ""; censusEdit = null; go("census")
            }
            entry.record != null && entry.folder == com.sunpride.field.ui.customers.CustomerFolder.APPROVED -> {
                customerId = entry.record.outletId; page = "customer"
            }
            entry.save?.profileId != null -> { censusEdit = entry.save.profileId; go("customer-profiles") }
            entry.record != null -> {
                // Unapproved records open their profile, never the approved-customer visit/order screen.
                val record = entry.record
                val id = record.serverOutletId ?: record.outletId.takeIf { com.sunpride.field.census.LocalCustomers.requestId(it) == null }
                if (id != null) { censusEdit = id; go("customer-profiles") } else openDrafts()
            }
        }
    }
    // SP-0192: one sync badge for the whole phone: the Sell area's waiting sales count as "Waiting to send" too.
    val sellWaiting = sellHost?.controller?.syncWaiting ?: 0
    val status = fieldStatus.copy(queued = fieldStatus.queued + sellWaiting)
    val sellFlow = page == "sell" && sellHost?.controller?.let { !com.sunpride.field.sell.ui.AppNav.barVisible(it.page, it.navHidden) } == true
    val imeVisible = rememberImeVisible()
    // The visit screens take over the page the seller was on, exactly as the `when` below picks them.
    val visitOpen = controller.diagnostic != null && visits && ready && page !in FieldNav.pagesAheadOfVisit
    val barVisible = FieldNav.barVisible(ready, locked, controller.today.partnerMode, visitOpen, page) && !imeVisible && !sellFlow
    // SP-0277: the screen shown, as a route template (the stopping point when the session ends).
    val restoring = !controller.launchSettled
    val screen = com.sunpride.field.telemetry.FieldScreens.of(locked, controller.mustChangePassword,
        controller.state == EnrollmentState.SignedOut, ready, controller.state == EnrollmentState.Removed, controller.today.partnerMode,
        page, if (!visitOpen) null else com.sunpride.field.telemetry.FieldScreens.Visit(controller.photoCaptureOpen,
            controller.activityForm != null, controller.orderOpen, controller.orderReview, controller.callSheetOpen), restoring = restoring)
    LaunchedEffect(screen) { Telemetry.screen(screen) }
    fun editCustomer() {
        val root=com.sunpride.field.census.LocalCustomers.requestId(customerId.orEmpty())
        if (root!=null && censusDraft.customers.saved.any { it.captureRequestId==root }) openDrafts()
        else if (root!=null && customer?.serverOutletId==null) openDrafts()
        else { censusEdit = customer?.serverOutletId ?: customerId; go("customer-profiles") }
    }
    MaterialTheme(colorScheme = if (dark) SunprideTokens.darkColors else SunprideTokens.lightColors,
        shapes = SunprideTokens.shapes, typography = SunprideTokens.typography) {
        if (ready && !locked && !controller.mustChangePassword && !controller.today.partnerMode && controller.needsModeChoice)
            SwitchModeDialog(controller.appModes.modes, controller.appMode, onPick = controller::switchMode,
                onDismiss = {}, required = true)
        Scaffold(contentWindowInsets = WindowInsets.safeDrawing, containerColor = MaterialTheme.colorScheme.background, topBar = {
            Column {
            // SP-0147: Messages draws its own top bar (title, back, actions), so the app's bar steps aside there.
            // SP-0192: the Sell area draws its own selling header (title, sync badge), like the Van app's.
            if (com.sunpride.field.chat.FieldChat.appBarVisible(ready, page, chatAtRoot) && !(page == "sell" && sellHost != null)) {
                val editStore = { editCustomer() }
                val spec = headerSpec(ready, locked, signedIn = controller.state != EnrollmentState.SignedOut, page = page,
                    visitOpen = visitOpen, controller = controller, routeCode = controller.today.routeCode,
                    editingStore = censusEdit != null, mode = mode).let { base ->
                    val it = if (page == "customer-list" && !visitOpen) base.copy(title = customerFolder.label) else base
                    // FLD-207: no header Edit while ANY call is open, not only while the visit screen shows.
                    val callOpen = controller.today.customers.any { c -> c.callOpen || c.today?.status == "In progress" }
                    if (STORE_EDIT_ENABLED && ready && !visitOpen && !callOpen && visits && page == "customer" && customer != null)
                        it.copy(action = HeaderAction("Edit", editStore, "customer-header-edit")) else it
                }
                FieldHeader(spec.title, subtitle = spec.subtitle, titleTag = spec.titleTag,
                    onBack = if (spec.back) goBack else null, backTag = spec.backTag,
                    actions = {
                        spec.action?.let { HeaderTextButton(it) }
                        // SP-0195: Messages left the bottom bar; it opens from here, with the unread count.
                        if (ready && !locked && !controller.mustChangePassword && !controller.today.partnerMode)
                            HeaderMessagesButton(summaryUnread, { if (page != "messages") go("messages") })
                        if (controller.state != EnrollmentState.SignedOut && !locked) HeaderRoundButton(GlyphKind.PERSON, "Account",
                            { go("account") }, Modifier.testTag("account-open"))
                    },
                    below = if (ready) ({
                        // FlowRow: a long sync label pushes the location pill to its own line instead of squeezing it.
                        androidx.compose.foundation.layout.FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            val label = status.label(now)
                            StatusPill(label, Modifier.testTag("sync-status"), onClick = { go("sync") },
                                warning = status.notAccepted.isNotEmpty(), good = label == com.sunpride.field.ui.syncstatus.SyncStatus.ALL_SENT)
                            if (dayView != null) com.sunpride.field.ui.location.LocationIndicator(dayView)
                        }
                    }) else null)
            }
            if (!locked) FieldUpdateBanner(updates, controller.today.updateRequired)
            if (!locked && controller.state in setOf(EnrollmentState.SignedOut, EnrollmentState.Removed)) {
                var receivedNotice by remember { mutableStateOf<String?>(null) }
                LaunchedEffect(context) { while (true) {
                    receivedNotice = com.sunpride.field.sell.sync.SavedWorkSender.notice(context)
                    delay(3000)
                } }
                receivedNotice?.let { Text(it, Modifier.fillMaxWidth().padding(horizontal=20.dp,vertical=8.dp).testTag("saved-work-office-notice"), style=MaterialTheme.typography.bodyMedium) }
            }
            }
        }, bottomBar = {
            if (barVisible && !(page == "sell" && sellHost != null)) FieldBottomBar(FieldNav.tabOf(page, mode), onSelect = { tab ->
                if (tab.page != page) { page = tab.page; origin = "home" }
            }, tabs = modeTabs)
        }) { padding ->
            val modifier = Modifier.padding(padding).consumeWindowInsets(padding)
            pages.SaveableStateProvider("$pagesEpoch:$page") { when {
                locked -> UnlockScreen(biometrics!!.busy, onUnlock = biometrics::unlock,
                    onPassword = biometrics::usePassword, modifier = modifier)
                // SP-0186: after an admin reset nothing else shows until the person sets their own password.
                controller.mustChangePassword -> TrackForm("password_reset", "edit") { ChangePasswordScreen(controller.passwordBusy, controller.passwordMessage,
                    controller.passwordChanged, onChange = { current, next, confirm ->
                        controller.changePassword(current, next, confirm) { biometrics?.passwordChanged() }
                    }, onDone = { controller.finishForcedPasswordChange() }, modifier = modifier,
                    forced = true, initialCurrent = controller.temporaryPassword) }
                restoring -> Column(modifier.fillMaxSize().padding(20.dp),
                    verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                    androidx.compose.material3.CircularProgressIndicator()
                    Text("Opening saved work…", Modifier.padding(top = 16.dp).testTag("session-restoring"))
                }
                controller.state == EnrollmentState.SignedOut -> TrackForm("sign_in", "new") { SignInScreen(environment, controller.busy || controller.companySignInPending,
                    controller.error ?: biometrics?.message,
                    { email, password -> controller.signIn(email, password) { biometrics?.passwordSignedIn(email) } }, modifier,
                    onBiometric = biometrics?.takeIf { it.canRetry }?.let { gate -> gate::unlock },
                    unsent = controller.unsentOnPhone,
                    companyContent = { com.sunpride.integrity.CompanySignIn(environment.apiOrigin,"field-android",environment.isReady && !controller.busy,
                        controller::companyKey,controller::signCompanyMessage,controller::updateCompanyWaiting, { controller.companySignIn(it) }) }) }
                ready&&controller.today.partnerMode&&page !in setOf("account","support","change-password","sync") -> TrackForm("dsr_visit", "new") { DsrScreen(controller,location,modifier) }
                page == "account" -> AccountScreen(controller.key, signOut,
                    onBack = goBack, onSupport = { page = "support" }, modifier = modifier,
                    profile = controller.accountProfile, profileLoading = controller.accountLoading,
                    profileMessage = controller.accountMessage, onReloadProfile = { controller.loadAccount() },
                    showKeyDetails = FieldFeature.PHONE_KEY_DETAILS in features,
                    biometrics = biometrics,
                                        onChangePassword = { controller.resetPasswordForm(); page = "change-password" },
                    onBatteryGuide = if (batteryGuide != null) ({ go("location-battery") }) else null,
                    sapContent = {
                        FieldCreditControlPanel(controller::creditControl,controller::sapMasterLifetime)
                        com.sunpride.catalogue.SapMasterCopy(controller::sapMasters,controller::sapMasterLifetime, simpleWords = true)
                        FieldUpdateAccount(updates)
                    })
                ready && page == "incentives" -> androidx.compose.runtime.key(backend?.authorizationEpoch) {
                    com.sunpride.field.ui.incentives.EarnedStatementsScreen(backend, { page = origin }, modifier)
                }
                page == "change-password" -> TrackForm("password_change", "edit") { ChangePasswordScreen(controller.passwordBusy, controller.passwordMessage,
                    controller.passwordChanged, onChange = { current, next, confirm ->
                        controller.changePassword(current, next, confirm) { biometrics?.passwordChanged() }
                    }, onDone = { page = "account" }, modifier = modifier) }
                page == "support" -> SupportDetails(status, { page = "account" }, modifier)
                ready && page == "location-consent" -> com.sunpride.field.ui.location.LocationConsentScreen(
                    onAgree = { dayAction(after = requestLocation) { h, t -> h.consent(t) } },
                    onDecline = { page = origin }, modifier = modifier)
                ready && page == "location-battery" && batteryGuide != null && guideView != null -> {
                    LaunchedEffect(Unit) {
                        runCatching { kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { batteryGuide.markShown() } }
                    }
                    com.sunpride.field.ui.location.BatteryGuideScreen(guideView!!,
                        onBattery = { batteryGuide.openBattery(context) },
                        onAutostart = { batteryGuide.openAutostart(context) },
                        onDone = { page = origin }, modifier = modifier)
                }
                ready && page == "collections" -> TrackForm("collection", "new") { CollectorScreen(controller,modifier) }
                ready && page == "remit" -> TrackForm("cash_remittance", "new") { RemitCashScreen(controller, modifier) }
                ready && page == "truckstock" -> TrackForm("truck_stock_count", "new") { com.sunpride.field.ui.truckstock.StockRequestScreen(controller, modifier, initialStockRequest) }
                ready && page == "jointcall" -> TrackForm("work_with", "new") { JointCallScreen(controller,modifier) }
                ready && page == "catalogue" -> androidx.compose.runtime.key(backend?.authorizationEpoch) {
                    com.sunpride.field.catalogue.FieldCatalogue(backend, { page = origin }, modifier)
                }
                ready && page == "customer-profiles" -> androidx.compose.runtime.key(backend?.authorizationEpoch) {
                    TrackForm("customer_profile_edit", "edit") {
                        com.sunpride.field.ui.customers.SubmittedCustomersScreen(backend, { page = origin }, modifier, censusEdit, openDrafts) }
                }
                ready && page == "census" -> androidx.compose.runtime.key(draftOwner) {
                    // SP-0277: Add customer (customer_enrollment, new or from a draft) and Edit customer (customer_edit).
                    TrackForm(if (censusEdit != null) "customer_edit" else "customer_enrollment",
                        if (censusEdit != null) "edit" else if (censusDraft.customers.activeId != null) "draft" else "new") {
                    com.sunpride.field.census.CensusScreen(backend, location, { page = origin }, modifier,
                        stores = controller.today.customers, onOpenStore = { id -> customerId = id; page = "customer" },
                        initialName = censusName,
                        editing = censusEdit?.let { id -> controller.today.customers.firstOrNull { it.outletId == id } },
                        onChangeSaved = { censusEdit = null; storeChangesTick++; page = "customer" },
                        onQueued = { controller.refreshCache() }, draftHolder = censusDraft) }
                }
                ready && page == "workforce" -> TrackForm("attendance", "new") { com.sunpride.field.ui.workforce.WorkforceScreen(controller,location,modifier) }
                // SP-0146 v2 messaging: the shared chat module; Back inside it steps back, Back on its list returns here.
                ready && page == "messages" -> com.sunpride.field.chat.FieldMessages(modifier, chatTap, onClose = { page = FieldNav.pageForMode(origin, mode) }, onAtRoot = { chatAtRoot = it },
                    openHref = { href ->
                        Regex("^/stores/([^/?#]+)").find(href)?.groupValues?.get(1)
                            ?.takeIf { id -> controller.today.customers.any { it.outletId == id } }
                            ?.let { id -> customerId = id; page = "customer"; true } ?: false
                    })
                // The Sell area's red selling header runs up under the status bar, as in the Van app (it pads itself).
                ready && page == "sell" && sellHost != null -> com.sunpride.field.sell.SellArea(sellHost, onLeave = { page = "home"; origin = "home" },
                    modifier = PaddingValues(bottom = padding.calculateBottomPadding()).let { Modifier.padding(it).consumeWindowInsets(it) })
                ready && page == "sync" -> SyncDetails(status, onDismiss = { page = origin },
                    onSync = controller::syncNow, busy = controller.syncing, modifier = modifier, now = now,
                    message = controller.syncMessage)
                ready && page == "more" -> FieldNav.moreWorkRows(mode, visits, controller.today.supervisor,
                    FieldFeature.TEAM in features, controller.canRemitCash).let { rows -> MoreScreen(modifier = modifier, status = status, now = now,
                    onSync = { go("sync") }, onAccount = { go("account") }, onSupport = { go("support") },
                    onCatalogue = { go("catalogue") },
                    onProfiles = { censusEdit = null; go("customer-profiles") },
                    // SP-0195: Customer mapping keeps only Products, Add customer and Sync in its work rows.
                    onCensus = if (MoreRow.ADD_CUSTOMER in rows) ({ censusName = ""; censusEdit = null; go("census") }) else null,
                    onWorkforce = if (MoreRow.ATTENDANCE in rows) ({ controller.openWorkforce(); go("workforce") }) else null,
                    onJointCall = if (MoreRow.WORK_WITH in rows) ({ go("jointcall") }) else null,
                    onCollections = if (MoreRow.COLLECTIONS in rows) ({ go("collections") }) else null,
                    onRemitCash = if (MoreRow.REMIT_CASH in rows) ({ go("remit") }) else null,
                    stockRequestUnread = stockRequestUnread,
                    onTruckStock = if (MoreRow.TRUCK_STOCK in rows) ({ go("truckstock") }) else null,
                    onTeam = if (MoreRow.TEAM in rows) ({ go("team") }) else null,
                    onIncentives = if (MoreRow.EARNED_STATEMENTS in rows) ({ go("incentives") }) else null,
                    onBatteryGuide = if (batteryGuide != null) ({ go("location-battery") }) else null,
                    onSignOut = signOut,
                    // SP-0195: the owner may switch modes on this phone (only when the office allows more than one).
                    modes = controller.appModes.modes, mode = mode,
                    onSwitchMode = if (controller.appModes.canSwitch) controller::switchMode else null) }
                controller.diagnostic != null && visits && ready && controller.photoCaptureOpen ->
                    com.sunpride.field.ui.diagnosticvisit.PhotoCaptureScreen(controller, modifier)
                controller.diagnostic != null && visits && ready && controller.activityForm != null ->
                    TrackForm("visit_activity", "new") {
                        com.sunpride.field.ui.diagnosticvisit.ActivityFormScreen(controller.activityForm!!, controller, modifier) }
                controller.diagnostic != null && visits && ready && controller.orderOpen && controller.orderReview ->
                    com.sunpride.field.ui.orders.OrderReviewScreen(controller.diagnostic!!, controller, modifier)
                controller.diagnostic != null && visits && ready && controller.orderOpen && controller.diagnosticCallSheet != null ->
                    TrackForm("order", if (controller.orderDraftId != null) "edit" else "new") {
                        com.sunpride.field.ui.orders.OrderDraftScreen(controller.diagnostic!!, controller.diagnosticCallSheet!!,
                        controller, modifier) }
                controller.diagnostic != null && visits && ready && controller.callSheetOpen && controller.diagnosticCallSheet != null ->
                    TrackForm("call_sheet", "new") {
                        com.sunpride.field.ui.diagnosticvisit.CallSheetScreen(controller.diagnosticCallSheet!!, controller, modifier) }
                // SP-0277: the visit form stays open while its own steps (order, photo, activity) cover it; closing the visit ends it.
                controller.diagnostic != null && visits && ready -> TrackForm("visit", "new", abandonOnLeave = false) {
                    // SP-0432: "Open that visit" switches stores in place; typed fields must not carry over.
                    androidx.compose.runtime.key(controller.diagnostic!!.outletId, controller.diagnostic!!.plannedVisitId) {
                        com.sunpride.field.ui.diagnosticvisit.DiagnosticVisitScreen(
                        controller.diagnostic!!, controller, location, controller::closeDiagnostic, modifier) } }
                ready && page == "route" -> com.sunpride.field.ui.route.RouteScreen(controller.today, location,
                    onNavigate = { uri -> openMaps(context, uri) }, modifier = modifier,
                    onVisit = controller::openDiagnostic, visitEnabled = visits, offline = offline,
                    onAddVisit = if (visits && FieldFeature.UNPLANNED_VISITS in features) ({ page = "customers" }) else null)
                ready && page == "customers" -> com.sunpride.field.ui.customers.CustomerFoldersScreen(customerEntries,
                    onSelect = { folder -> customerFolder = folder; page = "customer-list" }, modifier = modifier,
                    onAdd = addCustomer?.let { add -> { add("") } })
                ready && page == "customer-list" -> androidx.compose.runtime.key(customerFolder) {
                    com.sunpride.field.ui.customers.CustomerFolderListScreen(customerEntries, customerFolder,
                        onOpen = ::openCustomerEntry, modifier = modifier, onAdd = addCustomer,
                        mapping = mode == AppMode.MAPPING, offline = offline || controller.today.stale, now = minuteNow)
                }
                ready && page == "customer" && customer != null -> com.sunpride.field.ui.customers.CustomerDetailScreen(
                    customer, controller.today, onNavigate = { uri -> openMaps(context, uri) },
                    onDial = { uri -> openDialer(context, uri) }, modifier = modifier,
                    onVisit = controller::openDiagnostic, visitEnabled = visits, now = minuteNow,
                    unplannedEnabled = FieldFeature.UNPLANNED_VISITS in features,
                    onEdit = if (visits && STORE_EDIT_ENABLED) ({ editCustomer() }) else null,
                    changeLabel = storeChanges[customer.outletId], backend = backend)
                ready && page == "customer" -> com.sunpride.field.ui.customers.CustomerFoldersScreen(customerEntries,
                    onSelect = { folder -> customerFolder = folder; page = "customer-list" }, modifier = modifier,
                    onAdd = addCustomer?.let { add -> { add("") } })
                ready && page == "team" -> com.sunpride.field.ui.team.TeamScreen(controller.team,
                    controller.teamDirectOnly, controller.teamLoading, minuteNow,
                    onFilter = { controller.loadTeam(it) }, onRefresh = { controller.loadTeam() }, modifier = modifier)
                // SP-0195: Customer mapping's Home is one big Add customer button and the person's own saves.
                ready && mode == AppMode.MAPPING -> com.sunpride.field.ui.mapping.MappingHomeScreen(controller.mappingSaves, now,
                    onAddCustomer = { censusName = ""; censusEdit = null; go("census") }, modifier = modifier,
                    draftCount = censusDraft.savedCount, onDrafts = openDrafts)
                ready -> TodayScreen(controller.today, controller.busy,
                    onSync = controller::syncNow, onSignOut = signOut,
                    onVisit = controller::openDiagnostic, diagnosticEnabled = visits, modifier = modifier, offline = offline,
                    unplannedEnabled = FieldFeature.UNPLANNED_VISITS in features,
                    onRoute = if (FieldTab.ROUTE in modeTabs) ({ page = "route" }) else null, onCustomers = { page = "customers" },
                    onTeam = if (FieldFeature.TEAM in features) ({ go("team") }) else null,
                    showTitle = false, draftCount = censusDraft.savedCount, onDrafts = openDrafts,
                    onAddStore = if (visits) ({ censusName = ""; censusEdit = null; go("census") }) else null,
                    workDay = {
                        dayView?.let { view ->
                        com.sunpride.field.ui.location.WorkDayCard(view, dayBusy,
                            onStart = {
                                // SP-0207: the prominent disclosure always comes before Android's location prompt.
                                when (com.sunpride.field.location.LocationDisclosureGate.onStart(view.consented, view.locationAllowed)) {
                                    com.sunpride.field.location.LocationStep.DISCLOSURE -> go("location-consent")
                                    com.sunpride.field.location.LocationStep.SYSTEM_PROMPT -> requestLocation()
                                    com.sunpride.field.location.LocationStep.START -> dayAction(after = { afterLocationSetup() }, process = "day_start") { h, t -> h.startDay(t) }
                                }
                            },
                            onKeepSharing = guideView?.takeIf {
                                com.sunpride.field.location.BatteryGuideRules.offerAgain(view.sharing, it.unrestricted)
                            }?.let { { go("location-battery") } },
                            onEnd = { dayAction(process = "day_end") { h, t -> h.endDay(t) } },
                            onAllowLocation = {
                                if (!view.consented) go("location-consent")
                                else if (!askedLocation) requestLocation()
                                else openLink(context, "package:${context.packageName}",
                                    android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
                            })
                    } })
                else -> { LaunchedEffect(Unit) { page = FieldNav.pageWhileWaiting(page); origin = "home"; customerId = null }
                    EnrollmentScreen(controller.state, controller.key, controller.busy, controller.error,
                    onCheck = { controller.checkAgain() }, onSignOut = signOut, modifier = modifier,
                    unsent = maxOf(status.queued + status.sending + status.review + status.held, controller.unsentOnPhone),
                    pairingContent = {com.sunpride.integrity.ReplacementPairing(controller::replacementCode)}) }
            } }
        }
        if (biometrics != null && biometrics.offer && controller.state != EnrollmentState.SignedOut) BiometricOffer(
            onAccept = biometrics::enable, onDecline = biometrics::decline)
    }
}

/** SP-0128: shown once after a password sign-in when the phone has a strong fingerprint/face enrolled. */
@Composable
private fun BiometricOffer(onAccept: () -> Unit, onDecline: () -> Unit) {
    androidx.compose.material3.AlertDialog(onDismissRequest = onDecline,
        modifier = Modifier.testTag("biometric-offer"),
        title = { Text("Quick sign-in", style = MaterialTheme.typography.titleMedium) },
        text = { Text("Use fingerprint or face next time.",
            style = MaterialTheme.typography.bodyMedium) },
        confirmButton = { TextButton(onClick = onAccept, modifier = Modifier.testTag("biometric-offer-accept")) {
            Text("Turn on") } },
        dismissButton = { TextButton(onClick = onDecline, modifier = Modifier.testTag("biometric-offer-decline")) {
            Text("Not now") } })
}

/** SP-0128 launch lock: the system prompt sits on top; these buttons retry it or go to the password. */
@Composable
private fun UnlockScreen(busy: Boolean, onUnlock: () -> Unit, onPassword: () -> Unit, modifier: Modifier = Modifier) {
    Column(modifier.fillMaxSize()) {
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(start = 20.dp, end = 20.dp, top = 8.dp, bottom = 20.dp),
            horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically)) {
            SunprideLogo(Modifier.testTag("unlock-logo"), 72.dp)
            Text("Welcome back", style = MaterialTheme.typography.headlineMedium,
                modifier = Modifier.testTag("unlock-title"))
        }
        ActionBar {
            PrimaryBottomButton("Fingerprint / face", onUnlock, Modifier.testTag("unlock-biometric"), !busy)
            SecondaryButton("Use password", onPassword, Modifier.fillMaxWidth().testTag("unlock-password"))
        }
    }
}

/** Opens a web page (the issue tracker) in the browser; false when nothing can open it. */
private fun openLink(context: Context, url: String, action: String = android.content.Intent.ACTION_VIEW): Boolean = try {
    context.startActivity(android.content.Intent(action, url.toUri())
        .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK))
    true
} catch (_: android.content.ActivityNotFoundException) { false }

/** SP-0207 (Google Play): the privacy policy, reachable from the sign-in screen and Account. No browser: a short notice. */
@Composable
internal fun PrivacyPolicyLink(modifier: Modifier = Modifier) {
    val context = LocalContext.current
    TextButton(onClick = {
        if (!openLink(context, PrivacyPolicy.URL))
            android.widget.Toast.makeText(context, "No browser on this phone. Open ${PrivacyPolicy.URL}", android.widget.Toast.LENGTH_LONG).show()
    }, modifier = modifier.heightIn(min = 48.dp)) { Text("Privacy policy") }
}

/** Hands a `tel:` URI to the dialer (the user presses call; no CALL_PHONE permission). */
private fun openDialer(context: Context, uri: String): Boolean = try {
    context.startActivity(android.content.Intent(android.content.Intent.ACTION_DIAL, uri.toUri())
        .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK))
    true
} catch (_: android.content.ActivityNotFoundException) { false }

/** Hands a `geo:` URI to the user's maps app, else web directions; false when nothing can open either. */
private fun openMaps(context: Context, uri: String): Boolean = com.sunpride.field.ui.route.MapLaunch.open(uri) { link ->
    try {
        context.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, link.toUri())
            .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK))
        true
    } catch (_: android.content.ActivityNotFoundException) { false }
}

private object UnconfiguredBackend : FieldBackend {
    override val isSignedIn = false
    override fun loadSigner(): DeviceSigner = error("No device key in preview")
    override fun signIn(email: String, password: String) =
        throw com.sunpride.field.auth.AuthFailure(com.sunpride.field.auth.AuthFailure.Kind.NOT_CONFIGURED)
    override fun signOut() = Unit
    override fun refreshEnrollment(signer: DeviceSigner) = EnrollmentState.SignedOut
}

/** SP-0126: the client's logo exactly as supplied (packages/ui/assets/sunpride-logo.jpg), never recoloured. */
@Composable
fun SunprideLogo(modifier: Modifier = Modifier, size: androidx.compose.ui.unit.Dp = 96.dp) {
    androidx.compose.foundation.Image(androidx.compose.ui.res.painterResource(com.sunpride.field.R.drawable.sunpride_logo),
        contentDescription = "Sunpride", modifier = modifier.size(size).clip(MaterialTheme.shapes.large))
}

@Composable
private fun SignInScreen(environment: AppEnvironment, busy: Boolean, error: String?,
    onSignIn: (String, String) -> Unit, modifier: Modifier = Modifier, onBiometric: (() -> Unit)? = null,
    unsent: Int = 0,
    companyContent: (@Composable () -> Unit)? = null) {
    var email by rememberSaveable { mutableStateOf("") }
    // Never saved: the password and its visibility live only while this screen is shown.
    var password by remember { mutableStateOf("") }
    var showPassword by remember { mutableStateOf(false) }
    val focus = androidx.compose.ui.platform.LocalFocusManager.current
    val canSignIn = environment.isReady && !busy && email.isNotBlank() && password.isNotEmpty()
    val submit = {
        if (canSignIn) {
            val secret = password; password = ""; showPassword = false
            focus.clearFocus(); onSignIn(email.trim(), secret)
        }
    }
    val lifecycle = androidx.lifecycle.compose.LocalLifecycleOwner.current.lifecycle
    androidx.compose.runtime.DisposableEffect(lifecycle) {
        // SP-0128: leaving the app (home, recents, screen off) hides the password again.
        val observer = androidx.lifecycle.LifecycleEventObserver { _, event ->
            if (event == androidx.lifecycle.Lifecycle.Event.ON_STOP) showPassword = false
        }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }
    Column(modifier.fillMaxSize()) {
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(start = 20.dp, end = 20.dp, top = 8.dp, bottom = 20.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                SunprideLogo(Modifier.testTag("sign-in-logo"), 64.dp)
                Column {
                    Text("Sign in", style = MaterialTheme.typography.headlineMedium, modifier = Modifier.testTag("shell-title"))
                }
            }
            if (!environment.isReady) NoticeCard("Setup missing. Ask the office for help.", tone = Look.Tone.BAD,
                textTag = "environment-error")
            LabeledField("Email", email, { email = it }, Modifier.fillMaxWidth().testTag("email"), !busy,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, imeAction = androidx.compose.ui.text.input.ImeAction.Next),
                keyboardActions = androidx.compose.foundation.text.KeyboardActions(onNext = { focus.moveFocus(androidx.compose.ui.focus.FocusDirection.Down) }))
            LabeledField("Password", password, { password = it }, Modifier.fillMaxWidth().testTag("password"), !busy,
                visualTransformation = if (showPassword) androidx.compose.ui.text.input.VisualTransformation.None
                    else PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = androidx.compose.ui.text.input.ImeAction.Done),
                keyboardActions = androidx.compose.foundation.text.KeyboardActions(onDone = { submit() }),
                trailingIcon = {
                    val label = if (showPassword) "Hide password" else "Show password"
                    IconButton(onClick = { showPassword = !showPassword },
                        modifier = Modifier.testTag("password-toggle").semantics { contentDescription = label }) {
                        EyeGlyph(crossed = showPassword)
                    }
                })
            // SP-0186: self-service reset happens on the website; the link uses the app's own server address.
            com.sunpride.field.auth.PasswordChange.forgotPasswordUrl(environment.apiOrigin)?.let { url ->
                val context = androidx.compose.ui.platform.LocalContext.current
                androidx.compose.material3.TextButton(onClick = { openLink(context, url) },
                    modifier = Modifier.heightIn(min = 48.dp).testTag("forgot-password"), enabled = !busy) {
                    Text("Forgot password?")
                }
            }
            PrivacyPolicyLink(Modifier.testTag("sign-in-privacy-policy"))
            if (error != null) NoticeCard(error, tone = Look.Tone.BAD, textTag = "auth-error")
            // FLD-014/E2E-004: work queued before the office removed this phone stays visible, never silently gone.
            if (unsent > 0) NoticeCard(unsentText(unsent), tone = Look.Tone.WARN, textTag = "unsent-on-phone")
            if (companyContent != null) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    androidx.compose.material3.HorizontalDivider(Modifier.weight(1f), color = Look.hairline)
                    Text("or", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    androidx.compose.material3.HorizontalDivider(Modifier.weight(1f), color = Look.hairline)
                }
                companyContent.invoke()
            }
        }
        ActionBar {
            if (onBiometric != null) SecondaryButton("Fingerprint / face", onBiometric, Modifier.fillMaxWidth().testTag("sign-in-biometric"), !busy)
            PrimaryBottomButton(if (busy) "Signing in…" else "Sign in", submit, Modifier.testTag("sign-in"), canSignIn)
        }
    }
}

@Composable
fun EnrollmentScreen(state: EnrollmentState, key: DeviceKeyInfo?, busy: Boolean, error: String?,
    onCheck: () -> Unit, onSignOut: () -> Unit, modifier: Modifier = Modifier, unsent: Int = 0,
    pairingContent: (@Composable ()->Unit)? = null) {
    val context = LocalContext.current
    var expanded by rememberSaveable { mutableStateOf(false) }
    Column(modifier.fillMaxSize()) {
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(start = 20.dp, end = 20.dp, top = 8.dp, bottom = 20.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp)) {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(if (state == EnrollmentState.Removed) "Phone removed" else "Register phone",
                    style = MaterialTheme.typography.headlineMedium, modifier = Modifier.testTag("enrollment-title"))
                Text(if (state == EnrollmentState.Removed) "Ask the office for help."
                    else "Share this code with the office.", style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            if (state == EnrollmentState.Unregistered) {
                NoticeCard("Waiting for office", tone = Look.Tone.WARN, glyph = GlyphKind.CLOCK)
                if (key != null) SectionCard("Phone code") {
                    Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text(key.fingerprint.filter { it.isLetterOrDigit() }.chunked(4).joinToString(" "),
                            fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.titleLarge,
                            modifier = Modifier.testTag("key-fingerprint"))
                        TonalButton(if (expanded) "Hide support key" else "Show support key", { expanded = !expanded },
                            Modifier.testTag("show-full-code"))
                        if (expanded) SelectionContainer { Text(key.publicKey, fontFamily = FontFamily.Monospace,
                            style = MaterialTheme.typography.bodySmall, modifier = Modifier.testTag("public-key")) }
                    }
                } else if (busy) CircularProgressIndicator(Modifier.testTag("key-loading"))
                if (pairingContent != null) SectionCard("Replacing a phone?") {
                    Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 14.dp)) { pairingContent() }
                }
            }
            if (state == EnrollmentState.Removed) {
                if (unsent > 0) NoticeCard(unsentText(unsent), tone = Look.Tone.WARN, textTag = "unsent-on-phone")
            }
            if (error != null) NoticeCard(error, tone = Look.Tone.BAD, textTag = "auth-error")
        }
        ActionBar {
            if (state == EnrollmentState.Unregistered) {
                PrimaryBottomButton("Copy phone code", {
                    key?.let { (context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager)
                        .setPrimaryClip(ClipData.newPlainText("Phone code", it.fingerprint.filter { c -> c.isLetterOrDigit() }.chunked(4).joinToString(" "))) }
                }, Modifier.testTag("copy-key"), key != null)
                SecondaryButton("Check again", onCheck, Modifier.fillMaxWidth().testTag("check-again"), !busy)
            } else {
                PrimaryBottomButton(if (busy) "Checking…" else "Check again", onCheck,
                    Modifier.testTag("check-again-primary"), !busy)
                SecondaryButton("Sign out", onSignOut, Modifier.fillMaxWidth().testTag("sign-out"), !busy, danger = true)
            }
        }
    }
}

@Composable
fun AccountScreen(key: DeviceKeyInfo?, onSignOut: () -> Unit, onBack: () -> Unit,
    onSupport: () -> Unit = {}, modifier: Modifier = Modifier, showKeyDetails: Boolean = true,
    biometrics: BiometricGate? = null, onChangePassword: (() -> Unit)? = null, onBatteryGuide: (() -> Unit)? = null,
    sapContent: (@Composable ()->Unit)? = null, profile: AccountProfile? = null, profileLoading: Boolean = false,
    profileMessage: String? = null, onReloadProfile: () -> Unit = {}) {
    Column(modifier.fillMaxSize().padding(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 12.dp)) {
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(bottom = 16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)) {
            SectionCard("Account") {
                SelectionContainer {
                    Column {
                        ValueRow("Full name", profile?.fullName ?: "Not available", Modifier.testTag("account-full-name"))
                        ValueRow("Email", profile?.email ?: "Not available", Modifier.testTag("account-email"))
                        ValueRow("Role", profile?.roleLabel ?: "Not available", Modifier.testTag("account-role"))
                    }
                }
                if (profileLoading) Text("Loading…", style = MaterialTheme.typography.bodySmall,
                    modifier = Modifier.padding(16.dp).testTag("account-loading"))
                if (profileMessage != null) {
                    Text(profileMessage, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(horizontal = 16.dp))
                    TextButton(onClick = onReloadProfile, enabled = !profileLoading, modifier = Modifier.testTag("account-retry")) { Text("Try again") }
                }
            }
            if (biometrics != null) BiometricSetting(biometrics)
            if (sapContent != null) SectionCard("Credit and updates") {
                Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    sapContent()
                }
            }
            if (onChangePassword != null) SectionCard("Password") {
                ListRow("Change password", "", "lock", Modifier.testTag("change-password-open"),
                    onClick = onChangePassword)
            }
            if (onBatteryGuide != null) SectionCard("Location sharing") {
                ListRow("Location settings", "", "battery",
                    Modifier.testTag("account-battery-guide"), onClick = onBatteryGuide)
            }
            SectionCard("Support") {
                ListRow("App details", "", "info", Modifier.testTag("support-info"), onClick = onSupport)
                PrivacyPolicyLink(Modifier.testTag("account-privacy-policy"))
            }
            SectionCard("This phone") {
                ValueRow("Model", if (Build.MODEL.startsWith("sdk_")) "Android emulator" else Build.MODEL, Modifier.testTag("device-info"))
                ValueRow("OS", "Android ${Build.VERSION.RELEASE}")
                ValueRow("App", "Sunpride Field")
                if (showKeyDetails) ValueRow("Key storage", key?.protection ?: "Unavailable", Modifier.testTag("key-storage"))
                if (showKeyDetails) ValueRow("Fingerprint", key?.fingerprint ?: "Unavailable")
            }
        }
        androidx.compose.foundation.layout.Spacer(Modifier.height(12.dp))
        SecondaryButton("Sign out", onSignOut, Modifier.fillMaxWidth().testTag("sign-out"), danger = true)
    }
}

/** SP-0128 Account toggle: off returns the session to the ordinary store; on asks for the prompt once. */
@Composable
private fun BiometricSetting(gate: BiometricGate) {
    val availability = remember(gate) { gate.availability() }
    val usable = availability == com.sunpride.field.auth.BiometricAvailability.AVAILABLE
    SectionCard("Sign-in") {
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text("Fingerprint / face", style = MaterialTheme.typography.bodyMedium)
                Text(when {
                    gate.enabled -> "On"
                    availability == com.sunpride.field.auth.BiometricAvailability.NOT_ENROLLED ->
                        "Add fingerprint in Settings"
                    !usable -> "Unavailable"
                    else -> "Off"
                }, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.testTag("biometric-status"))
            }
            androidx.compose.material3.Switch(checked = gate.enabled,
                onCheckedChange = { on -> if (on) gate.enable() else gate.disable() },
                enabled = !gate.busy && (gate.enabled || usable),
                modifier = Modifier.testTag("biometric-toggle").semantics {
                    contentDescription = "Fingerprint or face sign-in" })
        }
        gate.message?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall,
            modifier = Modifier.padding(start = 16.dp, end = 16.dp, bottom = 12.dp).testTag("biometric-message")) }
    }
}

/** What the red header says: title, subtitle, the tags the device tests look for, and whether it has a Back arrow. */
private data class HeaderSpec(val title: String, val subtitle: String? = null, val titleTag: String? = null,
    val back: Boolean = false, val backTag: String? = null, val action: HeaderAction? = null)

private fun headerSpec(ready: Boolean, locked: Boolean, signedIn: Boolean, page: String, visitOpen: Boolean,
    controller: FieldController, routeCode: String?, editingStore: Boolean = false, mode: AppMode = AppMode.VISITS): HeaderSpec = when {
    locked || !signedIn -> HeaderSpec("Sunpride Field")
    // A phone still waiting for registration can open Account, Support and Sync, so those keep their own header.
    !ready && page !in setOf("account", "support", "sync", "change-password") -> HeaderSpec("Sunpride Field")
    // The store stays in the header through every step of its visit; the step is the subtitle.
    visitOpen -> HeaderSpec(controller.diagnostic?.outlet ?: "Visit",
        subtitle = if (controller.photoCaptureOpen || controller.activityForm != null || controller.orderOpen ||
            controller.callSheetOpen) null else "Visit",
        back = true, backTag = "visit-back")
    else -> when (page) {
        "home" -> if (mode == AppMode.MAPPING) HeaderSpec("Home", java.time.LocalDate.now(java.time.ZoneId.of("Asia/Manila")).format(
            java.time.format.DateTimeFormatter.ofPattern("EEE, MMM d", java.util.Locale.ENGLISH)), "home-title")
        else HeaderSpec("Today", listOfNotNull(java.time.LocalDate.now(java.time.ZoneId.of("Asia/Manila")).format(
            java.time.format.DateTimeFormatter.ofPattern("EEE, MMM d", java.util.Locale.ENGLISH)),
            routeCode?.let { "Route $it" }).joinToString(" · "), "today-title")
        "route" -> HeaderSpec("Route", titleTag = "route-title")
        "customers" -> HeaderSpec("Customers", titleTag = "customers-title")
        "customer-list" -> HeaderSpec("Customers", titleTag = "customer-list-title", back = true, backTag = "customer-list-back")
        "customer" -> HeaderSpec("Customer", titleTag = "customer-title", back = true, backTag = "customer-back")
        "more" -> HeaderSpec("More")
        "messages" -> HeaderSpec("Messages")
        "account" -> HeaderSpec("Account", titleTag = "account-title", back = true, backTag = "account-back")
        "sync" -> HeaderSpec("Send work", back = true, backTag = "sync-back")
        "support" -> HeaderSpec("App details", back = true, backTag = "support-back")
        "change-password" -> HeaderSpec("Change password", back = true, backTag = "account-back")
        "team" -> HeaderSpec("Team", titleTag = "team-title", back = true, backTag = "team-back")
        "census" -> HeaderSpec(if (editingStore) "Edit customer" else "Add customer", back = true, backTag = "account-back")
        "workforce" -> HeaderSpec("Attendance", back = true, backTag = "workforce-back")
        "jointcall" -> HeaderSpec("Work-With", back = true, backTag = "account-back")
        "collections" -> HeaderSpec("Collector", back = true, backTag = "account-back")
        "remit" -> HeaderSpec("Remit cash", back = true, backTag = "account-back")
        "truckstock" -> HeaderSpec("Truck stock", back = true, backTag = "account-back")
        "catalogue" -> HeaderSpec("Products", back = true, backTag = "account-back")
        "incentives" -> HeaderSpec("Earned statements", back = true, backTag = "account-back")
        "location-consent" -> HeaderSpec("Location sharing", back = true, backTag = "account-back")
        "location-battery" -> HeaderSpec("Keep sharing on", back = true, backTag = "account-back")
        else -> HeaderSpec("Sunpride Field")
    }
}


private val previewEnvironment = AppEnvironment("https://sunpride.cauldnclark.com")
@Preview(name = "Light", showBackground = true)
@Composable private fun LightPreview() = FieldApp(previewEnvironment, dark = false, debug = true)
@Preview(name = "Dark", showBackground = true, uiMode = android.content.res.Configuration.UI_MODE_NIGHT_YES)
@Composable private fun DarkPreview() = FieldApp(previewEnvironment, dark = true, debug = true)
@Preview(name = "Large font", showBackground = true, fontScale = 2f)
@Composable private fun LargeFontPreview() = FieldApp(previewEnvironment, dark = false, debug = true)

/** FLD-014/E2E-004: plain count of work still on this phone that the office has not received. */
internal fun unsentText(unsent: Int): String =
    "$unsent unsent · kept here"
