package com.sunpride.field.census

import android.Manifest
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.ImageCapture
import androidx.camera.core.ImageCaptureException
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.layout.ContentScale
import com.sunpride.field.ui.ActionBar
import com.sunpride.field.ui.bottomSafe
import com.sunpride.field.ui.SafeBottomSheet
import com.sunpride.field.ui.FieldBackend
import com.sunpride.field.ui.FieldTextField
import com.sunpride.field.ui.GlyphKind
import com.sunpride.field.ui.Look
import com.sunpride.field.ui.NoticeCard
import com.sunpride.field.ui.PickerField
import com.sunpride.field.ui.PrimaryBottomButton
import com.sunpride.field.ui.SectionCard
import com.sunpride.field.ui.StatusChip
import com.sunpride.field.ui.TonalButton
import com.sunpride.field.ui.diagnosticvisit.CameraPreview
import com.sunpride.field.ui.diagnosticvisit.VisitLocation
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeoutOrNull
import androidx.compose.foundation.clickable
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import com.sunpride.field.ui.SecondaryButton
import com.sunpride.field.ui.customers.CustomerRecord
import com.sunpride.field.telemetry.Telemetry
import java.io.ByteArrayOutputStream
import java.util.Base64

/** F-011 complete offline survey, independently queued from selling calls.
 * SP-0163: two location choices (Use my location / Search address), landmark, duplicate warning, optional batch.
 * SP-0170: "Add customer" captures the agent's part of the client's customer sheet (CustomerCapture) in the
 * sheet's section/field order and labels; "Edit customer" keeps the change-request form. */
@Composable
fun CensusScreen(backend: FieldBackend?, location: VisitLocation, onBack: () -> Unit, modifier: Modifier = Modifier,
    stores: List<CustomerRecord> = emptyList(), onOpenStore: ((String) -> Unit)? = null, initialName: String = "",
    editing: CustomerRecord? = null, onChangeSaved: (() -> Unit)? = null, onQueued: (() -> Unit)? = null,
    draftHolder: CustomerDraftHolder = remember { CustomerDraftHolder() }) =
    CensusScreenForTest(backend, location, onBack, modifier, stores, onOpenStore, photoForTest = null, initialName = initialName,
        editing = editing, onChangeSaved = onChangeSaved, onQueued = onQueued, draftHolder = draftHolder)

/** Tests only: [photoForTest] starts with a storefront photo (emulators have no working camera). Release code
 * calls [CensusScreen], which always passes null; lint's VisibleForTests check blocks other production callers. */
@androidx.annotation.VisibleForTesting(otherwise = androidx.annotation.VisibleForTesting.PRIVATE)
@OptIn(ExperimentalMaterial3Api::class, androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
internal fun CensusScreenForTest(backend: FieldBackend?, location: VisitLocation, onBack: () -> Unit, modifier: Modifier = Modifier,
    stores: List<CustomerRecord> = emptyList(), onOpenStore: ((String) -> Unit)? = null, photoForTest: ByteArray? = null,
    initialName: String = "", editing: CustomerRecord? = null, onChangeSaved: (() -> Unit)? = null,
    /** FLD-075: a saved customer is waiting work; the app re-reads its outbox status so the pill and Sync count it. */
    onQueued: (() -> Unit)? = null,
    /** SP-0196: the open Add customer form lives here (above the screen), so rebuilding the screen never loses it. */
    draftHolder: CustomerDraftHolder = remember { CustomerDraftHolder() }) {
    // Edit store sends a change request for this store (never a new store); the office approves it first.
    val edit = editing != null && com.sunpride.field.ui.STORE_EDIT_ENABLED
    val current = remember(editing) { editing?.let { CensusRules.Current(it.name, (it.address ?: it.account?.address).orEmpty(),
        it.contactName.orEmpty(), it.contactPhone.orEmpty()) } }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val focus = androidx.compose.ui.platform.LocalFocusManager.current
    val keyboard = androidx.compose.ui.platform.LocalSoftwareKeyboardController.current
    val places = remember(backend) { runCatching { backend?.censusPlaces() }.getOrNull() }
    var config by remember { mutableStateOf<JSONObject?>(null) }
    var history by remember { mutableStateOf<List<CensusRules.Saved>>(emptyList()) }
    var message by remember { mutableStateOf("Loading customer setup…") }
    var busy by remember { mutableStateOf(false) }
    var locationJob by remember { mutableStateOf<kotlinx.coroutines.Job?>(null) }
    var locating by remember { mutableStateOf(false) }
    var locationRequest by remember { mutableLongStateOf(0L) }
    fun stopLocation() {
        locationRequest++
        locationJob?.cancel(); locationJob = null; locating = false
    }
    var savingDraft by remember { mutableStateOf(false) }
    // Edit store: the same form, filled from the store; the office checks the changes before they replace the record.
    // E2E-010: keyed by the store, so the form fills from the customer even when the record arrives after the
    // first frame (it otherwise kept the empty first values: name, owner and phone had to be retyped).
    val editKey = editing?.outletId
    val keep = draftHolder
    val draftOwner = remember(backend) { backend?.customerDraftOwner }
    val draftSession = remember(keep) { keep.session }
    // SP-0196: a rebuilt screen starts from the form kept above it, never from an older phone copy.
    val held = if (edit) null else keep.draft
    // QA retest: an explicit per-store key, so a value saved earlier on this screen (for example an empty
    // Add customer form) is never restored into Edit customer; the agent must not retype the name.
    val saveKey = "census-${editKey ?: "new"}"
    var name by rememberSaveable(editKey, key = "$saveKey-name") { mutableStateOf((editing?.name ?: initialName).take(80)) }
    var address by rememberSaveable(editKey, key = "$saveKey-address") { mutableStateOf(editing?.let { it.address ?: it.account?.address }.orEmpty()) }
    var owner by rememberSaveable(editKey, key = "$saveKey-owner") { mutableStateOf(editing?.contactName.orEmpty()) }
    var phone by rememberSaveable(editKey, key = "$saveKey-phone") { mutableStateOf(editing?.contactPhone.orEmpty()) }
    LaunchedEffect(editKey) {
        val start = current ?: return@LaunchedEffect
        val filled = CensusRules.prefill(start, CensusRules.Current(name, address, owner, phone))
        name = filled.name.take(80); address = filled.address; owner = filled.ownerName; phone = filled.ownerPhone
    }
    var batch by rememberSaveable { mutableStateOf("") }; var channel by rememberSaveable { mutableStateOf("") }
    var subchannel by rememberSaveable { mutableStateOf("") }; var estimatedClass by rememberSaveable { mutableStateOf("D") }
    var landmark by rememberSaveable { mutableStateOf("") }
    var mode by rememberSaveable { mutableStateOf(if (held?.fix != null) "gps" else "") } // "", "gps", "places"
    var fix by remember { mutableStateOf<JSONObject?>(held?.fix) }; var jpeg by remember { mutableStateOf(held?.photo ?: photoForTest) }
    var lastFix by remember { mutableStateOf<Pair<Double, Double>?>(null) }
    var reverse by remember { mutableStateOf<CensusPlaces.Address?>(null) }
    var autoAddress by remember { mutableStateOf<String?>(null) }
    var locationNote by remember { mutableStateOf<String?>(null) }
    var query by rememberSaveable { mutableStateOf("") }
    var session by remember { mutableStateOf(CensusPlaces.session()) }
    var predictions by remember { mutableStateOf<List<CensusPlaces.Prediction>>(emptyList()) }
    var picked by remember { mutableStateOf<CensusPlaces.Address?>(null) }
    var searchNote by remember { mutableStateOf<String?>(null) }
    var duplicates by remember { mutableStateOf<List<DuplicateRules.Candidate>>(emptyList()) }
    var pending by remember { mutableStateOf<JSONObject?>(null) }
    // SP-0170 Add customer: the client's fields; reference lists from the census setup, geography kept on the phone.
    val setup = remember(config) { CustomerCapture.setup(config) }
    var form by remember { mutableStateOf(held?.form ?: CustomerCapture.Form()) }
    // Search text may be a store, code or address. Offer it explicitly, never as the person's name.
    var searchedName by remember { mutableStateOf(initialName.trim().take(200).takeIf {
        !edit && held?.isEmpty() != false && keep.customers.activeId == null && it.isNotEmpty()
    }) }
    // SP-0220: Edit customer edits the same structured address as Add customer, starting from the saved parts.
    LaunchedEffect(editKey) { if (edit) form = CensusRules.formFromParts(editing!!.addressParts, form) }
    var geography by remember { mutableStateOf<CustomerCapture.Geography?>(null) }
    var geoNote by remember { mutableStateOf<String?>(null) }
    var formErrors by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    // SP-0176: the unsaved form is kept on the phone (Back, app restart) until saved or discarded.
    var draftLoaded by remember { mutableStateOf(!edit && keep.loaded) }
    var draftRestored by remember { mutableStateOf(held != null && !held.isEmpty()) }
    var savedDrafts by remember { mutableStateOf(keep.customers.saved) }
    val requestedDrafts = remember { keep.openList.also { keep.openList = false } }
    var showDrafts by remember { mutableStateOf(requestedDrafts || (held == null && initialName.isBlank() && keep.customers.saved.isNotEmpty())) }
    LaunchedEffect(keep.customers) { if (showDrafts) savedDrafts = keep.customers.saved }
    var savedNotice by keep::savedNotice
    val keyRequesters = remember { mutableMapOf<String, BringIntoViewRequester>() }
    fun requester(key: String) = keyRequesters.getOrPut(key) { BringIntoViewRequester() }
    // Live test 2026-11-09: Save must never look like it does nothing.
    var attempted by remember { mutableStateOf(false) }
    var saveNote by remember { mutableStateOf<String?>(null) }
    val requesters = remember { CensusRules.Field.entries.associateWith { BringIntoViewRequester() } }
    var camera by remember { mutableStateOf(false) }; var capture by remember { mutableStateOf<ImageCapture?>(null) }
    val editDraft = if (edit) com.sunpride.field.ui.rememberFormDraft(backend, "customer-edit:${editing!!.outletId}") { o ->
        name = o.optString("name"); address = o.optString("address"); owner = o.optString("owner"); phone = o.optString("phone")
        landmark = o.optString("landmark"); mode = o.optString("mode")
        CustomerCapture.parseDraft(o.optString("customer"))?.let { form = it.form; fix = it.fix; jpeg = it.photo }
    } else null
    val notificationPermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        Telemetry.permission(context, "android.permission.POST_NOTIFICATIONS", granted) // SP-0277
        if (granted) runCatching { CustomerDraftReminders.update(context, keep.savedCount, announce = true) }
    }
    val cameraPermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        Telemetry.permission(context, Manifest.permission.CAMERA, it); camera = it; if (!it) message = "Camera access was not granted. You can save without a photo." }
    val locationPermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        Telemetry.permissions(context, it)
        message = "Tap Use my location again after allowing precise location."
    }
    LaunchedEffect(backend) {
        try {
            // Load phone drafts independently of setup downloads: saving a draft never needs a connection.
            // The phone copy only matters when nothing is kept above the screen (the app was closed since).
            if (!edit && backend != null && !draftLoaded) {
                if (!keep.loaded) {
                    val json = withContext(Dispatchers.IO) { backend.customerDraft() }
                    check(keep.session == draftSession && backend.customerDraftOwner == draftOwner)
                    keep.restoreIfUnloaded(json)
                }
                // The app's parallel preload may have filled the holder after this
                // screen's first composition. Hydrate from it even without a disk read.
                check(keep.session == draftSession && backend.customerDraftOwner == draftOwner)
                savedDrafts = keep.customers.saved
                showDrafts = requestedDrafts || (keep.customers.active == null && initialName.isBlank() && savedDrafts.isNotEmpty())
                val kept = keep.draft
                if (kept != null && (!kept.isEmpty() || keep.customers.activeId != null)) {
                    form = kept.form; searchedName = null
                    fix = kept.fix; jpeg = kept.photo ?: jpeg; if (kept.fix != null) mode = "gps"; draftRestored = true
                }
            }
            draftLoaded = true
            config = runCatching { withContext(Dispatchers.IO) { backend?.censusConfig() } }.getOrNull()
            history = runCatching { withContext(Dispatchers.IO) { backend?.censusSaved().orEmpty() } }.getOrDefault(emptyList())
            message = if (config == null) "Connect once to download the customer setup. You can still save drafts."
                else if (!edit && CustomerCapture.setup(config) == null) "Connect once to download the customer lists. You can still save drafts."
                else if (draftRestored) DRAFT_KEPT
                else "Saved customers stay encrypted on this phone until the next sync."
        } catch (e: Exception) {
            if (e is kotlinx.coroutines.CancellationException) throw e
            message = if (!edit && !keep.loaded) "Could not open your customer drafts. Go back and try again; your saved drafts have not been changed."
                else "Customer setup is unavailable. Connect and refresh your signed-in account."
        }
    }
    // SP-0176: keep the draft on every change (debounced), and once more when the screen closes.
    val draftAllowed by rememberUpdatedState(draftLoaded && !edit && savedNotice == null && !savingDraft && !busy && !showDrafts && keep.session == draftSession)
    // SP-0196: every change is kept above the screen at once; the phone copy follows (numbered, newest wins).
    SideEffect { if (draftAllowed) keep.keep(CustomerCapture.Draft(form, fix, jpeg)) }
    fun persistDraft(json: String?, ticket: Long) {
        val b = backend ?: error("Customer draft storage unavailable")
        check(b.customerDraftOwner == draftOwner) { "Session changed" }
        check(keep.persist(ticket) {
            check(keep.session == draftSession && b.customerDraftOwner == draftOwner) { "Session changed" }
            // Explicit draft actions retain phone-only work through a refresh hold too.
            // The checkpoint writer never shares held work or grants submission access.
            b.checkpointCustomerDraft(json)
        }) { "A newer customer draft was already saved." }
    }
    fun draftCheckpoint(): (() -> Boolean)? {
        val b = backend ?: return null
        if (!draftAllowed || busy || savingDraft || showDrafts || savedNotice != null || keep.session != draftSession) return null
        // Read the current input states even if the last keystroke has not recomposed yet.
        return keep.checkpoint(CustomerCapture.Draft(form, fix, jpeg)) { json ->
            check(keep.session == draftSession && b.customerDraftOwner == draftOwner) { "Session changed" }
            b.checkpointCustomerDraft(json)
        }
    }
    fun draftWriteFailed(e: Exception) {
        Telemetry.error("storage", "customer_draft_write_failed", e)
        message = "Could not keep your latest changes. Tap Save as draft to try again."
    }
    LaunchedEffect(form, fix, jpeg, draftLoaded, savingDraft, busy, showDrafts) {
        if (!draftAllowed || backend == null) return@LaunchedEffect
        delay(400)
        val write = draftCheckpoint() ?: return@LaunchedEffect
        try { withContext(Dispatchers.IO) { write() } }
        catch (e: Exception) {
            if (e is kotlinx.coroutines.CancellationException) throw e
            draftWriteFailed(e)
        }
    }
    val lifecycle = androidx.lifecycle.compose.LocalLifecycleOwner.current.lifecycle
    DisposableEffect(backend, lifecycle) {
        // Home/app switching does not dispose Compose. Checkpoint now rather than wait
        // for the typing debounce; leave uses the same numbered snapshot and guards.
        fun flushDraft() {
            val write = draftCheckpoint() ?: return
            Thread {
                try { write() }
                catch (e: Exception) { scope.launch { draftWriteFailed(e) } }
            }.start()
        }
        val checkpoints = CustomerDraftLifecycle(lifecycle, ::flushDraft)
        onDispose { checkpoints.close() }
    }
    // Sales Organization defaults from the agent's assignment once the setup is known.
    LaunchedEffect(setup) {
        if (!edit && setup != null) {
            if (form.salesOrgCode.isEmpty()) form = form.copy(salesOrgCode = CustomerCapture.start(setup).salesOrgCode)
            form = CustomerCapture.resolveAssignment(form, setup)
        }
    }
    LaunchedEffect(backend, setup) {
        if (backend == null) return@LaunchedEffect
        val provinces = (setup?.provinceCodes.orEmpty() + listOfNotNull(editing?.addressParts?.get("provinceCode"))).distinct()
        geography = runCatching { withContext(Dispatchers.IO) { backend.customerGeography(provinces) } }.getOrNull()
        if (geography == null) geoNote = "Connect once to download the Region, Province and Municipality lists."
    }
    // Key on list readiness too: restored province codes can precede the geography download.
    val barangayDownloadProvince = CustomerCapture.barangayProvinceToDownload(form, geography)
    LaunchedEffect(backend, barangayDownloadProvince) {
        val province = barangayDownloadProvince ?: return@LaunchedEffect
        val got = runCatching { withContext(Dispatchers.IO) { backend?.customerGeography(listOf(province)) } }.getOrNull()
        if (got != null && got.hasBarangays(province)) { geography = got; geoNote = null }
        else geoNote = if (edit) "The Barangay list for this province is not on the phone yet. Connect to download it, or type the place for the office to check."
            else "The Barangay list for this province is not on the phone yet. Connect and reopen Add customer to download it, or use Save as draft to finish later."
    }
    // Recover recognizable saved geography without erasing child answers or a manually entered ZIP.
    LaunchedEffect(geography, form.regionCode, form.provinceCode, form.municipalityCode, form.barangayCode) {
        if (!edit) {
            val resolved = CustomerCapture.resolveBarangay(CustomerCapture.resolveMunicipality(
                CustomerCapture.resolveGeography(form, geography), geography), geography)
            formErrors = formErrors - changedKeys(form, resolved)
            form = resolved
        }
    }
    val searchOffered = CensusRules.addressSearch(config) && places != null
    val showBatch = CensusRules.showBatchPicker(config)
    // Contract: suggestions after 3 characters, 300 ms debounce, one session per search, biased to the last fix.
    LaunchedEffect(query, mode) {
        if (mode != "places" || places == null) return@LaunchedEffect
        val text = query.trim()
        if (text.length < 3 || text == picked?.formattedAddress) { predictions = emptyList(); return@LaunchedEffect }
        delay(300)
        when (val r = withContext(Dispatchers.IO) { places.autocomplete(text, session, lastFix?.first, lastFix?.second) }) {
            is CensusPlaces.Result.Ok -> { predictions = r.value; searchNote = if (r.value.isEmpty()) "No matching address. Try other words." else null }
            CensusPlaces.Result.Offline -> { predictions = emptyList(); searchNote = OFFLINE_SEARCH }
            CensusPlaces.Result.Unavailable -> { predictions = emptyList(); searchNote = "Address search is not available right now. Use my location instead." }
        }
    }
    fun choices(key: String): List<Pair<String, String>> = config?.optJSONArray(key)?.let { a ->
        (0 until a.length()).map { a.getJSONObject(it) }.filter { key != "subchannels" || it.getJSONObject("data").getString("channelId") == channel }
            .map { it.getString("id") to it.optString("label", it.optString("name")) }
    }.orEmpty()
    fun missingNow() = if (edit) CensusRules.missingForChange(name, owner)
        else CensusRules.missing(name, owner, phone, channel, subchannel, mode, fix != null, picked != null, address, jpeg != null)
    val marked = if (attempted && edit) missingNow().toSet() else emptySet()
    fun customerMissing() = CustomerCapture.missing(form, setup, geography, fix != null, jpeg != null)
    // SP-0277: Add customer is the customer_enrollment form, Store › Edit the customer_edit form (names only).
    val telemetryForm = if (edit) "customer_edit" else "customer_enrollment"
    LaunchedEffect(form, fix, jpeg, setup, geography, name, owner, phone) {
        runCatching { Telemetry.formMissing(telemetryForm, if (edit) missingNow().map { it.name.lowercase() } else customerMissing().map { it.key }) }
    }
    // Missing (after a Save attempt) or invalid fields, by contract key, with the message to show under each.
    val customerMarks: Map<String, String> = if (edit) emptyMap() else
        (if (attempted) customerMissing().associate { it.key to it.message } else emptyMap()) + formErrors
    fun useMyLocation() {
        // Do not restart a satellite cold start on repeated taps, or lock customer saving behind it.
        if (locating || busy || savingDraft) return
        if (location.requiresPermission && ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            locationPermission.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)); return
        }
        // E2E-010: on Edit the searched pin and the agent's own fix are kept side by side (both are sent).
        if (!edit || picked == null) { mode = "gps"; picked = null }
        predictions = emptyList()
        val request = ++locationRequest
        locating = true
        locationNote = CustomerLocation.SEARCHING
        locationJob = scope.launch {
            try {
                val result = CustomerLocation.capture(location, fix)
                if (request != locationRequest || keep.session != draftSession || backend?.customerDraftOwner != draftOwner) return@launch
                fix = result.fix
                result.record()
                fix?.let { lastFix = it.getDouble("latitude") to it.getDouble("longitude") }
                locationNote = result.note
            } finally { if (request == locationRequest) locating = false }
        }
    }
    fun pick(p: CensusPlaces.Prediction) {
        val api = places ?: return
        scope.launch {
            busy = true
            try {
                when (val r = withContext(Dispatchers.IO) { api.details(p.placeId, session) }) {
                    is CensusPlaces.Result.Ok -> {
                        withContext(Dispatchers.Main.immediate) { focus.clearFocus() }; picked = r.value; predictions = emptyList(); query = r.value.formattedAddress; searchNote = null
                        address = r.value.formattedAddress; autoAddress = address; if (!edit) fix = null
                        session = CensusPlaces.session() // the session ends with the details call
                    }
                    CensusPlaces.Result.Offline -> searchNote = OFFLINE_SEARCH
                    CensusPlaces.Result.Unavailable -> searchNote = "Could not open that address. Try again or use my location."
                }
            } finally { busy = false }
        }
    }
    fun reset(keepLocation: Boolean = true) {
        stopLocation()
        name = ""; address = ""; owner = ""; phone = ""; fix = null; jpeg = null; landmark = ""; mode = ""; picked = null
        reverse = null; autoAddress = null; query = ""; predictions = emptyList(); locationNote = null; searchNote = null
        duplicates = emptyList(); pending = null; attempted = false; saveNote = null; searchedName = null
        form = if (keepLocation) CustomerCapture.start(setup).copy(regionCode = form.regionCode, provinceCode = form.provinceCode,
            municipalityCode = form.municipalityCode) else CustomerCapture.start(setup)
        formErrors = emptyMap()
    }
    fun storeDrafts(next: CustomerDrafts, notice: String, list: Boolean = false, after: () -> Unit = {}) {
        if (busy || !draftLoaded || backend == null || keep.session != draftSession) return
        stopLocation() // a late fix must never land in a different or already-saved draft
        val json = next.json(); val ticket = keep.ticket()
        val progress = CustomerEnrollmentProgress.stored(keep.customers, next)
        busy = true; savingDraft = true
        scope.launch {
            try {
                // Finish a requested phone write even if Back closes the screen during IO.
                withContext(kotlinx.coroutines.NonCancellable) {
                    withContext(Dispatchers.IO) { persistDraft(json, ticket) }
                    check(keep.session == draftSession && backend.customerDraftOwner == draftOwner)
                    keep.replace(next); savedDrafts = next.saved
                    progress?.record()
                    runCatching { CustomerDraftReminders.update(context, next.saved.size, announce = notice == DRAFT_SAVED) }
                    if (notice == DRAFT_SAVED && android.os.Build.VERSION.SDK_INT >= 33 &&
                        ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
                        notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
                    // SP-0277: the form left for the drafts list (saved as a draft) or was started again (discarded).
                    Telemetry.formAbandon(telemetryForm, if (notice == DRAFT_SAVED || list) "saved_draft" else "close")
                    reset(keepLocation = false); camera = false; draftRestored = false; showDrafts = list
                    message = notice
                    after()
                }
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                saveNote = "Could not save the draft. Your entries are still here. Try again."
            } finally { busy = false; savingDraft = false }
        }
    }
    fun browseDrafts() {
        focus.clearFocus()
        val d = CustomerCapture.Draft(form, fix, jpeg)
        val next = if (!d.isEmpty() || keep.customers.activeId != null) keep.customers.save(d)
            else keep.customers.copy(active = null)
        storeDrafts(next, "Open a draft to continue, or add another customer.", list = true)
    }
    LaunchedEffect(requestedDrafts, draftLoaded) {
        // Opening Drafts from Home must keep the active form too, not overwrite it or
        // hit CustomerDrafts.open's protection when another unfinished form is open.
        if (requestedDrafts && draftLoaded && keep.customers.active?.isEmpty() == false) browseDrafts()
    }
    fun discardDraft(after: () -> Unit = {}) {
        storeDrafts(keep.customers.clear(), "Started again. This draft was discarded; your other drafts were kept.", after = after)
    }
    fun openDraft(id: String) {
        if (busy) return
        val next = keep.customers.open(id)
        val d = checkNotNull(next.active)
        reset(keepLocation = false); keep.replace(next)
        form = CustomerCapture.resolveBarangay(CustomerCapture.resolveMunicipality(CustomerCapture.resolveAssignment(d.form, setup), geography), geography)
        fix = d.fix; jpeg = d.photo; mode = if (d.fix == null) "" else "gps"
        camera = false; showDrafts = false
        draftRestored = true; message = DRAFT_KEPT
    }
    fun queue(p: JSONObject) {
        val backendNow = backend ?: return
        stopLocation()
        val complete = !CensusRules.isChange(p) && p.optBoolean("submitForApproval")
        val completed = if (CensusRules.isChange(p)) keep.customers else
            keep.customers.queued(p, CustomerCapture.Draft(form, fix, jpeg), complete)
        val ticket = keep.ticket()
        val operationEpoch = backendNow.authorizationEpoch
        busy = true // synchronously: a second tap can never reach the cleared form
        scope.launch {
            try {
                CensusRules.validate(p)
                withContext(kotlinx.coroutines.NonCancellable) {
                    withContext(Dispatchers.IO) {
                        check(keep.persist(ticket) {
                            check(keep.session == draftSession && backendNow.authorizationEpoch == operationEpoch && backendNow.customerDraftOwner == draftOwner)
                            if (CensusRules.isChange(p)) backendNow.queueCensus(p)
                            else backendNow.queueCustomer(p, completed.json())
                        })
                    }
                    if (!CensusRules.isChange(p)) {
                        check(keep.session == draftSession && backendNow.customerDraftOwner == draftOwner)
                        keep.replace(completed); savedDrafts = completed.saved
                        runCatching { CustomerDraftReminders.update(context, completed.saved.size, announce = completed.saved.isNotEmpty()) }
                        if (completed.saved.isNotEmpty() && android.os.Build.VERSION.SDK_INT >= 33 &&
                            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
                            notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
                        reset(); draftRestored = false
                        savedNotice = if (!complete) "Saved in Drafts. Add the location before submitting for approval."
                            else if (isOnline(context)) SAVED_ONLINE else SAVED_OFFLINE
                    }
                }
                Telemetry.formSubmit(telemetryForm, if (isOnline(context)) "success" else "queued_offline")
                if (CensusRules.isChange(p)) Telemetry.process(telemetryForm, "submit", "completed", ref = p.optString("captureId").ifEmpty { null })
                else CustomerEnrollmentProgress.queued(p).record()
                onQueued?.invoke()
                history = runCatching { withContext(Dispatchers.IO) { backendNow.censusSaved() } }.getOrDefault(history)
                if (CensusRules.isChange(p)) {
                    message = "Change saved on phone. The office checks it first."
                    onChangeSaved?.invoke()
                    return@launch
                }
                message = if (complete) "Customer saved on this phone. The CDM reviews and verifies it after sync."
                    else "Saved in Drafts. Add the location, then submit for approval. Your saved details are kept."

            } catch (e: Exception) {
                Telemetry.formSubmit(telemetryForm, if (e is IllegalArgumentException) "validation_failed" else "error")
                if (CensusRules.isChange(p)) Telemetry.process(telemetryForm, "submit", "failed", errorCode = e.javaClass.simpleName)
                else CustomerEnrollmentProgress.failed(p, e.javaClass.simpleName).record()
                if (e !is IllegalArgumentException) Telemetry.error("storage", "customer_queue_failed", e)
                message = if (e is IllegalArgumentException) e.message ?: "Complete every field." else "Could not save. Check your offline recording access and retry."
                saveNote = message
            }
            finally { busy = false }
        }
    }
    fun build(acknowledged: List<String>): JSONObject {
        val place = picked?.takeIf { mode == "places" }?.let {
            CensusRules.Place(it.placeId ?: "", it.latitude ?: Double.NaN, it.longitude ?: Double.NaN, it.formattedAddress, it.components.json())
        }
        if (!edit) fix = CustomerLocation.best(fix, location.cachedCustomerFix(), System.currentTimeMillis())
        if (!edit) return CustomerCapture.payload(CensusRules.captureId(), form, geography, System.currentTimeMillis(),
            fix, jpeg?.let { Base64.getEncoder().encodeToString(it) }, acknowledged).also { p ->
                keep.customers.activeId?.let { p.put("customerDraftId", it) }
                keep.customers.preparePayload(p)
                p.put("submitForApproval", !p.isNull("location"))
            }
        if (edit) return CensusRules.changePayload(CensusRules.captureId(), editing!!.outletId, name,
            CensusRules.addressLine(form, geography).ifEmpty { form.street1 }, owner, phone,
            System.currentTimeMillis(), if (mode == "gps" || (mode == "places" && place != null)) fix?.takeIf { CustomerLocation.usable(it, System.currentTimeMillis()) } else null,
            place, landmark, jpeg?.let { Base64.getEncoder().encodeToString(it) }, CensusRules.addressPartsJson(form))
        return CensusRules.payload(CensusRules.captureId(), CensusRules.chosenBatch(showBatch, batch), name, address, owner, phone, channel, subchannel,
            estimatedClass, System.currentTimeMillis(), if (mode == "gps") fix else null, place, landmark,
            reverse?.takeIf { mode == "gps" }?.let { it.formattedAddress to it.components.json() }, acknowledged,
            jpeg?.let { Base64.getEncoder().encodeToString(it) } ?: "")
    }
    fun saveAsDraft() {
        focus.clearFocus()
        storeDrafts(keep.customers.save(CustomerCapture.Draft(form, fix, jpeg)), DRAFT_SAVED, list = true)
    }
    fun save() {
        backend ?: return
        if (busy || (!edit && !draftLoaded)) return // never overwrite drafts before they have loaded
        saveNote = null
        if (!edit) {
            // Leave room for the missing-field guidance and choices, not the last text field's keyboard.
            focus.clearFocus(); keyboard?.hide()
            if (setup == null) { saveNote = "Connect once to download the customer lists, or use Save as draft to finish later."
                Telemetry.formSubmit(telemetryForm, "error"); return }
            // Resolve recognizable typed answers before both validation and payload creation.
            form = CustomerCapture.resolveBarangay(CustomerCapture.resolveMunicipality(CustomerCapture.resolveAssignment(form, setup), geography), geography)
            val miss = customerMissing()
            val errors = CustomerCapture.draftErrors(form, setup, geography, fix?.optDouble("latitude"), fix?.optDouble("longitude"))
                .associate { it.field to it.message }
            formErrors = errors
            if (miss.isNotEmpty() || errors.isNotEmpty()) {
                // SP-0277: which fields stopped the submit (names and fixed codes only).
                Telemetry.formErrors(telemetryForm, miss.associate { it.key to "required" } + errors.mapValues { "invalid" })
                Telemetry.formSubmit(telemetryForm, "validation_failed", miss.map { it.key } + errors.keys)
                attempted = true
                val first = (miss.map { it.key } + errors.keys).minByOrNull { MARK_ORDER.indexOf(it).let { i -> if (i < 0) 99 else i } }
                if (miss.isEmpty()) saveNote = errors.values.first()
                scope.launch { delay(50); first?.let { requester(it).bringIntoView() } }
                return
            }
            mode = "gps"
        } else {
        val miss = missingNow()
        if (miss.isNotEmpty()) {
            Telemetry.formErrors(telemetryForm, miss.associate { it.name.lowercase() to "required" })
            Telemetry.formSubmit(telemetryForm, "validation_failed", miss.map { it.name.lowercase() })
            // Never silent: mark every missing field and scroll to the first one.
            attempted = true
            scope.launch { delay(50); requesters[miss.first()]?.bringIntoView() }
            return
        }
        }
        busy = true // synchronously, before the coroutine is dispatched
        scope.launch {
            try {
                // SP-0241: saving text/photo changes never waits for GPS, reverse
                // lookup or address search. An available usable fix rides the capture.
                val draft = build(emptyList()); CensusRules.validate(draft)
                if (edit) {
                    // A change is for this store: no duplicate check, nothing to send when nothing changed.
                    if (!CensusRules.changed(current!!, name, current.address, owner, phone, landmark, draft.has("location"), jpeg != null) &&
                        !CensusRules.addressPartsChanged(editing!!.addressParts, form)) {
                        saveNote = "Nothing was changed."; return@launch
                    }
                    busy = false; queue(draft); return@launch
                }
                val loc = draft.optJSONObject("location")
                val dupName = if (edit) name else CustomerCapture.storeName(form); val dupPhone = if (edit) phone else form.mobileNo
                val query = DuplicateRules.Store("", dupName, dupPhone, loc?.getDouble("latitude"), loc?.getDouble("longitude"), draft.optString("placeId").ifEmpty { null })
                val identity = CustomerDuplicateIdentity.forDraft(
                    keep.customers.saved.firstOrNull { it.id == keep.customers.activeId }, stores)
                val local = DuplicateRules.find(query, stores.filterNot { identity.matches(it.outletId) }
                    .map { DuplicateRules.Store(it.outletId, it.name, null, it.latitude, it.longitude, address = it.address) })
                val server = places?.let { api -> withTimeoutOrNull(5_000) { withContext(Dispatchers.IO) {
                    api.duplicateCheck(dupName.trim(), dupPhone.trim(), query.latitude, query.longitude, query.placeId, identity) } } }
                val found = DuplicateRules.merge(local, (server as? CensusPlaces.Result.Ok)?.value.orEmpty())
                busy = false
                if (found.isEmpty()) queue(draft) else { duplicates = found; pending = draft }
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                message = if (e is IllegalArgumentException) e.message ?: "Complete every field." else "Could not save. Check your offline recording access and retry."
                saveNote = message
            }
            finally { busy = false }
        }
    }
    if (!edit && !draftLoaded) {
        Column(modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            NoticeCard(message, tone = Look.Tone.NEUTRAL, glyph = GlyphKind.LOCK, textTag = "customer-draft-loading")
            SecondaryButton("Go back", onBack, Modifier.fillMaxWidth())
        }
        return // Do not accept typing that a delayed local read could overwrite.
    }
    Column(modifier.fillMaxSize().imePadding()) {
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)) {
            if (edit) Text("The office checks your changes first.", style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.testTag("census-edit-note"))
            NoticeCard(message, tone = if (config == null) Look.Tone.WARN else Look.Tone.NEUTRAL,
                glyph = if (config == null) GlyphKind.INFO else GlyphKind.LOCK, textTag = "census-message")
            if (!edit && draftLoaded) {
                StatusChip("Draft · not sent for approval", Look.Tone.NEUTRAL, textTag = "customer-draft-state")
                if (!showDrafts) {
                    Text("Entries are kept automatically on this phone. Continue later from Drafts.",
                        style = MaterialTheme.typography.bodySmall, modifier = Modifier.testTag("customer-draft-help"))
                }
                if (showDrafts) {
                    SectionCard("Drafts") {
                        Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text("Open a draft to finish it, then tap Submit for approval. After sync, the office can see drafts but cannot approve them.", style = MaterialTheme.typography.bodySmall)
                            if (savedDrafts.isEmpty()) Text("No saved drafts yet.", modifier = Modifier.testTag("customer-drafts-empty"))
                            savedDrafts.forEach { entry ->
                                TonalButton(entry.name, { openDraft(entry.id) },
                                    Modifier.fillMaxWidth().testTag("customer-draft-${entry.id}"), !busy)
                            }
                        }
                    }
                } else SecondaryButton("Drafts (${savedDrafts.size})", ::browseDrafts,
                    Modifier.fillMaxWidth().testTag("customer-drafts"), !busy)
            }
            if (edit || !showDrafts) {
            if (!edit) CustomerSections(setup ?: CustomerCapture.Setup("", emptyList(), CustomerMaster.ReferenceIndex(emptyList())), geography, form, { formErrors = formErrors - changedKeys(form, it); form = it }, customerMarks, ::requester,
                geoNote, fix, busy, locating, ::useMyLocation, locationNote, searchedName)
            if (edit) {
            SectionCard("Customer") {
                Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    if (showBatch && !edit) CensusPicker("Gathering batch (optional)", choices("batches"), batch, { batch = it }, "census-batch",
                        empty = "Ongoing gathering (default)")
                    Marked(CensusRules.Field.NAME, marked, requesters) { FieldTextField(name, { name = it }, label = { Text("Customer name") }, singleLine = true, field = "name", isError = CensusRules.Field.NAME in marked, modifier = Modifier.fillMaxWidth().testTag("census-name")) }
                }
            }
            SectionCard("Owner") {
                Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Marked(CensusRules.Field.OWNER, marked, requesters) { FieldTextField(owner, { owner = it }, label = { Text("Owner contact name") }, singleLine = true, field = "owner", isError = CensusRules.Field.OWNER in marked, modifier = Modifier.fillMaxWidth().testTag("census-owner")) }
                    Marked(CensusRules.Field.PHONE, marked, requesters) { FieldTextField(phone, { phone = it }, label = { Text("Owner phone") }, singleLine = true, field = "phone", isError = CensusRules.Field.PHONE in marked, modifier = Modifier.fillMaxWidth().testTag("census-phone"),
                        keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(keyboardType = androidx.compose.ui.text.input.KeyboardType.Phone)) }
                }
            }
            if (!edit) SectionCard("Channel") {
                Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Marked(CensusRules.Field.CHANNEL, marked, requesters) { CensusPicker("Channel", choices("channels"), channel, { channel = it; subchannel = "" }, "census-channel") }
                    Marked(CensusRules.Field.SUBCHANNEL, marked, requesters) { CensusPicker("Sub-channel", choices("subchannels"), subchannel, { subchannel = it }, "census-subchannel",
                        empty = if (channel.isEmpty()) "Choose a channel first" else "Choose…") }
                    CensusPicker("Estimated revenue-potential class", listOf("A", "B", "C", "D").map { it to "Class $it" }, estimatedClass, { estimatedClass = it }, "census-class")
                }
            }
            SectionCard("Location") {
                Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                        val gpsLabel = if (locating) "Looking for GPS…" else "Use my location"
                        if (mode == "gps" || !searchOffered) PrimaryBottomButton(gpsLabel, ::useMyLocation, Modifier.weight(1f).testTag("census-gps"), !busy && !locating)
                        else TonalButton(gpsLabel, ::useMyLocation, Modifier.weight(1f).testTag("census-gps"), !busy && !locating, glyph = GlyphKind.PIN)
                        if (searchOffered) {
                            if (mode == "places") PrimaryBottomButton("Search address", { }, Modifier.weight(1f).testTag("census-search-mode"), !busy)
                            else TonalButton("Search address", { stopLocation(); mode = "places"; if (!edit) fix = null; reverse = null; locationNote = null; session = CensusPlaces.session() },
                                Modifier.weight(1f).testTag("census-search-mode"), !busy)
                        }
                    }
                    if (edit && mode == "") Text("Keep the customer's pin, or set a new one.", style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.testTag("census-edit-location"))
                    Marked(CensusRules.Field.LOCATION, marked, requesters) { }
                    if (mode == "gps" || (edit && mode == "places")) fix?.let { StatusChip("Your location ±${it.getDouble("accuracyMeters").toInt()} m", Look.Tone.GOOD, textTag = "census-accuracy") }
                    locationNote?.let { Text(it, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.testTag("census-location-note")) }
                    if (mode == "places") {
                        FieldTextField(query, { query = it.take(120); if (picked != null && it != picked?.formattedAddress) picked = null },
                            label = { Text("Search address or place") }, singleLine = true, modifier = Modifier.fillMaxWidth().testTag("census-search"),
                            field = "address_search")
                        // Keep suggestions above the keyboard on small phones.
                        val suggestionsView = remember { BringIntoViewRequester() }
                        LaunchedEffect(predictions, searchNote) { if (predictions.isNotEmpty() || searchNote != null) { delay(50); suggestionsView.bringIntoView() } }
                        Column(Modifier.fillMaxWidth().bringIntoViewRequester(suggestionsView)) {
                        predictions.forEach { p ->
                            Column(Modifier.fillMaxWidth().clickable(enabled = !busy) { pick(p) }.padding(vertical = 8.dp).testTag("census-suggestion")) {
                                Text(p.primary.ifEmpty { p.description }, style = MaterialTheme.typography.bodyLarge)
                                if (p.secondary.isNotEmpty()) Text(p.secondary, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                        searchNote?.let { Text(it, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.testTag("census-search-note")) }
                        }
                        if (picked != null) StatusChip("Pin from address", Look.Tone.GOOD, textTag = "census-pin-from-address")
                    }
                    // SP-0255/SP-0241: the same address fields as Add customer, all optional; the server builds the address.
                    current?.address?.takeIf { it.isNotBlank() }?.let { Text("Current address: $it", style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.testTag("census-current-address")) }
                    Marked(CensusRules.Field.ADDRESS, marked, requesters) {
                        AddressFields(geography, form, { form = it }, emptyMap(), ::requester, geoNote)
                    }
                    (if (mode == "places") picked?.components else reverse?.components)?.line()?.takeIf { it.isNotEmpty() }?.let {
                        Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.testTag("census-address-line"))
                    }
                    FieldTextField(landmark, { landmark = it.take(200) }, label = { Text("Landmark (optional)") }, field = "landmark", placeholder = { Text("e.g. beside the chapel") },
                        singleLine = true, modifier = Modifier.fillMaxWidth().testTag("census-landmark"))
                }
            }
            }
            if (!edit) EnrollmentFieldsSection(setup?.enrollmentFields.orEmpty(), form, { formErrors = formErrors - changedKeys(form,it); form = it }, customerMarks, !busy, { busy = it })
            SectionCard("Store Photo (optional)") {
                Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text("You can save this customer without a photo.", style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.testTag("census-photo-optional"))
                    if (camera) {
                        TonalButton("Skip photo", { camera = false; capture = null },
                            Modifier.fillMaxWidth().testTag("census-skip-photo"), !busy)
                        CameraPreview({ capture = it }, { message = "Camera unavailable." }, Modifier.fillMaxWidth().height(260.dp).clip(RoundedCornerShape(20.dp)))
                        PrimaryBottomButton("Take storefront photo", {
                            val still = capture ?: return@PrimaryBottomButton
                            val output = ByteArrayOutputStream(); busy = true
                            still.takePicture(ImageCapture.OutputFileOptions.Builder(output).build(), ContextCompat.getMainExecutor(context), object : ImageCapture.OnImageSavedCallback {
                                override fun onImageSaved(result: ImageCapture.OutputFileResults) {
                                    scope.launch { try { jpeg = withContext(Dispatchers.Default) { boundedJpeg(output.toByteArray()) }; camera = false; message = "Storefront photo saved for this customer." } catch (_: Exception) { message = "Could not prepare the photo. Try again." } finally { busy = false } }
                                }
                                override fun onError(exception: ImageCaptureException) { busy = false; message = "Could not take the photo. Try again."
                                    Telemetry.error("camera", "customer_photo_capture_failed", exception) }
                            })
                        }, Modifier.fillMaxWidth().testTag("census-shutter"), !busy)
                    } else TonalButton(if (jpeg == null) "Open storefront camera" else "Retake storefront photo", {
                        if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) camera = true
                        else cameraPermission.launch(Manifest.permission.CAMERA)
                    }, Modifier.fillMaxWidth().testTag("census-camera"), !busy, glyph = GlyphKind.CAMERA)
                    jpeg?.let { bytes -> BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.let { Image(it.asImageBitmap(), "Captured storefront", Modifier.fillMaxWidth().height(180.dp).clip(RoundedCornerShape(16.dp)), contentScale = ContentScale.Crop) } }
                }
            }
            if (history.isNotEmpty()) SectionCard("Saved customers") {
                Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    history.takeLast(20).reversed().forEach { saved ->
                        Column(Modifier.fillMaxWidth().testTag("census-saved")) {
                            Text("${saved.name} · ${CensusRules.savedLabel(saved)}", style = MaterialTheme.typography.bodyMedium)
                            saved.owner?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                            if (saved.locationMissing && saved.captureId != null && saved.decision?.accepted != false) TagStoreLocation(backend, captureId = saved.captureId)
                        }
                    }
                }
            }
            }
        }
        ActionBar {
            if (showDrafts && !edit) PrimaryBottomButton("Add another customer", {
                reset(keepLocation = false); showDrafts = false
            }, Modifier.fillMaxWidth().testTag("customer-drafts-new"), !busy)
            else {
            if (!edit && draftLoaded && (!CustomerCapture.Draft(form, fix, jpeg).isEmpty() || keep.customers.activeId != null))
                TextButton({ discardDraft() },
                    Modifier.fillMaxWidth().testTag("census-discard"), enabled = !busy) { Text("Discard and start again") }
            val note = saveNote ?: if (marked.isNotEmpty()) CensusRules.missingSummary(marked.size)
                else if (customerMarks.size == 1) customerMarks.values.single()
                else if (customerMarks.isNotEmpty()) CensusRules.missingSummary(customerMarks.size) else null
            note?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error, modifier = Modifier.testTag("census-save-note")) }
            if (editDraft != null) com.sunpride.field.ui.FormDraftControls(editDraft, JSONObject().put("name",name).put("address",address)
                .put("owner",owner).put("phone",phone).put("landmark",landmark).put("mode",mode)
                .put("customer",CustomerCapture.draftJson(CustomerCapture.Draft(form,fix,jpeg))), !busy)
            if (!edit) TonalButton("Save as draft", ::saveAsDraft, Modifier.fillMaxWidth().testTag("customer-save-draft"),
                !busy && draftLoaded && backend != null && !camera)
            PrimaryBottomButton(if (edit) "Save changes" else "Submit for approval",
                { save() }, Modifier.fillMaxWidth().testTag("census-save"),
                !busy && (edit || (draftLoaded && setup != null)) && !camera)
            }
        }
    }
    savedNotice?.let { text ->
        AlertDialog(onDismissRequest = { savedNotice = null; onBack() },
            confirmButton = { TextButton({ savedNotice = null; onBack() }, Modifier.testTag("census-saved-ok")) { Text("OK") } },
            title = { Text("Customer saved") },
            text = { Text(text, modifier = Modifier.testTag("census-saved-notice")) }, modifier = Modifier.testTag("census-saved-dialog"))
    }
    if (pending != null && duplicates.isNotEmpty()) SafeBottomSheet(onDismissRequest = { pending = null; duplicates = emptyList() }, Modifier.testTag("census-duplicates")) {
            Text("This might already be in the list", style = MaterialTheme.typography.titleMedium)
            duplicates.take(5).forEach { d ->
                Column(Modifier.fillMaxWidth().testTag("census-duplicate")) {
                    Text(d.name, style = MaterialTheme.typography.bodyLarge)
                    d.address?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                    Text(listOfNotNull(DuplicateRules.distanceText(d.distanceMeters), DuplicateRules.reasonText(d.reasons).ifEmpty { null },
                        "Waiting for review".takeIf { d.kind == "capture" }).joinToString(" · "), style = MaterialTheme.typography.bodySmall)
                }
            }
            PrimaryBottomButton("It's this customer", {
                val outlet = duplicates.firstOrNull { d -> d.kind == "outlet" && stores.any { it.outletId == d.id } }
                discardDraft { outlet?.let { o -> onOpenStore?.invoke(o.id) } }
            }, Modifier.fillMaxWidth().testTag("census-dup-same"))
            SecondaryButton("It's a different customer", {
                val ids = duplicates.map { it.id }; pending?.let { queue(build(ids)) }
                pending = null; duplicates = emptyList()
            }, Modifier.fillMaxWidth().testTag("census-dup-different"))
    }
}
internal const val SAVED_ONLINE = "Customer saved. Sent to the office for approval."
internal const val SAVED_OFFLINE = "Saved. It will send when you have signal."
internal const val DRAFT_KEPT = "Your customer draft was kept. Complete it and tap Submit for approval, or save it as a draft again."
internal const val DRAFT_SAVED = "Draft saved on this phone. After sync, the office can see it as a draft, not for approval. Open it from Drafts to continue later."
private fun isOnline(context: android.content.Context): Boolean = runCatching {
    val cm = context.getSystemService(android.net.ConnectivityManager::class.java)
    val caps = cm.getNetworkCapabilities(cm.activeNetwork) ?: return false
    caps.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
        caps.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_VALIDATED)
}.getOrDefault(false)
/** A required field plus its plain-words message once Save found it missing; Save scrolls here. */
@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
private fun Marked(field: CensusRules.Field, marked: Set<CensusRules.Field>, requesters: Map<CensusRules.Field, BringIntoViewRequester>,
    content: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth().bringIntoViewRequester(requesters.getValue(field)), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        content()
        if (field in marked) Text(field.message, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error,
            modifier = Modifier.padding(start = 14.dp).testTag("census-missing-${field.name.lowercase()}"))
    }
}
private const val OFFLINE_SEARCH = "Address search needs internet. Use my location instead."
@Composable
internal fun CensusPicker(label: String, choices: List<Pair<String, String>>, value: String, onChange: (String) -> Unit, tag: String,
    empty: String = "Choose…", enabled: Boolean = true, selectionOnly: Boolean = false,
    requiredForSubmission: Boolean = false, searchable: Boolean = false) {
    // SP-0277: a picked value touches the form under the field's key (from its tag), never the value.
    val tracked = com.sunpride.field.telemetry.LocalTrackedForm.current
    val onChange: (String) -> Unit = { tracked?.touch(tag.removePrefix("customer-").removePrefix("census-")); onChange(it) }
    // Retire any menu opened under a previous parent selection.
    var expanded by remember(choices, enabled) { mutableStateOf(false) }
    var manual by remember(choices, enabled) { mutableStateOf(false) }
    Box {
        PickerField(label, choices.firstOrNull { it.first == value }?.second ?: value.takeIf { it.isNotBlank() }, empty,
            { manual = false; expanded = true }, Modifier.testTag(tag), enabled = enabled)
        // SP-0312: an absent governed list explains recovery, never offers terms that submission will reject.
        if (expanded && selectionOnly && choices.isEmpty()) {
            AlertDialog(onDismissRequest = { expanded = false }, title = { Text(label) },
                text = { Text("This list is not saved on this phone yet. Connect to the internet and reopen Add customer to download it. You can use Save as draft to keep your entries for later.") },
                confirmButton = { TextButton({ expanded = false }) { Text("Close") } })
        } else
        // SP-0241: missing lists are never a dead end. A blank can also be collected later.
        if (expanded && (choices.isEmpty() || manual)) {
            var typed by remember(value) { mutableStateOf(value) }
            AlertDialog(onDismissRequest = { expanded = false }, title = { Text(label) },
                text = { Column {
                    Text(if (choices.isEmpty()) "This list is not saved on the phone yet. Type a value, or use Save as draft and connect to download the list before submitting."
                        else "Choose a listed answer before submitting. Use Save as draft to keep a different answer for later.")
                    FieldTextField(typed, { typed = it.take(200) }, singleLine = true, modifier = Modifier.testTag("$tag-manual"), field = null)
                } },
                confirmButton = { TextButton({ onChange(typed.trim()); expanded = false }) { Text("Use value") } },
                dismissButton = { TextButton({ onChange(""); expanded = false }) { Text(pickerBlankLabel(requiredForSubmission)) } })
        } else
        // Short official-choice and explicitly searchable lists use the same search as long lists.
        if (selectionOnly || searchable || choices.size > SEARCH_PICKER_MIN) {
            if (expanded) SearchPickerDialog(label, choices, { onChange(it); expanded = false }, { expanded = false }, tag,
                allowCustom = !selectionOnly, requiredForSubmission = requiredForSubmission)
        } else DropdownMenu(expanded, { expanded = false }) {
            // Required lists lead with actual choices, not an easy-to-tap blank answer.
            if (!requiredForSubmission) DropdownMenuItem(text = { Text("Leave blank") }, onClick = { onChange(""); expanded = false })
            choices.forEach { choice -> DropdownMenuItem(text = { Text(choice.second) }, onClick = { onChange(choice.first); expanded = false }) }
            DropdownMenuItem(text = { Text("Type another value") }, onClick = { manual = true })
            if (requiredForSubmission) DropdownMenuItem(text = { Text(pickerBlankLabel(true)) }, onClick = { onChange(""); expanded = false })
        }
    }
}
internal const val SEARCH_PICKER_MIN = 12
internal fun pickerBlankLabel(requiredForSubmission: Boolean) = if (requiredForSubmission) "Leave blank for draft" else "Leave blank"
/** Searching alone is not a selection. Offer an explicit confirmation only for one unambiguous match. */
internal fun pickerConfirmation(choices: List<Pair<String, String>>, query: String): Pair<String, String>? =
    if (query.isBlank()) null else choices.filter { pickerMatches(it, query) }.distinctBy { it.first }.singleOrNull()
/** Geography labels show names only; their official codes must be searchable too. */
internal fun pickerMatches(choice: Pair<String, String>, query: String): Boolean =
    pickerMatches("${choice.second} ${choice.first}", query)
/** Words in any order, case and accents ignored ("sto nino" finds "Santo Niño"? no: "sto" must be in the label). */
internal fun pickerMatches(label: String, query: String): Boolean {
    fun norm(t: String) = java.text.Normalizer.normalize(t, java.text.Normalizer.Form.NFD).replace(Regex("\\p{M}+"), "").lowercase()
    val l = norm(label); return norm(query).split(Regex("\\s+")).filter { it.isNotEmpty() }.all { l.contains(it) }
}
@Composable
private fun SearchPickerDialog(label: String, choices: List<Pair<String, String>>, onPick: (String) -> Unit, onDismiss: () -> Unit, tag: String,
    allowCustom: Boolean = true, requiredForSubmission: Boolean = false) {
    var q by remember { mutableStateOf("") }
    val shown = remember(q, choices) { choices.filter { pickerMatches(it, q) } }
    val confirmation = remember(q, choices) { pickerConfirmation(choices, q) }
    androidx.compose.ui.window.Dialog(onDismissRequest = onDismiss) {
        Surface(shape = RoundedCornerShape(20.dp), modifier = Modifier.fillMaxWidth().fillMaxHeight(0.85f).testTag("$tag-dialog")) {
            Column(Modifier.padding(16.dp).imePadding(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(label, style = MaterialTheme.typography.titleMedium)
                if (requiredForSubmission) Text("Choose an answer before Submit for approval, or use Save as draft to finish later.",
                    style = MaterialTheme.typography.bodySmall, modifier = Modifier.testTag("$tag-required-help"))
                FieldTextField(q, { q = it.take(60) }, label = { Text("Search by name or number") }, singleLine = true, field = null,
                    modifier = Modifier.fillMaxWidth().testTag("$tag-search"))
                Text("${shown.size} of ${choices.size} · Tap a result to choose it", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                androidx.compose.foundation.lazy.LazyColumn(Modifier.weight(1f)) {
                    items(shown.size) { i -> val c = shown[i]
                        Text(c.second, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.fillMaxWidth()
                            .clickable { onPick(c.first) }.padding(vertical = 12.dp).testTag("$tag-option"))
                    }
                }
                confirmation?.let { choice ->
                    PrimaryBottomButton("Use ${choice.second}", { onPick(choice.first) }, Modifier.fillMaxWidth().testTag("$tag-confirm"))
                }
                if (shown.isEmpty() && q.isNotBlank()) {
                    if (allowCustom) TextButton({ onPick(q.trim()) }, Modifier.testTag("$tag-use-typed")) {
                        Text("Use typed value: ${q.trim()}")
                    } else Text("No matching choice. Search by name or code, check any parent selection, or save as draft and check with the office.",
                        style = MaterialTheme.typography.bodySmall, modifier = Modifier.testTag("$tag-no-match"))
                }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                    TextButton({ onPick("") }, Modifier.testTag("$tag-blank")) { Text(pickerBlankLabel(requiredForSubmission)) }
                    TextButton(onDismiss) { Text("Cancel") }
                }
            }
        }
    }
}
private fun boundedJpeg(bytes: ByteArray): ByteArray {
    val source = requireNotNull(BitmapFactory.decodeByteArray(bytes, 0, bytes.size))
    val ratio = minOf(1.0, 800.0 / maxOf(source.width, source.height))
    val scaled = Bitmap.createScaledBitmap(source, (source.width * ratio).toInt().coerceAtLeast(1), (source.height * ratio).toInt().coerceAtLeast(1), true)
    try {
        for (quality in listOf(75, 60, 45, 30)) {
            val out = ByteArrayOutputStream(); scaled.compress(Bitmap.CompressFormat.JPEG, quality, out)
            if (out.size() <= CensusRules.MAX_PHOTO_BYTES) return out.toByteArray()
        }
        error("Photo exceeds capture budget")
    } finally { if (scaled !== source) scaled.recycle(); source.recycle() }
}

/** Contract keys in form order, to scroll to the first marked field. */
private val MARK_ORDER = CustomerMaster.FIELDS.map {
    if (it.shipTo && it.key == "mobileNo") "shipToMobileNo" else if (it.shipTo && it.key == "email") "shipToEmail" else it.key
} + "photo"
/** Keys whose value the edit changed (their old error is cleared until the next Save). */
private fun changedKeys(old: CustomerCapture.Form, new: CustomerCapture.Form): Set<String> {
    fun values(f: CustomerCapture.Form) = f.values() + mapOf("contactPerson" to f.contactPerson,
        "shipToParty" to f.shipToParty, "shipToAddress" to f.shipToAddress, "shipToMobileNo" to f.shipToMobileNo, "shipToEmail" to f.shipToEmail)
    val a = values(old) + old.customFields.mapKeys { "customFields.${it.key}" }; val b = values(new) + new.customFields.mapKeys { "customFields.${it.key}" }
    return (a.keys + b.keys).filter { a[it] != b[it] }.toSet() +
        if (old.sameAsCustomer != new.sameAsCustomer) setOf("shipToParty", "shipToAddress", "shipToMobileNo", "shipToEmail") else emptySet()
}
/** The message under a field once Save found it missing or invalid. */
@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
private fun KeyMark(key: String, marks: Map<String, String>, requester: (String) -> BringIntoViewRequester) {
    Box(Modifier.fillMaxWidth().bringIntoViewRequester(requester(key))) {
        marks[key]?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error,
            modifier = Modifier.padding(start = 14.dp).testTag("customer-missing-$key")) }
    }
}
@Composable
private fun CmText(key: String, value: String, onChange: (String) -> Unit, marks: Map<String, String>,
    requester: (String) -> BringIntoViewRequester, max: Int?, keyboard: androidx.compose.ui.text.input.KeyboardType =
        androidx.compose.ui.text.input.KeyboardType.Text, hint: String? = null, enabled: Boolean = true,
    normalizeOnBlur: Boolean = true, normalize: (String) -> String = { CustomerCapture.normalizeText(key, it) },
    label: String = CustomerCapture.formLabel(key)) {
    var wasFocused by remember(key) { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        FieldTextField(value, { onChange(if (max == null) it else it.take(max)) }, label = { Text(label) }, singleLine = true, field = key,
            isError = key in marks, placeholder = hint?.let { h -> { Text(h) } }, enabled = enabled,
            modifier = Modifier.fillMaxWidth().testTag("customer-$key").onFocusChanged { state ->
                if (wasFocused && !state.isFocused && enabled && normalizeOnBlur) {
                    val normalized = normalize(value)
                    if (normalized != value) onChange(normalized)
                }
                wasFocused = state.isFocused
            },
            keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(keyboardType = keyboard))
        KeyMark(key, marks, requester)
    }
}
/** Mobile formatting can exceed 20 characters when pasted. Never cut off its final digits. */
@Composable
private fun CmMobile(key: String, form: CustomerCapture.Form, onChange: (CustomerCapture.Form) -> Unit, marks: Map<String, String>,
    requester: (String) -> BringIntoViewRequester, busy: Boolean) {
    val customer = key == "mobileNo"
    val copied = !customer && form.sameAsCustomer
    val value = if (customer || copied) form.mobileNo else form.shipToMobileNo
    val tracked = com.sunpride.field.telemetry.LocalTrackedForm.current
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        CmText(key, value, { onChange(if (customer) form.copy(mobileNo = it) else form.copy(shipToMobileNo = it)) },
            marks, requester, null, androidx.compose.ui.text.input.KeyboardType.Phone,
            hint = "0917 555 0101", enabled = !copied)
        Text(CustomerCapture.mobileHelp(key, form), style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.testTag("customer-$key-help"))
        CustomerCapture.mobileCopySource(form, key)?.let { source ->
            Text("Already entered: $source. Copy only if both contacts use this number.", style = MaterialTheme.typography.bodySmall,
                modifier = Modifier.testTag("customer-$key-copy-source"))
            TextButton({ tracked?.touch(key); onChange(CustomerCapture.useMobileCopy(form, key)) },
                Modifier.testTag("customer-$key-copy"), enabled = !busy) {
                Text(if (customer) "Use delivery mobile number" else "Use customer mobile number")
            }
        }
    }
}
@Composable
private fun CmPicker(key: String, options: List<CustomerCapture.Option>, value: String, onChange: (String) -> Unit,
    marks: Map<String, String>, requester: (String) -> BringIntoViewRequester, empty: String = "Choose…",
    label: String = CustomerCapture.formLabel(key), enabled: Boolean = true, selectionOnly: Boolean = false,
    requiredForSubmission: Boolean = CustomerCapture.requiredForCompletion(key), searchable: Boolean = false) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        if (key == "pricingProcedureCode") PricingProcedurePicker(label, options, value, onChange)
        else CensusPicker(label, options.map { it.code to it.label }, value, onChange, "customer-$key", empty,
            enabled = enabled, selectionOnly = selectionOnly, requiredForSubmission = requiredForSubmission, searchable = searchable)
        KeyMark(key, marks, requester)
    }
}
private fun geoOptions(rows: List<Pair<String, String>>) = rows.map { CustomerCapture.Option(it.first, it.second) }

/** SP-0170/SP-0220: Region to Postal Code, shared by Add customer and Edit customer. */
@Composable
private fun AddressFields(geography: CustomerCapture.Geography?, form: CustomerCapture.Form,
    onChange: (CustomerCapture.Form) -> Unit, marks: Map<String, String>, requester: (String) -> BringIntoViewRequester, geoNote: String?,
    completionIndicators: Boolean = false) {
    fun label(key: String) = if (completionIndicators) CustomerCapture.formLabel(key) else CustomerCapture.label(key)
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        val g = geography
        val validRegion = g?.region(form.regionCode) != null
        val validProvince = validRegion && g?.province(form.provinceCode)?.regionCode == form.regionCode
        val validMunicipality = validProvince && g?.municipality(form.municipalityCode)?.provinceCode == form.provinceCode
        geoNote?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.testTag("customer-geo-note")) }
        // Enrollment uses official selections. Edit retains its missing-list typed-place recovery.
        CmPicker("regionCode", geoOptions(g?.regions.orEmpty().map { it.code to it.name }), form.regionCode,
            { onChange(form.withRegion(it)) }, marks, requester, label = label("regionCode"),
            selectionOnly = completionIndicators, requiredForSubmission = completionIndicators)
        if (completionIndicators) {
            ProvinceField(g, form) { onChange(form.withProvince(it)) }
            KeyMark("provinceCode", marks, requester)
        } else CmPicker("provinceCode", geoOptions(g?.provincesOf(form.regionCode).orEmpty().map { it.code to it.name }), form.provinceCode,
            { onChange(form.withProvince(it)) }, marks, requester, if (form.regionCode.isEmpty()) "Choose Region first" else "Choose…", label("provinceCode"),
            requiredForSubmission = false)
        CmPicker("municipalityCode", geoOptions(g?.municipalitiesOf(form.provinceCode).orEmpty().map { it.code to it.name }),
            form.municipalityCode, { onChange(form.withMunicipality(it, g)) }, marks, requester,
            if (form.provinceCode.isEmpty()) "Choose Province first" else "Choose…", label("municipalityCode"),
            enabled = !completionIndicators || validProvince, selectionOnly = completionIndicators, requiredForSubmission = completionIndicators)
        if (completionIndicators) Text(CustomerCapture.municipalityHelp(form, g), style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.testTag("customer-municipalityCode-help"))
        val barangays = g?.barangaysOf(form.municipalityCode)
        CmPicker("barangayCode", geoOptions(barangays.orEmpty().map { it.code to it.name }), form.barangayCode,
            { onChange(form.withBarangay(it, g)) }, marks, requester,
            when { form.municipalityCode.isEmpty() -> "Choose Municipality first"; barangays == null -> "Not on this phone yet"; else -> "Choose…" }, label("barangayCode"),
            enabled = !completionIndicators || validMunicipality, selectionOnly = completionIndicators, requiredForSubmission = completionIndicators)
        if (completionIndicators) Text(CustomerCapture.barangayHelp(form, g), style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.testTag("customer-barangayCode-help"))
        CmText("houseNo", form.houseNo, { onChange(form.copy(houseNo = it)) }, marks, requester, 60)
        CmText("street1", form.street1, { onChange(form.copy(street1 = it)) }, marks, requester, 200)
        CmText("street2", form.street2, { onChange(form.copy(street2 = it)) }, marks, requester, 200)
        CmText("floor", form.floor, { onChange(form.copy(floor = it)) }, marks, requester, 60)
        CmText("roomStallNo", form.roomStallNo, { onChange(form.copy(roomStallNo = it)) }, marks, requester, 60)
        // The town list is a convenience, never the only way to enter a ZIP.
        CmText("postalCode", form.postalCode, { onChange(form.copy(postalCode = it)) }, marks, requester, 4,
            androidx.compose.ui.text.input.KeyboardType.Number, hint = "Optional · type 4 digits")
        val postal = g?.postalOptionsOf(form.municipalityCode).orEmpty()
        var postalSearch by remember { mutableStateOf(false) }
        if (postal.isNotEmpty()) TextButton(onClick = { postalSearch = true }, modifier = Modifier.testTag("customer-postalCode-list")) {
            Text("Search postal list")
        }
        if (postalSearch) SearchPickerDialog("Postal Code", postal.map { it.code to it.label },
            { onChange(form.copy(postalCode = it)); postalSearch = false }, { postalSearch = false }, "customer-postalCode")
    }
}

/** SP-0170 Add customer: the agent's fields in the client's sections, order and labels. */
@Composable
private fun CustomerSections(setup: CustomerCapture.Setup?, geography: CustomerCapture.Geography?, form: CustomerCapture.Form,
    onChange: (CustomerCapture.Form) -> Unit, marks: Map<String, String>, requester: (String) -> BringIntoViewRequester,
    geoNote: String?, fix: JSONObject?, busy: Boolean, locating: Boolean, useMyLocation: () -> Unit, locationNote: String?, searchedName: String?) {
    val pad = Modifier.padding(start = 16.dp, end = 16.dp, bottom = 16.dp)
    val phone = androidx.compose.ui.text.input.KeyboardType.Phone
    Text("* Required to complete the customer profile. Save as draft keeps unfinished details for later. Location is captured when available; Street 1, postal code and storefront photo are optional.",
        style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.testTag("customer-required-help"))
    SectionCard(CustomerMaster.GENERAL) {
        Column(pad, verticalArrangement = Arrangement.spacedBy(12.dp)) {
            CmText("registeredName", form.registeredName, { onChange(form.copy(registeredName = it)) }, marks, requester, 200,
                hint = "Store's registered business name")
            Text(CustomerCapture.REGISTERED_NAME_HELP, style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.testTag("customer-registeredName-help"))
            if (form.registeredName.isBlank() && !searchedName.isNullOrBlank()) {
                Text("You searched for: $searchedName", style = MaterialTheme.typography.bodySmall,
                    modifier = Modifier.testTag("customer-registeredName-search"))
                TextButton({ onChange(CustomerCapture.useSearchedRegisteredName(form, searchedName)) },
                    Modifier.testTag("customer-use-searched-name"), enabled = !busy) { Text("Use searched text as Registered Name") }
            }
            CmText("tradeName", form.tradeName, { onChange(form.copy(tradeName = it)) }, marks, requester, 200)
            if (form.customerName.isNotBlank() && form.firstName.isBlank() && form.lastName.isBlank())
                Text("Previous Customer Name: ${form.customerName}. Enter the names separately.", style = MaterialTheme.typography.bodySmall)
            CmText("firstName", form.firstName, { onChange(form.copy(firstName = it)) }, marks, requester, 200)
            CmText("middleName", form.middleName, { onChange(form.copy(middleName = it)) }, marks, requester, 200)
            CmText("lastName", form.lastName, { onChange(form.copy(lastName = it)) }, marks, requester, 200)
            // SP-0220: no separate Customer Address field; Street 1 and the location below are the address.
            CmText("email", form.email, { onChange(form.copy(email = it)) }, marks, requester, 200,
                androidx.compose.ui.text.input.KeyboardType.Email)
            CmMobile("mobileNo", form, onChange, marks, requester, busy)
            CmText("telNo", form.telNo, { onChange(form.copy(telNo = it)) }, marks, requester, 40, phone)
            CmText("tin", form.tin, { onChange(form.copy(tin = it)) }, marks, requester, 20, androidx.compose.ui.text.input.KeyboardType.Number,
                "Optional · 9 digits + 3 to 5 branch digits")
            TaxClassificationField(setup, form.detail("taxClassificationCode"),
                { onChange(form.withDetail("taxClassificationCode", it)) }, marks["taxClassificationCode"],
                Modifier.bringIntoViewRequester(requester("taxClassificationCode")))
        }
    }
    SectionCard(CustomerMaster.LOCATION) {
        Column(pad, verticalArrangement = Arrangement.spacedBy(12.dp)) {
            CustomerDetailFields(listOf("countryCode"), setup, form, onChange, marks, requester)
            AddressFields(geography, form, onChange, marks, requester, geoNote, completionIndicators = true)
            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(CustomerCapture.formLabel("coordinates"), style = MaterialTheme.typography.labelMedium)
                val gpsLabel = if (locating) "Looking for GPS…" else if (fix == null) "Use my location" else "Use my location again"
                if (fix == null) PrimaryBottomButton(gpsLabel, useMyLocation, Modifier.fillMaxWidth().testTag("census-gps"), !busy && !locating)
                else TonalButton(gpsLabel, useMyLocation, Modifier.fillMaxWidth().testTag("census-gps"), !busy && !locating, glyph = GlyphKind.PIN)
                if (!CustomerLocation.usable(fix, System.currentTimeMillis())) Text(CustomerLocation.UNCONFIRMED,
                    style = MaterialTheme.typography.bodySmall, modifier = Modifier.testTag("customer-location-unconfirmed"))
                fix?.let { StatusChip("%.6f, %.6f · ±%d m".format(java.util.Locale.US, it.getDouble("latitude"), it.getDouble("longitude"),
                    it.getDouble("accuracyMeters").toInt()), Look.Tone.GOOD, textTag = "census-accuracy") }
                locationNote?.let { Text(it, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.testTag("census-location-note")) }
                KeyMark("coordinates", marks, requester)
            }
        }
    }
    SectionCard(CustomerMaster.ASSIGNMENT) {
        Column(pad, verticalArrangement = Arrangement.spacedBy(12.dp)) {
            if (setup == null) Text("Connect once to download the customer lists.", style = MaterialTheme.typography.bodyMedium)
            else {
                val app = CustomerCapture.applicability(setup, form)
                CmPicker("salesOrgCode", CustomerCapture.salesOrgs(setup), form.salesOrgCode, { onChange(form.withSalesOrg(it)) }, marks, requester)
                CustomerDetailFields(listOf("salesOfficeCode"), setup, form, onChange, marks, requester)
                CmPicker("distributionChannelCode", CustomerCapture.channels(setup, form), form.distributionChannelCode,
                    { onChange(form.withChannel(it)) }, marks, requester, if (form.salesOrgCode.isEmpty()) "Choose Sales Organization first" else "Choose…")
                if (app.group1 != false) CmPicker("customerGroup1Code", CustomerCapture.group1s(setup, form), form.customerGroup1Code,
                    { onChange(form.withGroup1(it)) }, marks, requester, if (form.distributionChannelCode.isEmpty()) "Choose Distribution Channel first" else "Choose…",
                    CustomerCapture.formLabel("customerGroup1Code", setup, form),
                    enabled = CustomerCapture.channels(setup, form).any { it.code == form.distributionChannelCode }, selectionOnly = true)
                else NotApplicable("customerGroup1Code")
                if (app.group1 != false && app.group2 != false) CmPicker("customerGroup2Code", CustomerCapture.group2s(setup, form),
                    form.customerGroup2Code, { onChange(form.copy(customerGroup2Code = it)) }, marks, requester,
                    if (form.customerGroup1Code.isEmpty()) "Choose Customer Grp 1 first" else "Choose…",
                    CustomerCapture.formLabel("customerGroup2Code", setup, form),
                    enabled = CustomerCapture.group1s(setup, form).any { it.code == form.customerGroup1Code }, selectionOnly = true)
                else NotApplicable("customerGroup2Code")
                CmPicker("customerGroupCode", CustomerCapture.customerGroups(setup), form.customerGroupCode,
                    { onChange(form.copy(customerGroupCode = it)) }, marks, requester)
                CmPicker("typeOfBusiness", CustomerCapture.typesOfBusiness(setup), form.typeOfBusiness,
                    { onChange(form.copy(typeOfBusiness = it)) }, marks, requester)
                CustomerDetailFields(listOf("salesPartnerCode"), setup, form, onChange, marks, requester)
            }
        }
    }
    SectionCard(CustomerMaster.PAYMENT) {
        Column(pad, verticalArrangement = Arrangement.spacedBy(12.dp)) {
            CustomerDetailFields(CustomerMaster.CUSTOMER_FIELDS.filter { it.section == CustomerMaster.PAYMENT }.map { it.key },
                setup, form, onChange, marks, requester)
        }
    }
    SectionCard(CustomerMaster.DELIVERY) {
        Column(pad, verticalArrangement = Arrangement.spacedBy(12.dp)) {
            DeliveringPlantField(setup, form, { onChange(form.withDetail("deliveringPlantCode", it)) },
                marks["deliveringPlantCode"], Modifier.bringIntoViewRequester(requester("deliveringPlantCode")))
            Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                androidx.compose.material3.Checkbox(form.sameAsCustomer, { onChange(form.copy(sameAsCustomer = it)) },
                    modifier = Modifier.testTag("customer-sameAsCustomer"))
                Text("Ship-to is the same as the customer", style = MaterialTheme.typography.bodyMedium)
            }
            val ship = CustomerCapture.shipTo(form, geography)
            CmText("shipToParty", if (form.sameAsCustomer) ship["shipToParty"] as String else form.shipToParty,
                { onChange(form.copy(shipToParty = it)) }, marks, requester, 200, enabled = !form.sameAsCustomer)
            CmText("shipToAddress", if (form.sameAsCustomer) ship["shipToAddress"] as String else form.shipToAddress,
                { onChange(form.copy(shipToAddress = it)) }, marks, requester, 500, enabled = !form.sameAsCustomer)
            CmText("contactPerson", form.contactPerson, { onChange(form.copy(contactPerson = it)) }, marks, requester, CustomerCapture.CONTACT_PERSON_MAX,
                hint = "Person to contact for deliveries")
            Text(CustomerCapture.CONTACT_PERSON_HELP, style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.testTag("customer-contactPerson-help"))
            CustomerCapture.contactPersonSuggestion(form)?.let { suggested ->
                Text("Customer name: $suggested", style = MaterialTheme.typography.bodySmall,
                    modifier = Modifier.testTag("customer-contactPerson-suggestion"))
                TextButton({ onChange(CustomerCapture.useCustomerNameAsContact(form)) },
                    Modifier.testTag("customer-use-customer-name-as-contact"), enabled = !busy) { Text("Use customer name") }
            }
            CmMobile("shipToMobileNo", form, onChange, marks, requester, busy)
            CmText("shipToEmail", ship["email"] as String, { onChange(form.copy(shipToEmail = it)) }, marks, requester, 200,
                androidx.compose.ui.text.input.KeyboardType.Email, enabled = !form.sameAsCustomer)
            Text("Save as draft keeps missing details for later. Submit for approval checks completeness. Storefront photos are optional.",
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.testTag("customer-review-note"))
        }
    }
    if (form.distributionChannelCode == CustomerMaster.ADP_CHANNEL) SectionCard(CustomerMaster.ADP) {
        Column(pad, verticalArrangement = Arrangement.spacedBy(12.dp)) {
            CustomerDetailFields(CustomerMaster.CUSTOMER_FIELDS.filter { it.adp }.map { it.key }, setup, form, onChange, marks, requester)
        }
    }
}

/** The former office-only fields use the same labels, reference lists and parent filters as the web. */
@Composable
private fun CustomerDetailFields(keys: List<String>, setup: CustomerCapture.Setup?, form: CustomerCapture.Form,
    onChange: (CustomerCapture.Form) -> Unit, marks: Map<String, String>, requester: (String) -> BringIntoViewRequester) {
    for (key in keys) {
        val field = CustomerMaster.field(key)
        if (key == "salesOfficeCode") {
            SalesOfficePicker(setup, form) { onChange(form.withDetail(key, it)) }
            KeyMark(key, marks, requester)
        } else if (field.kind == CustomerMaster.Kind.LIST) {
            val orgScoped = key in listOf("salesOfficeCode", "deliveringPlantCode")
            val options = CustomerCapture.detailOptions(key, setup, form)
            CmPicker(key, options, form.detail(key), { onChange(form.withDetail(key, it)) }, marks, requester,
                if (orgScoped && form.salesOrgCode.isEmpty()) "Choose Sales Organization first" else "Choose…",
                CustomerCapture.formLabel(key, setup, form), selectionOnly = key == "paymentTermsCode",
                requiredForSubmission = CustomerCapture.requiredForCompletion(key, setup, form))
            if (key == "paymentTermsCode") Text(when {
                options.isEmpty() -> "Payment terms are not saved on this phone yet. Connect to the internet and reopen Add customer to download them, or use Save as draft to finish later."
                form.detail(key).isNotBlank() && options.none { it.code == form.detail(key).trim() } ->
                    "The saved payment terms are not in the current list. Tap Terms of payment and choose the agreed terms, or use Save as draft to check later."
                else -> "Choose the agreed payment terms by description or code. If you are unsure, use Save as draft and check with the office."
            }, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.testTag("customer-paymentTermsCode-help"))
        } else CmText(key, form.detail(key), { onChange(form.withDetail(key, it)) }, marks, requester, field.max ?: 20,
            if (field.kind == CustomerMaster.Kind.MONEY) androidx.compose.ui.text.input.KeyboardType.Decimal else androidx.compose.ui.text.input.KeyboardType.Text,
            label = CustomerCapture.formLabel(key, setup, form))
    }
}
@Composable
private fun NotApplicable(key: String) {
    Text("${CustomerCapture.label(key)}: does not apply to this channel", style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.testTag("customer-na-$key"))
}
