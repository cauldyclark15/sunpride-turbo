package com.sunpride.field.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import android.content.Context
import com.sunpride.field.storage.EncryptedFieldDatabase
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.sync.withLock
import com.sunpride.field.storage.RoomFieldStore
import com.sunpride.field.storage.StoreScope
import com.sunpride.field.storage.CallSheet
import com.sunpride.field.ui.diagnosticvisit.CallSheetDraftLine
import com.sunpride.field.ui.diagnosticvisit.CallSheetPayload
import com.sunpride.field.storage.SnapshotItem
import com.sunpride.field.orders.OrderDraft
import com.sunpride.field.orders.OrderDraftFailure
import com.sunpride.field.orders.OrderDraftRules
import com.sunpride.field.storage.OrderTerms
import com.sunpride.field.storage.orderTerms
import com.sunpride.field.storage.VisitCallRules
import com.sunpride.field.storage.VisitRuleFailure
import com.sunpride.field.sync.BootstrapClient
import com.sunpride.field.sync.BootstrapFailure
import com.sunpride.field.sync.LiveBootstrapTransport
import com.sunpride.field.sync.BootstrapCodec
import com.sunpride.field.device.RequestSigner
import org.json.JSONObject
import org.json.JSONArray
import java.util.Base64
import java.time.LocalDate
import java.time.ZoneId

import com.sunpride.field.AppEnvironment
import com.sunpride.field.auth.AuthClient
import com.sunpride.field.auth.AuthFailure
import com.sunpride.field.auth.ServerDeviceApi
import com.sunpride.field.auth.ServerError
import com.sunpride.field.auth.ServerFunctions
import com.sunpride.field.auth.Enrollment
import com.sunpride.field.auth.EnrollmentState
import com.sunpride.field.auth.SessionVault
import com.sunpride.field.auth.SessionStorageFailure
import com.sunpride.field.device.DeviceSigner
import com.sunpride.field.device.fingerprint
import com.sunpride.field.telemetry.Telemetry
import com.sunpride.field.census.StoreLocationAttempts
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlin.coroutines.CoroutineContext

/** Everything the screen needs from the network/Keystore; blocking calls, run on [FieldController.io]. */
interface FieldBackend {
    val isSignedIn: Boolean
    fun loadSigner(): DeviceSigner
    fun signIn(email: String, password: String)
    fun companySignIn(tokens: JSONObject) { error("Company sign-in unavailable") }
    fun replacementCode(): JSONObject { error("Replacement pairing unavailable") }
    fun sapMasters(refresh: Boolean): JSONObject? = null
    fun sapMasterLifetime(): String? = null
    fun creditControl(action:String,args:JSONObject):JSONObject {error("Connect to check credit control")}
    fun queueDomain(kind:String,payload:JSONObject,aggregate:String,dependencies:List<String>):String {error("Connect to refresh this form")}
    fun domainForms(kind:String,refresh:Boolean):JSONObject? = null
    fun markStockRequestSeen(id:String,revision:Int) {}
    fun queueMockRefusal(outletId: String) { error("Integrity attempt storage unavailable") }
    fun signOut()
    fun accountProfile(): AccountProfile? = null
    fun cachedAccountProfile(): AccountProfile? = null
    fun phoneControls(): Boolean = false
    fun officeUpdateRequested(): Boolean = false
    /** FLD-014/171: the plain reason the server last ended this phone's session, until the next sign-in. */
    fun endedSessionReason(): String? = null
    /** FLD-014/E2E-004: unsent work held on this phone, readable while signed out or removed. */
    fun unsentOnPhone(): Int = 0
    fun changePassword(current: String, next: String, confirm: String) { error("Password change unavailable") }
    /** SP-0186: this account must set a new password before Today or any sync (survives a restart). */
    fun passwordChangeRequired(): Boolean = false
    /** SP-0186: told (any thread) when a call finds a new password is required. */
    fun setPasswordChangeListener(listener: (() -> Unit)?) {}
    fun refreshEnrollment(signer: DeviceSigner): EnrollmentState
    fun today(deviceId: String, signer: DeviceSigner, sync: Boolean): TodayData = TodayData()
    fun visitHistory(): List<com.sunpride.field.storage.IntentRow> = emptyList()
    fun visitStates(): List<Pair<com.sunpride.field.storage.IntentRow, String>> = emptyList()
    /** Refusal code of each save the server did not accept, by request id. */
    fun refusalCodes(): Map<String, String> = emptyMap()
    /** FLD-176: clear one refused item from the phone's To review list. */
    fun dismissReview(requestId: String): Boolean = false
    fun syncStatus(): com.sunpride.field.ui.syncstatus.SyncStatus = com.sunpride.field.ui.syncstatus.SyncStatus()
    fun schedulePendingWork() {}
    fun queueVisit(kind: String, clientVisitId: String?, checkInRequestId: String?, previousRequestId: String?,
        plannedVisitId: String?, outletId: String, intents: List<String>, unplannedReason: String?, note: String?,
        outcome: String?, reasonCode: String?, location: JSONObject?) { error("No local store") }
    fun requestGeofence(outletId: String, reason: String, kind: String) { error("Connect to request approval") }
    /** SP-0434: needs a connection; null when the office holds no open visit for today. */
    fun officeOpenVisit(): OfficeOpenVisit? = null
    fun endOfficeVisit(visitId: String) { error("Connect to end that visit") }
    /** SP-0434: download the day again so a visit closed away from this phone shows as ended. */
    fun refreshFromOffice() {}
    fun callFlow(outletId: String): JSONObject? = null
    fun queueConfiguredVisit(kind: String, clientVisitId: String?, checkInRequestId: String?, previousRequestId: String?,
        plannedVisitId: String?, outletId: String, intents: List<String>, unplannedReason: String?, note: String?,
        outcome: String?, reasonCode: String?, location: JSONObject?, options: JSONObject?) =
        queueVisit(kind,clientVisitId,checkInRequestId,previousRequestId,plannedVisitId,outletId,intents,unplannedReason,note,outcome,reasonCode,location)
    fun retailCall(outletId: String): com.sunpride.retail.RetailCall? = null
    fun saveRetail(call: com.sunpride.retail.RetailCall, clientVisitId: String, checkInRequestId: String, previousRequestId: String,
        answers: List<com.sunpride.retail.ShelfAnswer>, quantities: Map<String,Long>): OrderDraft? = error("Availability unavailable")
    fun queueRetail(clientVisitId: String, checkInRequestId: String, previousRequestId: String,
        kind: String, data: JSONObject, photoIds: List<String>) { error("Sync to update merchandising access") }
    fun callSheet(outletId: String): CallSheet? = null
    fun queueCallSheet(clientVisitId: String, checkInRequestId: String, previousRequestId: String,
        outletId: String, drafts: List<CallSheetDraftLine>) { error("No local store") }
    /** AND-013 activity-form rules from the active snapshot. */
    fun activityRules(): List<com.sunpride.field.storage.ActivityRule> = emptyList()
    /** Queue one structured activity form (merchandising, promotion, inventory or price check). */
    fun queueCollection(clientVisitId: String, checkInRequestId: String, previousRequestId: String,
        amount: Long, method: String, reference: String) { error("Collection storage unavailable") }
    fun queueActivity(clientVisitId: String, checkInRequestId: String, previousRequestId: String,
        outletId: String, activity: JSONObject) { error("No local store") }
    /** Local order drafts in this verified partition (SP-0061). */
    fun orderDrafts(): List<OrderDraft> = emptyList()
    /** Builds the association from the stored check-in and cached snapshot, then saves transactionally. */
    fun saveOrderDraft(draftId: String?, clientVisitId: String, checkInRequestId: String,
        quantities: List<Pair<String, Int>>): OrderDraft = error("No local store")
    fun saveOrderDraft(draftId: String?, clientVisitId: String, checkInRequestId: String,
        quantities: List<Pair<String, Int>>, units: Map<String, String>): OrderDraft =
        saveOrderDraft(draftId, clientVisitId, checkInRequestId, quantities)
    fun saveOrderDraft(draftId: String?, clientVisitId: String, checkInRequestId: String,
        quantities: List<Pair<String, Int>>, units: Map<String, String>, requestedDeliveryDate: String?): OrderDraft =
        saveOrderDraft(draftId, clientVisitId, checkInRequestId, quantities, units)
    fun orderTerms(outletId: String): OrderTerms? = null
    fun discardOrderDraft(draftId: String) { error("No local store") }
    /** SP-0060: the review screen's locally checkable rules for one draft. */
    fun orderChecks(draftId: String): List<com.sunpride.field.orders.OrderCheck> = emptyList()
    /** Queue the reviewed draft's order after [previousRequestId] and mark it sent, in one transaction. */
    fun submitOrderDraft(draftId: String, previousRequestId: String): OrderDraft = error("No local store")
    val cachedDeviceId: String? get() = null
    /** SP-0192: the office switched Selling on for this person (last verified sign-in check); the Sell tab shows only then. */
    fun sellingEnabled(): Boolean = false
    /** SP-0195: the office's App mode for this person (last verified check); an older server falls back on Selling. */
    fun appModes(): AppModes = AppModes.fallback(sellingEnabled())
    /** SP-0195: the owner's own Switch mode choice on this phone (it only changes what the phone shows); null = none. */
    fun appModeChoice(): AppMode? = null
    fun saveAppModeChoice(mode: AppMode?) {}
    /** SP-0195: this person's Add customer saves on this phone, for the Customer mapping Home (counted locally). */
    fun mappingSaves(): List<com.sunpride.field.ui.mapping.MappingSave> = emptyList()
    /** Independent background refresh; opening a list always reads the phone first. */
    fun refreshCustomerDecisions(): Boolean = false
    /** SP-0192: the Field session lent to the Sell area (null in tests and before sign-in). */
    fun sellAccess(): com.sunpride.field.sell.auth.SellAccess? = null
    /** AND-016: configured photo types (empty → provisional defaults). */
    fun earnedStatements(): List<com.sunpride.field.ui.incentives.EarnedStatement> = error("Connect to view earned statements")
    fun catalogueProducts(): List<com.sunpride.field.storage.CatalogProduct> = emptyList()
    fun catalogueImage(image:com.sunpride.catalogue.CatalogueImage):ByteArray? = null
    fun warmCatalogueImages(isActive:()->Boolean = {true}) {}
    fun submittedCustomerSection(query: String, section: String, cursor: String?): JSONObject = submittedCustomers(query, section == "prospects", cursor)
    fun submittedCustomers(query: String, waitingOnly: Boolean, cursor: String?): JSONObject = error("Connect to view submitted customers")
    fun customerProfile(id: String, preview: JSONObject? = null): JSONObject = error("Connect to open the customer")
    fun queueCustomerProfile(id: String, body: JSONObject) { saveCustomerProfile(id,body) }
    fun saveCustomerProfile(id: String, body: JSONObject): JSONObject = error("Connect to save the customer")
    fun censusConfig(): JSONObject? = null
    /** The working Add customer form and SP-0241 saved drafts, encrypted and scoped to this phone account. */
    fun formDraft(key: String): String? = null
    fun saveFormDraft(key: String, json: String?) { error("Draft storage unavailable") }
    fun customerDraftStates(): JSONArray = JSONArray()
    fun customerDraft(): String? = null
    /** Local draft ownership is independent of refresh/authorization epochs. Never an upload grant. */
    val customerDraftOwner: String? get() = "preview"
    /** Persist the draft book without queueing an enrollment for approval. */
    fun saveCustomerDraft(json: String?) { error("Customer draft storage unavailable") }
    /** Automatic retention may keep phone-only answers during a refresh hold; it never submits a customer. */
    fun checkpointCustomerDraft(json: String?) { saveCustomerDraft(json) }
    /** SP-0176: download the Add customer lists and geography while online so the form works offline later. */
    fun warmCustomerSetup() {}
    fun censusHistory(): List<Pair<String, String>> = emptyList()
    /** E2E-008: Saved customers with the office's decision once it is known (default: outbox state only). */
    fun censusSaved(): List<com.sunpride.field.census.CensusRules.Saved> =
        censusHistory().map { com.sunpride.field.census.CensusRules.Saved(it.first, it.second, null) }
    fun queueCensus(payload: JSONObject) { error("Census unavailable") }
    /** SP-0244: production atomically queues the customer and removes only its draft. */
    fun queueCustomer(payload: JSONObject, remainingDrafts: String?) {
        queueCensus(payload)
        saveCustomerDraft(remainingDrafts)
    }
    fun tagStoreLocation(captureId: String? = null, outletId: String? = null, initial: JSONObject? = null) {}
    fun storeLocationStatus(captureId: String?, outletId: String?): com.sunpride.field.census.StoreLocationTag.Status =
        com.sunpride.field.census.StoreLocationTag.Status.MISSING
    /** SP-0170 Add customer: PSGC geography kept on this phone (national pack + barangays of [provinces] and of
     * every province fetched before). Refreshes online and retains downloaded lists offline without an age cutoff. */
    fun customerGeography(provinces: List<String>): com.sunpride.field.census.CustomerCapture.Geography? = null
    /** Edit store requests on this phone: (payload, outbox state, created at). */
    fun storeChanges(): List<Triple<JSONObject, String, Long>> = emptyList()
    /** The office's decisions on this person's sent store changes: fetched when online, else the copy saved on the phone. */
    fun storeDecisions(): Map<String, com.sunpride.field.census.CensusRules.Decision> = emptyMap()
    /** Rejected changes whose "Change not approved" line was already shown on the store page. */
    fun seenRejections(): Set<String> = emptySet()
    fun markRejectionsSeen(ids: Set<String>) {}
    /** SP-0163 address search and duplicate check via our API proxy; null when there is no live session. */
    fun censusPlaces(): com.sunpride.field.census.CensusPlaces? = null
    fun photoTypes(): List<com.sunpride.field.storage.PhotoType> = emptyList()
    fun visitPhotos(clientVisitId: String): List<com.sunpride.field.storage.VisitPhoto> = emptyList()
    /** Seal the JPEG on the phone and record it for the open call; upload follows separately. */
    fun savePhoto(clientVisitId: String, checkInRequestId: String, outletId: String, photoType: String,
        jpeg: ByteArray, capturedAt: Long) { error("No local store") }
    /** F-209/F-222: non-call forms use the same partition, encrypted photo store and operation outbox. */
    fun workforceView(): com.sunpride.field.storage.WorkforceView = com.sunpride.field.storage.WorkforceView()
    fun queueWorkforce(kind: String,name: String,answers: Map<String,String>,geo: JSONObject?,jpeg: ByteArray?,photoAt: Long) { error("No workforce store") }
    /** Upload saved photos whose call has a server visit ID (background worker). */
    fun uploadEvidence(): com.sunpride.field.evidence.UploadReport = com.sunpride.field.evidence.UploadReport()
    /** AND-020: today's team summary (live, else saved on this phone); the server enforces scope. */
    fun team(directOnly: Boolean): com.sunpride.field.ui.team.TeamView =
        com.sunpride.field.ui.team.TeamView(message = "Team view isn't available on this phone.")
    /** ANA-010: today's suggested order for a call-sheet store (live, else saved today). Read-only. */
    fun suggestedOrder(outletId: String): com.sunpride.field.ui.diagnosticvisit.SuggestedOrderView =
        com.sunpride.field.ui.diagnosticvisit.SuggestedOrderView(
            message = com.sunpride.field.ui.diagnosticvisit.SuggestedOrderRepository.CONNECTION)
    /**
     * ANA-010: the current authorization lifetime (verified account/device/scope, session and enrollment).
     * A suggested-order answer is shown only while the epoch it was requested in is still current.
     */
    val authorizationEpoch: Long get() = com.sunpride.field.ui.diagnosticvisit.SuggestedOrderRepository.epoch()
    /** The call sheet closed: an in-flight suggested-order answer must not be saved. */
    fun abandonSuggestedOrders() { com.sunpride.field.ui.diagnosticvisit.SuggestedOrderRepository.abandon() }
    /** SP-0136 live map: the work day that bounds location sharing; null where the host has none (previews). */
    val workDay: com.sunpride.field.location.WorkDayHost? get() = null
}

/** Shared by the live and test backends so both build drafts exactly the same way. */
suspend fun saveOrderDraftIn(store: com.sunpride.field.storage.FieldStore, draftId: String?, clientVisitId: String,
    checkInRequestId: String, quantities: List<Pair<String, Int>>, now: Long, units: Map<String, String> = emptyMap(), requestedDeliveryDate: String? = null): OrderDraft {
    val existing = draftId?.let { id -> store.orderDrafts().firstOrNull { it.draftId == id } ?: error("Unknown draft") }
    val draft = OrderDraftRules.build(store, existing, clientVisitId, checkInRequestId, quantities, now, units = units, requestedDeliveryDate = requestedDeliveryDate ?: existing?.requestedDeliveryDate)
    store.saveOrderDraft(draft, now)
    return draft
}

/** SP-0434: today's open visit as the office holds it, which this phone may never have seen. */
data class OfficeOpenVisit(val id: String, val clientVisitId: String, val outletName: String)

data class VisitDisplay(val outlet: String, val planned: String, val status: String,
    val outletId: String = "", val plannedVisitId: String? = null, val intents: List<String> = emptyList(),
    val sequence: Int? = null, val listPosition: Int? = null, val timeSpent: String? = null,
    /** Daily route facts from the cached snapshot; absent when an older server omitted them. */
    val outletCode: String? = null, val customerCode: String? = null, val address: String? = null,
    val latitude: Double? = null, val longitude: Double? = null,
    /** Activity facts of the finished call from the local outbox; null while open or not started. */
    val callFacts: com.sunpride.field.storage.ProductiveCall.Facts? = null,
    val serverExecution: String? = null,
    val agenda: com.sunpride.field.storage.CallAgenda? = null)
/** Planned row + cached outlet/customer JSON → what Today and the daily route show. Pure for tests. */
fun plannedVisitDisplay(row: SnapshotItem, outlets: Map<String, JSONObject>, customers: Map<String, String>): VisitDisplay {
    val v = JSONObject(row.json)
    val outlet = outlets[v.optString("outletId")]
    fun text(key: String) = outlet?.takeIf { it.has(key) && !it.isNull(key) }?.opt(key)
        ?.let { it as? String }?.takeIf { it.isNotBlank() }
    fun number(key: String) = outlet?.takeIf { it.has(key) && !it.isNull(key) }?.opt(key)
        ?.let { (it as? Number)?.toDouble() }?.takeIf { it.isFinite() }
    val latitude = number("latitude")?.takeIf { it in -90.0..90.0 }
    val longitude = number("longitude")?.takeIf { it in -180.0..180.0 }
    val pinned = latitude != null && longitude != null
    val server = com.sunpride.field.storage.ServerVisits.execution(row)
    val status = when (val state = server?.optString("state")) {
        in com.sunpride.field.storage.ServerVisits.CLOSED -> "Done"
        in com.sunpride.field.storage.ServerVisits.OPEN -> "In progress"
        "skipped" -> "Skipped"
        "missed" -> "Missed"
        "rescheduled" -> "Rescheduled"
        else -> "Scheduled"
    }
    return VisitDisplay(outlet?.optString("name", "Outlet") ?: "Outlet unavailable", "Planned", status,
        v.getString("outletId"), v.getString("id"),
        v.optJSONArray("intents")?.let { a -> (0 until a.length()).map { a.getString(it) } } ?: emptyList(),
        VisitCallRules.sequence(row), row.listPosition,
        outletCode = text("code"), customerCode = text("customerId")?.let { customers[it] }?.takeIf { it.isNotBlank() },
        address = text("address"), latitude = latitude.takeIf { pinned }, longitude = longitude.takeIf { pinned },
        serverExecution = server?.toString(),
        agenda = v.optJSONObject("agenda")?.let(com.sunpride.field.storage.CallAgenda::decode))
}

data class TodayData(val visits: List<VisitDisplay> = emptyList(), val lastSynced: Long? = null,
                     val stale: Boolean = true, val warning: String? = null, val updateRequired: Boolean = false,
                     val reviewCount: Int = 0, val queuedCount: Int = 0,
                     val unplannedOutlets: List<VisitDisplay> = emptyList(),
                     val syncStatus: com.sunpride.field.ui.syncstatus.SyncStatus = com.sunpride.field.ui.syncstatus.SyncStatus(),
                     /** Scoped outlet directory from the same cached snapshot (customer search/detail). */
                     val customers: List<com.sunpride.field.ui.customers.CustomerRecord> = emptyList(),
                     val tasks: List<com.sunpride.field.ui.customers.CustomerTask> = emptyList(),
                     /** AND-020: offer the Team page (role hint from the snapshot; the server decides). */
                     val supervisor: Boolean = false,
                     val routeCode: String? = null,
                     /** Today's sales vs target from the daily sales report (live or saved). */
                     val sales: com.sunpride.field.ui.today.DaySalesView = com.sunpride.field.ui.today.DaySalesView(),
                      val targets:com.sunpride.catalogue.TargetProgressView=com.sunpride.catalogue.TargetProgressView(),
                     val partnerMode:Boolean=false,val partner:JSONObject?=null,
                     val tomorrow: List<VisitDisplay> = emptyList(),
                     /** A bounded refresh is unfinished; WorkManager retries it with fresh proof. */
                     val refreshPending: Boolean = false,
                     /** No reply yet (or another send owns the work); retry without asking for another save. */
                     val sendPending: Boolean = false)

private const val TEAM_CACHE = "local.team"
private const val SALES_CACHE = "local.daysales"
/**
 * FLD-121: the phone-only cache row for a downloaded form agenda (`field.collections`, `field.jointcall`).
 * The encrypted store only keeps `local.` summaries, so the server topic is never the cache entity.
 */
internal fun domainFormsCacheEntity(topic: String): String = "local.$topic"
/** SP-0170 offline PSGC geography for Add customer (public reference data; see docs/runbooks/CUSTOMER_MASTER.md). */
private const val GEOGRAPHY = "local.geography"
private const val CUSTOMER_DRAFT = "local.customerdraft"
private val PSGC = Regex("^[0-9]{10}$")
private const val STORE_SEEN = "local.storeseen"

/**
 * Sign-out teardown (SP-0128). Every step runs even when an earlier one fails: a cache purge or index
 * clear that throws must never skip [authSignOut], which wipes the unlocked session, the ordinary and
 * sealed copies and the biometric key. The first failure is rethrown once everything has run.
 */
/** FLD-014/171: the one failure for an ended session; [removed] = the office revoked or paused this phone. */
internal fun sessionEndedFailure(removed: Boolean) = AuthFailure(AuthFailure.Kind.SESSION_EXPIRED, removed = removed)

internal fun signOutTeardown(purgeCache: () -> Unit, clearIndex: () -> Unit, authSignOut: () -> Unit) {
    val failures = listOf(purgeCache, clearIndex, authSignOut).mapNotNull { step -> runCatching { step() }.exceptionOrNull() }
    failures.firstOrNull()?.let { throw it }
}

class LiveFieldBackend(
    private val environment: AppEnvironment,
    private val vault: SessionVault,
    private val context: Context,
    private val signerLoader: () -> DeviceSigner
) : FieldBackend {
    private val environmentOrigin = environment.apiOrigin.trimEnd('/')
    private val auth = AuthClient(environment, vault, signer = signerLoader,
        phoneReceipt = com.sunpride.field.auth.KeystoreSessionVault(context,"field_phone_receipt","sunpride-field-phone-receipt-aes-v1"))
    private val savedWork = com.sunpride.field.sell.sync.SavedWorkSender(context,environment,signerLoader).also {
        com.sunpride.field.storage.SaveTiming.configure(context)
    }
    private val functions = ServerFunctions(environment, auth).also { it.signer = signerLoader }
    private val syncTransport = LiveBootstrapTransport(environment, auth, functions)
    private val visitTransport = com.sunpride.field.sync.LiveVisitTransport(environment, auth, functions)
    private val accountCopy = com.sunpride.field.auth.KeystoreSessionVault(context, "field_account_profile", "sunpride-field-account-profile-aes-v1")
    private val accountRepository = AccountProfileRepository(vault, accountCopy) { functions.api.me() }
    override fun accountProfile(): AccountProfile? = accountRepository.load()
    override fun cachedAccountProfile(): AccountProfile? = accountRepository.cached()
    private val prefs = context.getSharedPreferences("field_v2_cache_index", Context.MODE_PRIVATE)
    /** FLD-014/171: why the last session ended; survives sign-out's index clear and the worker's process. */
    private val sessionEnd = context.getSharedPreferences("field_session_end", Context.MODE_PRIVATE)
    /** The session is gone: say why and keep every local row (unsent work stays held for the same person/office). */
    private fun sessionEnded(): AuthFailure = sessionEndedFailure(sessionEnd.getBoolean("removed", false))
    /** SP-0186: only a yes/no flag goes on disk; the temporary password never does. */
    private val passwordFlag = context.getSharedPreferences("field_password_change", Context.MODE_PRIVATE)
    @Volatile private var passwordListener: (() -> Unit)? = null
    override fun passwordChangeRequired() = auth.isSignedIn && passwordFlag.getBoolean("required", false)
    override fun setPasswordChangeListener(listener: (() -> Unit)?) { passwordListener = listener }
    init {
        com.sunpride.field.auth.PasswordChange.requiredSink = { required ->
            if (required != passwordFlag.getBoolean("required", false)) passwordFlag.edit().putBoolean("required", required).commit()
            if (required) runCatching { passwordListener?.invoke() }
        }
        // FLD-014: one sink for every AuthClient in the process (chat has its own client). A removal is never
        // downgraded to a plain ended session by a later refusal of the already-wiped session.
        AuthClient.beforeSessionEndsSink = savedWork::remember
        AuthClient.sessionEndedSink = { removed ->
            if (removed || !sessionEnd.getBoolean("removed", false))
                sessionEnd.edit().putBoolean("removed", removed).commit()
        }
        functions.api.onDeviceControl = { me ->
            retireSuggestions()
            runBlocking { com.sunpride.integrity.RemoteErasure.recordingLock.withLock {
            val device = me.getJSONObject("device").getString("id")
            val account = "v2:${environmentOrigin}|${me.getJSONObject("profile").getString("subject")}"
            val scope = StoreScope(account, device, me.getJSONObject("scope").getString("fingerprint"))
            val store = EncryptedFieldDatabase.store(context, scope)
            val photoFiles = com.sunpride.field.evidence.KeystorePhotoFiles(context)
            try {
                store.freezeForRecovery()
                val bundle = store.recoveryBundle()
                val tables = bundle.getJSONArray("tables")
                val files = mutableListOf<com.sunpride.integrity.RemoteErasure.RecoveryFile>()
                for (i in 0 until tables.length()) {
                    val table = tables.getJSONObject(i)
                    if (table.getString("table") != "evidence_photos") continue
                    val rows = table.getJSONArray("rows")
                    for (n in 0 until rows.length()) {
                        val row = rows.getJSONObject(n)
                        val id = row.getString("localId")
                        if (row.getString("state") == "uploaded" && !photoFiles.exists(id)) continue
                        files.add(com.sunpride.integrity.RemoteErasure.RecoveryFile(id, photoFiles.read(id)))
                    }
                }
                com.sunpride.integrity.RemoteErasure.perform(context, me, bundle, files,
                    { signerLoader().sign(it) }, { path, body -> functions.api.post(path, body) },
                    { store.eraseRecoveredAccount() }, { id -> photoFiles.delete(id) },
                    { auth.signOut(); prefs.edit().clear().commit() })
            } finally { store.close() }
            } }
            throw AuthFailure(AuthFailure.Kind.SESSION_EXPIRED)
        }
        val transport = context.getSharedPreferences("field_transport_epoch", Context.MODE_PRIVATE)
        if (transport.getInt("epoch", 0) != 2) {
            runBlocking { EncryptedFieldDatabase.holdExisting(context) }
            check(transport.edit().putInt("epoch", 2).commit())
        }
    }
    fun phoneSupportNeeded(): Boolean = auth.isSignedIn || auth.hasPhoneReceipts || savedWork.hasPending()
    suspend fun sendSavedWork(): Boolean = savedWork.sendAll()
    /** SP-0277: the normal bearer for the telemetry batch; null (sent anonymously) when signed out or unavailable now. */
    fun telemetryToken(): String? = if (!auth.isSignedIn) null else runCatching { auth.accessToken() }.getOrNull()
    private val phoneCheck = com.sunpride.field.sync.BackgroundCheck()
    private val decisionCheck = com.sunpride.field.sync.BackgroundCheck()
    @Volatile private var phoneForceRefresh = false
    override fun officeUpdateRequested() = prefs.getInt("officeUpdateVersion",-1) == com.sunpride.field.BuildConfig.VERSION_CODE
    override fun phoneControls(): Boolean {
        val key = sessionKey() ?: "receipts"
        return phoneCheck.run(key) {
            runBlocking { savedWork.sendAll() }
            try {
                auth.phoneCommands(::unsentOnPhone) { kind ->
                when(kind) {
                    "sign_out", "remove" -> signOut()
                    "update" -> check(prefs.edit().putInt("officeUpdateVersion",com.sunpride.field.BuildConfig.VERSION_CODE).commit())
                    "refresh", "resend" -> {
                        val ready = Enrollment(ServerDeviceApi(functions),loadSigner(),vault).refresh() as? EnrollmentState.Ready
                            ?: error("Register this phone first")
                        phoneForceRefresh = kind == "refresh"
                        try {
                            val downloaded = today(ready.deviceId,loadSigner(),true)
                            check(!downloaded.stale) { "Phone refresh is still waiting" }
                            if(kind == "refresh") {
                                val config = checkNotNull(censusConfig()) { "Customer settings unavailable" }
                                val provinces = com.sunpride.field.census.CustomerCapture.setup(config)?.provinceCodes.orEmpty()
                                checkNotNull(customerGeography(provinces)) { "Address lists unavailable" }
                            }
                            if (runBlocking { EncryptedFieldDatabase.sellUnsent(context) } > 0) {
                                val seller = com.sunpride.field.sell.data.VanRepository.forWorker(context,sellAccess(),false)
                                try { runBlocking { seller.restoreSession(); seller.syncNow() } } finally { seller.close() }
                            }
                            uploadEvidence()
                        } finally { phoneForceRefresh = false }
                    }
                }
            }
            } catch (e: Exception) {
                if (!auth.isSignedIn) true else throw e
            }
        } ?: false
    }
    private fun storedScope(): StoreScope? {
        val key = sessionKey() ?: return null
        val account = prefs.getString("$key.subject", null) ?: return null
        val device = prefs.getString("$key.device", null) ?: return null
        val fingerprint = prefs.getString("$key.scope", null) ?: return null
        return StoreScope(account, device, fingerprint)
    }
    override fun visitStates(): List<Pair<com.sunpride.field.storage.IntentRow, String>> {
        val scope = storedScope() ?: return emptyList()
        val store = EncryptedFieldDatabase.store(context, scope)
        return try { runBlocking { store.history().map { it.first to it.second.state } } }
        finally { store.close() }
    }
    override fun visitHistory() = visitStates().map { it.first }
    override fun refusalCodes(): Map<String, String> {
        val scope = storedScope() ?: return emptyMap()
        val store = EncryptedFieldDatabase.store(context, scope)
        return try { runBlocking { store.history().mapNotNull { (_, row) ->
            row.rejectionCode?.takeIf { com.sunpride.field.storage.OutboxState.refused(row.state) }?.let { row.requestId to it } }.toMap() } }
        finally { store.close() }
    }
    override fun dismissReview(requestId: String): Boolean {
        val scope = storedScope() ?: return false
        val store = EncryptedFieldDatabase.store(context, scope)
        return try { runBlocking { store.dismissReview(requestId) } } finally { store.close() }
    }
    override fun syncStatus(): com.sunpride.field.ui.syncstatus.SyncStatus {
        val scope = storedScope() ?: return com.sunpride.field.ui.syncstatus.SyncStatus()
        val store = EncryptedFieldDatabase.store(context, scope)
        return try { runBlocking { store.status() } } finally { store.close() }
    }
    override fun schedulePendingWork() {
        if (isSignedIn && storedScope() != null) {
            // Settle expired persisted attempts too: they must not remain at Start after a cold reopen.
            runCatching { resumeStoreLocations() }
        }
        val status = syncStatus()
        if (isSignedIn && com.sunpride.field.sync.work.SyncWork.shouldRun(status))
            com.sunpride.field.sync.work.SyncWork.enqueue(context)
        if (status.photosWaiting > 0 && status.health != "held_for_review")
            com.sunpride.field.evidence.EvidenceWork.enqueue(context)
    }
    override fun queueVisit(kind: String, clientVisitId: String?, checkInRequestId: String?, previousRequestId: String?,
        plannedVisitId: String?, outletId: String, intents: List<String>, unplannedReason: String?, note: String?,
        outcome: String?, reasonCode: String?, location: JSONObject?) =
        queueConfiguredVisit(kind,clientVisitId,checkInRequestId,previousRequestId,plannedVisitId,outletId,intents,unplannedReason,note,outcome,reasonCode,location,null)
    override fun queueConfiguredVisit(kind: String, clientVisitId: String?, checkInRequestId: String?, previousRequestId: String?,
        plannedVisitId: String?, outletId: String, intents: List<String>, unplannedReason: String?, note: String?,
        outcome: String?, reasonCode: String?, location: JSONObject?, options: JSONObject?) {
        val scope = storedScope() ?: error("No verified local partition")
        val store = EncryptedFieldDatabase.store(context, scope)
        try {
            runBlocking {
                val original = com.sunpride.field.ui.diagnosticvisit.VisitIntentFactory.create(scope, kind, clientVisitId,
                    checkInRequestId, previousRequestId, plannedVisitId, outletId, intents, unplannedReason,
                    note, outcome, reasonCode, location)
                val json = JSONObject(original.serializedOperation)
                options?.let { opts -> listOf("sequenceReason","shortCallReason","zeroSaleReason","geofenceApprovalId","locationUnavailable").forEach { key ->
                    if (opts.has(key)) json.getJSONObject("payload").put(key,opts.get(key))
                } }
                val intent = original.copy(serializedOperation = json.toString())
                com.sunpride.field.sync.work.QueueScheduler.enqueue(store, intent, System.currentTimeMillis()) {
                    com.sunpride.field.sync.work.SyncWork.enqueue(context)
                }
            }
        } finally { store.close() }
    }
    override fun officeOpenVisit(): OfficeOpenVisit? {
        val partition = storedScope() ?: return null
        val visit = functions.api.post("/api/v1/visits/open-visit", JSONObject().put("deviceId", partition.deviceId))
            .optJSONObject("visit") ?: return null
        return OfficeOpenVisit(visit.getString("id"), visit.getString("clientVisitId"), visit.getString("outletName"))
    }
    override fun endOfficeVisit(visitId: String) {
        val partition = storedScope() ?: error("No verified phone")
        functions.api.post("/api/v1/visits/end-from-another-phone",
            JSONObject().put("deviceId", partition.deviceId).put("visitId", visitId))
    }
    override fun refreshFromOffice() {
        val partition = storedScope() ?: return
        phoneForceRefresh = true
        try { today(partition.deviceId, loadSigner(), true) } finally { phoneForceRefresh = false }
    }
    override fun requestGeofence(outletId: String, reason: String, kind: String) {
        val partition=storedScope() ?: error("No verified phone")
        if(kind == "geofence_end") today(partition.deviceId,loadSigner(),true)
        functions.api.post("/api/v1/callflow/geofence/request",JSONObject().put("outletId",outletId).put("deviceId",partition.deviceId).put("reason",reason).put("kind",kind))
    }
    override fun callFlow(outletId: String): JSONObject? {
        val partition = storedScope() ?: return null
        val store = EncryptedFieldDatabase.store(context,partition)
        return try { runBlocking { store.outlets().firstOrNull { it.id == outletId }?.let { JSONObject(it.json).optJSONObject("callFlow") } } } finally { store.close() }
    }
    override fun retailCall(outletId: String): com.sunpride.retail.RetailCall? = withStore { store ->
        if (!store.isLeaseValid(System.currentTimeMillis())) null else com.sunpride.field.storage.RetailQueueRules.call(store,outletId)
    }
    override fun saveRetail(call: com.sunpride.retail.RetailCall, clientVisitId: String, checkInRequestId: String, previousRequestId: String,
        answers: List<com.sunpride.retail.ShelfAnswer>, quantities: Map<String,Long>): OrderDraft? {
        val identity=storedScope() ?: error("No verified local partition")
        val draft=withStore { store -> store.retailTransaction {
            val current=com.sunpride.field.storage.RetailQueueRules.call(store,call.outletId)
            check(current==call) {"The downloaded MSL changed. Reopen this call."}
            require(quantities.keys.all {id->call.lines.any {it.productId==id}} && quantities.values.all {it in 0L..1_000_000_000L}) {"Use whole, non-negative quantities"}
            check(!com.sunpride.field.storage.RetailQueueRules.saved(clientVisitId,store.history().map {it.first to it.second.state})) {"Availability already saved for this call"}
            val at=System.currentTimeMillis(); val checkId=java.util.UUID.randomUUID().toString()
            var previous=previousRequestId
            suspend fun queue(kind: String,payload: JSONObject) {
                val request=java.util.UUID.randomUUID().toString()
                payload.put("visitId","@checkin:$checkInRequestId").put("deviceTime",at)
                val op=JSONObject().put("kind",kind).put("clientRequestId",request)
                    .put("dependsOn",org.json.JSONArray().put(previous)).put("payload",payload)
                store.enqueue(com.sunpride.field.storage.IntentRow(identity.account,identity.deviceId,identity.fingerprint,
                    request,clientVisitId,kind,op.toString(),at),at)
                previous=request
            }
            queue("availability.record",com.sunpride.retail.RetailAvailability.payload(call,answers,checkId,clientVisitId,at))
            val units=mutableMapOf<String,String>()
            val proposed=quantities.filterValues {it>0}.map { (productId,base) ->
                val line=call.lines.single {it.productId==productId}
                require(base%line.scale==0L && base/line.scale in 1..99999) {"Use whole ${line.uom} quantities for ${line.name}"}
                units[productId]=line.uom
                productId to (base/line.scale).toInt()
            }
            val saved=if(proposed.isEmpty())null else saveOrderDraftIn(store,null,clientVisitId,checkInRequestId,proposed,at,units)
            for(answer in answers.filter {it.state=="absent"}) {
                val q=quantities[answer.productId] ?: 0L
                queue("availability.proposal",JSONObject().put("decisionId",java.util.UUID.randomUUID().toString())
                    .put("checkId",checkId).put("productId",answer.productId).put("decision",if(q>0)"accepted" else "dismissed")
                    .put("quantityBase",q).put("orderKey",saved?.draftId ?: JSONObject.NULL))
            }
            saved
        } }
        runCatching { com.sunpride.field.sync.work.SyncWork.enqueue(context) }
        return draft
    }
    override fun callSheet(outletId: String): CallSheet? {
        val scope = storedScope() ?: return null
        val store = EncryptedFieldDatabase.store(context, scope)
        return try { runBlocking { store.callSheet(outletId) } } finally { store.close() }
    }
    override fun queueCallSheet(clientVisitId: String, checkInRequestId: String, previousRequestId: String,
        outletId: String, drafts: List<CallSheetDraftLine>) {
        val scope = storedScope() ?: error("No verified local partition")
        val store = EncryptedFieldDatabase.store(context, scope)
        try { runBlocking {
            val sheet = store.callSheet(outletId) ?: error("No call sheet for this account")
            val activity = CallSheetPayload.activity(sheet, drafts)
            val intent = com.sunpride.field.ui.diagnosticvisit.VisitIntentFactory.create(scope, "visit.activity",
                clientVisitId, checkInRequestId, previousRequestId, null, outletId, emptyList(),
                null, null, null, null, null, callSheet = activity)
            com.sunpride.field.sync.work.QueueScheduler.enqueue(store, intent, System.currentTimeMillis()) {
                com.sunpride.field.sync.work.SyncWork.enqueue(context)
            }
        } } finally { store.close() }
    }
    override fun activityRules(): List<com.sunpride.field.storage.ActivityRule> {
        val scope = storedScope() ?: return emptyList()
        val store = EncryptedFieldDatabase.store(context, scope)
        return try { runBlocking { store.activityRules() } } finally { store.close() }
    }
    override fun earnedStatements(): List<com.sunpride.field.ui.incentives.EarnedStatement> =
        com.sunpride.field.ui.incentives.EarnedStatements.decode(functions.api.get(com.sunpride.field.ui.incentives.EarnedStatements.PATH))
    override fun catalogueImage(image:com.sunpride.catalogue.CatalogueImage):ByteArray? = functions.api.image(image)
    override fun warmCatalogueImages(isActive:()->Boolean) {
        com.sunpride.catalogue.warmCatalogueImages(context,catalogueProducts().mapNotNull { it.catalogue },::catalogueImage,isActive)
    }
    override fun catalogueProducts(): List<com.sunpride.field.storage.CatalogProduct> = withStore { store ->
        val epoch=authorizationEpoch
        val result=store.catalog()
        check(epoch==authorizationEpoch) { "Session changed" }
        result
    }
    override fun submittedCustomerSection(query: String, section: String, cursor: String?): JSONObject =
        functions.api.get("/api/v1/customers?limit=50&q=${java.net.URLEncoder.encode(query, "UTF-8")}&section=$section" +
            (cursor?.let { "&cursor=${java.net.URLEncoder.encode(it, "UTF-8")}" } ?: ""))
    override fun submittedCustomers(query: String, waitingOnly: Boolean, cursor: String?): JSONObject =
        functions.api.get("/api/v1/customers?limit=50&q=${java.net.URLEncoder.encode(query, "UTF-8")}&awaitingApproval=$waitingOnly" +
            (if (waitingOnly) "" else "&status=active") +
            (cursor?.let { "&cursor=${java.net.URLEncoder.encode(it, "UTF-8")}" } ?: ""))
    override fun customerProfile(id: String, preview: JSONObject?): JSONObject = withStore { store ->
        val epoch=authorizationEpoch
        val grant=projectionGrant("customer.editor",id) ?: error("Verify this account before opening profiles")
        com.sunpride.field.ui.customers.SubmittedCustomerProfiles.load(store,id,preview!=null,grant,
            current={epoch==authorizationEpoch},
            fetch={if(preview==null)functions.api.get("/api/v1/customers/$id/editor") else functions.api.post("/api/v1/customers/$id/editor",preview)},
            signOut={auth.signOut()})
    }
    override fun queueCustomerProfile(id: String, body: JSONObject) {
        val partition=storedScope() ?: error("Verify this account before editing")
        val epoch=authorizationEpoch
        withStore { store -> store.retailTransaction {
            val payload=JSONObject(body.toString()).put("outletId",id)
            val intent=com.sunpride.field.sync.DomainOutbox.intent(partition,"customer.amend",payload,id)
            store.enqueueDomain(intent,System.currentTimeMillis()) { epoch==authorizationEpoch && storedScope()==partition }
            store.blockLocalCache(FieldFormDrafts.ENTITY,"profile:$id","queued",System.currentTimeMillis())
            store.blockLocalCache("local.customer.editor",id,"queued",System.currentTimeMillis())
        } }
        runCatching { com.sunpride.field.sync.work.SyncWork.enqueue(context) }
    }
    override fun saveCustomerProfile(id: String, body: JSONObject): JSONObject = functions.api.post("/api/v1/customers/$id/amend", body)
    override fun censusConfig(): JSONObject? = withStore { store ->
        val cached = com.sunpride.field.census.CensusConfigCache.load(
            now=System.currentTimeMillis(),epoch={authorizationEpoch},
            generation={
                val current=storedScope()
                com.sunpride.field.census.CensusConfigCache.grantFor(current,
                    current!=null&&runBlocking { store.censusCacheGrant(current,System.currentTimeMillis()) }!=null)
            },
            read={runBlocking { store.localCache("local.census","config")?.takeUnless { it.tombstone }?.json }},
            block={runBlocking { store.blockLocalCache("local.census","config","checking",System.currentTimeMillis()) }},
            write={json->runBlocking { store.putLocalCache("local.census","config",json,JSONObject(json).getLong("savedAt"),"config") }},
            fetch={functions.api.get("/api/v1/masters/census-config").toString()},
            isOffline=com.sunpride.field.census.CensusConfigCache::isUnreachable,
            requireOnline=phoneForceRefresh)
        cached?.let(::JSONObject)
    }
    override fun formDraft(key: String): String? = if (storedScope() == null) null else withStore { store ->
        check(!store.isHeld()) { "Verify this account before opening drafts" }
        store.localCache(FieldFormDrafts.ENTITY, key)?.takeUnless { it.tombstone }?.json
    }
    override fun saveFormDraft(key: String, json: String?) {
        require(key.length in 1..200)
        val partition = storedScope() ?: error("No verified local partition")
        val epoch = authorizationEpoch
        json?.let { FieldFormDrafts.encode(JSONObject(it)) }
        withStore { store -> store.retailTransaction {
            check(isSignedIn && epoch == authorizationEpoch && storedScope() == partition) { "Session changed" }
            FieldFormDrafts.save(store, key, json, System.currentTimeMillis()) {
                isSignedIn && epoch == authorizationEpoch && storedScope() == partition
            }
            check(store.localCache(FieldFormDrafts.ENTITY, key)?.takeUnless { it.tombstone }?.json == json)
            check(isSignedIn && epoch == authorizationEpoch && storedScope() == partition) { "Session changed" }
        } }
    }
    override fun customerDraftStates(): JSONArray = if (storedScope() == null) JSONArray() else withStore { store ->
        store.localCache(CUSTOMER_DRAFT,"states")?.takeUnless { it.tombstone }?.json?.let(::JSONArray) ?: JSONArray()
    }
    override fun customerDraft(): String? = if (storedScope() == null) null else withStore { store ->
        store.localCache(CUSTOMER_DRAFT, "draft")?.takeUnless { it.tombstone }?.json
    }
    override val customerDraftOwner: String? get() = sessionKey()?.let { key ->
        storedScope()?.let { partition -> "$key|$partition" }
    }
    override fun saveCustomerDraft(json: String?) = storeCustomerDraft(json, retainWhileHeld = false)
    override fun checkpointCustomerDraft(json: String?) = storeCustomerDraft(json, retainWhileHeld = true)
    private fun storeCustomerDraft(json: String?, retainWhileHeld: Boolean) {
        val partition = storedScope() ?: error("No verified local partition")
        val owner = customerDraftOwner ?: error("Sign in to keep customer drafts")
        withStore { store -> store.retailTransaction {
            // Local unfinished work is not a recording/upload grant. A refresh may hold
            // this partition, but only a real session or partition change retires its writer.
            check(owner == customerDraftOwner && storedScope() == partition) { "Session changed" }
            store.saveCustomerDraftBook(json, System.currentTimeMillis(), retainWhileHeld) {
                owner == customerDraftOwner && storedScope() == partition
            }
        } }
        runCatching { com.sunpride.field.sync.work.SyncWork.enqueue(context) }
    }
    override fun warmCustomerSetup() {
        runCatching { refreshCustomerDecisions() }
        val config = runCatching { censusConfig() }.getOrNull() ?: return
        val provinces = com.sunpride.field.census.CustomerCapture.setup(config)?.provinceCodes.orEmpty()
        runCatching { customerGeography(provinces) }
        // Refresh completion flags only after a live read; transport failures keep local work.
        val partition = storedScope() ?: return
        val epoch = authorizationEpoch
        // Stage every page before replacing imported entries. A failed/partial download
        // cannot erase the phone's previous list or edits made while the request was running.
        val knownDraftIds = com.sunpride.field.census.CustomerDrafts.parse(customerDraft()).let { book ->
            (book.saved + book.awaitingConfirmation).map { it.id }.distinct()
        }
        val recoveryQuery = if (knownDraftIds.size <= 100) "recoverTracked=true&knownDraftIds=${knownDraftIds.joinToString(",")}" else "recoverTracked=false"
        runCatching {
            val downloaded = com.sunpride.field.census.CustomerDraftDownload.load { cursor ->
                functions.api.get("/api/v1/customers/unfinished?$recoveryQuery" + (cursor?.let { "&cursor=$it" } ?: ""))
            }
            withStore { store -> store.retailTransaction {
                check(epoch == authorizationEpoch && storedScope() == partition && !store.isHeld()) { "Session changed" }
                val current = store.localCache(CUSTOMER_DRAFT,"draft")?.takeUnless { it.tombstone }?.json
                val next = com.sunpride.field.census.CustomerDrafts.parse(current).mergeDownloaded(downloaded).json()
                if (next == null) store.blockLocalCache(CUSTOMER_DRAFT,"draft","completed",System.currentTimeMillis())
                else store.putLocalCache(CUSTOMER_DRAFT,"draft",next,System.currentTimeMillis(),"draft")
            } }
        }
        val book=com.sunpride.field.census.CustomerDrafts.parse(customerDraft())
        val ids = (book.saved+book.awaitingConfirmation).filter { it.revision > 0 }.map { it.id }
        for (batch in ids.chunked(100)) {
            val states = runCatching { functions.api.post("/api/v1/customers/draft-states", JSONObject().put("draftIds", JSONArray(batch))).getJSONArray("states") }.getOrNull() ?: continue
            withStore { store -> store.retailTransaction {
                check(epoch == authorizationEpoch && storedScope() == partition && !store.isHeld()) { "Session changed" }
                val previous = store.localCache(CUSTOMER_DRAFT,"states")?.takeUnless { it.tombstone }?.json?.let(::JSONArray) ?: JSONArray()
                val all = (0 until previous.length()).map { previous.getJSONObject(it) }.filterNot { it.optString("draftId") in batch } +
                    (0 until states.length()).map { states.getJSONObject(it) }
                store.putLocalCache(CUSTOMER_DRAFT,"states",JSONArray(all).toString(),System.currentTimeMillis(),"states")
                val old = store.localCache(CUSTOMER_DRAFT,"draft")?.takeUnless { it.tombstone }?.json
                val next = com.sunpride.field.census.CustomerDrafts.parse(old).reconcile(states).json()
                if (next != old) {
                    if (next == null) store.blockLocalCache(CUSTOMER_DRAFT,"draft","completed",System.currentTimeMillis())
                    else store.putLocalCache(CUSTOMER_DRAFT,"draft",next,System.currentTimeMillis(),"draft")
                }
            } }
        }
    }
    override fun customerGeography(provinces: List<String>): com.sunpride.field.census.CustomerCapture.Geography? =
        if (storedScope() == null) null else withStore { store ->
            val now = System.currentTimeMillis()
            suspend fun cachedOrFetch(key: String, path: String): String? {
                val saved = store.localCache(GEOGRAPHY, key)?.takeUnless { it.tombstone }
                return com.sunpride.field.census.CustomerGeographyCache.load(key, now, saved?.json, saved?.revision,
                    fetch = { functions.api.get(path).toString() },
                    save = { live -> store.putLocalCache(GEOGRAPHY, key, live, now, "") },
                    forceRefresh = phoneForceRefresh)
            }
            val pack = cachedOrFetch("pack", "/api/v1/geography/pack?barangays=all") ?: return@withStore null
            val postalPack = com.sunpride.field.census.CustomerPostalPack.upgrade(pack,
                fetch = { functions.api.get("/api/v1/geography/pack?barangays=all").toString() },
                save = { live -> store.putLocalCache(GEOGRAPHY, "pack", live, now, "") })
            val national = JSONObject(postalPack)
            var geography = com.sunpride.field.census.CustomerCapture.Geography.parse(national)
            if (national.optBoolean("barangaysComplete")) return@withStore geography
            // Older server/cache: retain provinces already downloaded instead of losing them offline.
            val known = store.localCache(GEOGRAPHY, "provinces")?.takeUnless { it.tombstone }?.json
                ?.let { runCatching { org.json.JSONArray(it) }.getOrNull() }
                ?.let { a -> (0 until a.length()).mapNotNull { a.opt(it) as? String } }.orEmpty()
            val wanted = (provinces + known).filter { PSGC.matches(it) }.distinct().take(40)
            val got = mutableListOf<String>()
            for (province in wanted) {
                val text = cachedOrFetch("brgy:$province", "/api/v1/geography/pack/barangays?provinceCode=$province") ?: continue
                geography = geography.withBarangays(province,
                    com.sunpride.field.census.CustomerCapture.Geography.barangays(JSONObject(text)))
                got += province
            }
            if (got.toSet() != known.toSet())
                runCatching { store.putLocalCache(GEOGRAPHY, "provinces", org.json.JSONArray(got).toString(), now, "") }
            geography
        }
    override fun censusHistory(): List<Pair<String, String>> = withStore { store ->
        store.history().filter { it.first.kind == com.sunpride.field.census.CensusRules.KIND }.map {
            JSONObject(it.first.serializedOperation).getJSONObject("payload").getString("name") to it.second.state
        }
    }
    override fun censusSaved(): List<com.sunpride.field.census.CensusRules.Saved> = withStore { store ->
        val all = store.history()
        val tagged = all.filter { it.first.kind == com.sunpride.field.census.StoreLocationTag.KIND && !com.sunpride.field.storage.OutboxState.refused(it.second.state) }
            .map { JSONObject(it.first.serializedOperation).getJSONObject("payload").optString("captureId") }.toSet()
        val rows = all.filter { it.first.kind == com.sunpride.field.census.CensusRules.KIND }
        val decided = if (rows.none { it.second.state == "done" }) emptyMap() else
            com.sunpride.field.census.CensusRules.allDecisions(myChanges(store))
        rows.map {
            val p = JSONObject(it.first.serializedOperation).getJSONObject("payload")
            // SP-0196: the store (Registered Name) first; the owner as a second line.
            val (store, owner) = com.sunpride.field.census.CustomerCapture.savedNames(p)
            com.sunpride.field.census.CensusRules.Saved(store, it.second.state, decided[p.optString("captureId")], owner, p.optString("captureId"), p.optJSONObject("location") == null && p.optString("captureId") !in tagged)
        }
    }
    /** Screen reads never wait for census decisions; the refresher owns their download. */
    private suspend fun myChanges(store: com.sunpride.field.storage.FieldStore): JSONObject? {
        val epoch = authorizationEpoch
        return com.sunpride.field.ui.mapping.MappingSaves.decisions(store, { isSignedIn && epoch == authorizationEpoch })
    }
    override fun refreshCustomerDecisions(): Boolean {
        val partition = storedScope() ?: return false
        val session = sessionKey() ?: return false
        val epoch = authorizationEpoch
        return decisionCheck.run("$session|$partition|$epoch") {
            val response = functions.api.get("/api/v1/masters/census/my-changes")
            withStore { store ->
                com.sunpride.field.ui.mapping.MappingSaves.decisions(store,
                    { isSignedIn && sessionKey() == session && epoch == authorizationEpoch && storedScope() == partition }) { response }
            }
            true
        } ?: false
    }
    override fun storeChanges(): List<Triple<JSONObject, String, Long>> = if (storedScope() == null) emptyList() else withStore { store ->
        store.history().filter { it.first.kind == com.sunpride.field.census.CensusRules.KIND }.map {
            Triple(JSONObject(it.first.serializedOperation).getJSONObject("payload"), it.second.state, it.first.createdAt)
        }.filter { com.sunpride.field.census.CensusRules.isChange(it.first) }
    }
    override fun storeDecisions(): Map<String, com.sunpride.field.census.CensusRules.Decision> =
        if (storedScope() == null) emptyMap() else withStore { store ->
            com.sunpride.field.census.CensusRules.decisions(myChanges(store))
        }
    override fun seenRejections(): Set<String> = if (storedScope() == null) emptySet() else withStore { store ->
        store.localCache(STORE_SEEN, "seen")?.takeUnless { it.tombstone }?.json
            ?.let { runCatching { org.json.JSONArray(it) }.getOrNull() }
            ?.let { a -> (0 until a.length()).mapNotNull { a.opt(it) as? String }.toSet() }.orEmpty()
    }
    override fun markRejectionsSeen(ids: Set<String>) {
        if (ids.isEmpty() || storedScope() == null) return
        withStore { store ->
            val old = store.localCache(STORE_SEEN, "seen")?.takeUnless { it.tombstone }?.json
                ?.let { runCatching { org.json.JSONArray(it) }.getOrNull() }
                ?.let { a -> (0 until a.length()).mapNotNull { a.opt(it) as? String } }.orEmpty()
            // Keep the newest 200 ids: the server lists at most the newest 100 decisions.
            val all = (old + ids).distinct().takeLast(200)
            store.putLocalCache(STORE_SEEN, "seen", org.json.JSONArray(all).toString(), System.currentTimeMillis(), "seen")
        }
    }
    override fun censusPlaces(): com.sunpride.field.census.CensusPlaces =
        com.sunpride.field.census.CensusPlaces({ path -> functions.api.get(path) }, { path, body -> functions.api.post(path, body) },
            { requestId -> withStore { store -> store.ack(requestId)?.entityId } })
    override fun storeLocationStatus(captureId: String?, outletId: String?): com.sunpride.field.census.StoreLocationTag.Status {
        val epoch = authorizationEpoch
        val partition = storedScope()
        if (!isSignedIn || partition == null) return com.sunpride.field.census.StoreLocationTag.Status.MISSING
        return withStore { store ->
            val session = store.localCache(com.sunpride.field.census.StoreLocationTag.ENTITY, "session")
                ?.takeUnless { it.tombstone }?.json?.let(::JSONObject)
            check(isSignedIn && epoch == authorizationEpoch && partition == storedScope()) { "Session changed" }
            com.sunpride.field.census.StoreLocationTag.status(session, captureId, outletId, System.currentTimeMillis())
        }
    }
    override fun tagStoreLocation(captureId: String?, outletId: String?, initial: JSONObject?) {
        val epoch = authorizationEpoch; val partition = storedScope() ?: error("No verified local partition")
        val update = withStore { store -> store.retailTransaction {
            check(epoch == authorizationEpoch && storedScope() == partition && isSignedIn)
            val result = StoreLocationAttempts.begin(store, captureId, outletId, initial, System.currentTimeMillis())
            check(epoch == authorizationEpoch && storedScope() == partition && isSignedIn)
            result
        } }
        update.reports.forEach { it.record() }
        startStoreLocationService(update, epoch, partition)
    }
    private fun startStoreLocationService(update: StoreLocationAttempts.Update, epoch: Long, partition: StoreScope) {
        if (!update.active) return
        check(epoch == authorizationEpoch && storedScope() == partition && isSignedIn)
        val result = com.sunpride.field.census.StoreLocationService.start(context, requireNotNull(update.ref))
        if (result != com.sunpride.field.census.StoreLocationStart.STARTED) {
            pauseStoreLocations(result, requireNotNull(update.ref), epoch, locationAccount())
            throw com.sunpride.field.census.StoreLocationStart.Failure(result)
        }
    }
    private fun advanceStoreLocations(fix: JSONObject?, epoch: Long, account: String?, expectedRef: String? = null): StoreLocationAttempts.Update {
        if (!isSignedIn || epoch != authorizationEpoch || account != locationAccount()) return StoreLocationAttempts.Update()
        val partition = storedScope() ?: return StoreLocationAttempts.Update()
        val update = withStore { store -> store.retailTransaction {
            if (!isSignedIn || epoch != authorizationEpoch || account != locationAccount() || storedScope() != partition)
                return@retailTransaction StoreLocationAttempts.Update()
            val result = StoreLocationAttempts.advance(store, partition, fix, System.currentTimeMillis(), expectedRef)
            check(epoch == authorizationEpoch && storedScope() == partition && isSignedIn)
            result
        } }
        // Never report completion or schedule upload for a transaction that rolled back.
        update.reports.forEach { it.record() }
        if (update.queued) runCatching { com.sunpride.field.sync.work.SyncWork.enqueue(context) }
        return update
    }
    fun improveStoreLocations(fix: JSONObject?, epoch: Long, account: String?, expectedRef: String): Boolean =
        advanceStoreLocations(fix, epoch, account, expectedRef).active
    fun pauseStoreLocations(reason: com.sunpride.field.census.StoreLocationStart, expectedRef: String, epoch: Long, account: String?) {
        if (!isSignedIn || epoch != authorizationEpoch || account != locationAccount()) return
        val partition = storedScope() ?: return
        val update = withStore { store -> store.retailTransaction {
            if (!isSignedIn || epoch != authorizationEpoch || account != locationAccount() || storedScope() != partition)
                return@retailTransaction StoreLocationAttempts.Update()
            val result = StoreLocationAttempts.pause(store, System.currentTimeMillis(), reason, expectedRef)
            check(isSignedIn && epoch == authorizationEpoch && storedScope() == partition)
            result
        } }
        update.reports.forEach { it.record() }
    }
    private fun resumeStoreLocations() {
        val epoch = authorizationEpoch; val partition = storedScope() ?: return
        val update = advanceStoreLocations(null, epoch, locationAccount())
        startStoreLocationService(update, epoch, partition)
    }
    override fun queueCensus(payload: JSONObject) {
        val scope = storedScope() ?: error("No verified local partition")
        withStore { store ->
            val at = System.currentTimeMillis()
            store.enqueue(com.sunpride.field.census.CensusRules.intent(scope, payload, at), at)
        }
        runCatching { com.sunpride.field.sync.work.SyncWork.enqueue(context) }
    }
    override fun queueCustomer(payload: JSONObject, remainingDrafts: String?) {
        val partition = storedScope() ?: error("No verified local partition")
        val epoch = authorizationEpoch
        val reports = withStore { store -> store.retailTransaction {
            check(epoch == authorizationEpoch && storedScope() == partition) { "Session changed" }
            val at = System.currentTimeMillis()
            val result = store.enqueueCustomerCapture(com.sunpride.field.census.CensusRules.intent(partition, payload, at), remainingDrafts, at)
            check(epoch == authorizationEpoch && storedScope() == partition) { "Session changed" }
            result
        } }
        reports.forEach { it.record() }
        runCatching { resumeStoreLocations() }
        runCatching { com.sunpride.field.sync.work.SyncWork.enqueue(context) }
    }
    override fun photoTypes(): List<com.sunpride.field.storage.PhotoType> {
        val scope = storedScope() ?: return emptyList()
        val store = EncryptedFieldDatabase.store(context, scope)
        return try { runBlocking { store.photoTypes() } } finally { store.close() }
    }
    override fun visitPhotos(clientVisitId: String): List<com.sunpride.field.storage.VisitPhoto> {
        val scope = storedScope() ?: return emptyList()
        val store = EncryptedFieldDatabase.store(context, scope)
        return try { runBlocking { store.visitPhotos(clientVisitId).map { com.sunpride.field.storage.EvidencePhotos.view(it) } } }
        finally { store.close() }
    }
    override fun savePhoto(clientVisitId: String, checkInRequestId: String, outletId: String, photoType: String,
        jpeg: ByteArray, capturedAt: Long) {
        runBlocking { com.sunpride.integrity.RemoteErasure.recordingLock.withLock {
        val scope = storedScope() ?: error("No verified local partition")
        require(com.sunpride.field.storage.EvidencePhotos.isJpeg(jpeg) &&
            jpeg.size.toLong() in 1..com.sunpride.field.storage.EvidencePhotos.MAX_BYTES) { "Invalid photo" }
        val files = com.sunpride.field.evidence.KeystorePhotoFiles(context)
        val at = System.currentTimeMillis()
        val fix = com.sunpride.integrity.DeviceIntegrity.captureLocation(context, at, com.sunpride.field.BuildConfig.E2E_MOCK_LOCATION)
        val snapshot = EncryptedFieldDatabase.store(context, scope)
        val captureFacts = try { runBlocking {
            val me = snapshot.employeeId() ?: error("Missing verified person")
            val outlet = snapshot.outlets().firstOrNull { it.id == outletId }?.let { JSONObject(it.json) }
                ?: error("Missing verified outlet")
            val key = sessionKey()
            val employee = com.sunpride.field.storage.EvidencePhotos.watermarkPerson(snapshot.employeeName(), me,
                key?.let { prefs.getString("$it.personId", null) }, key?.let { prefs.getString("$it.personName", null) })
                ?: error("Missing verified person name")
            com.sunpride.integrity.ExecutionWatermark.Facts(fix.latitude, fix.longitude, fix.accuracy.toDouble(),
                capturedAt, employee, me, outlet.optString("name").ifBlank { outlet.optString("code") }, outletId)
        } } finally { snapshot.close() }
        val watermarked = com.sunpride.integrity.ExecutionWatermark.burn(jpeg, captureFacts)
        val localId = java.util.UUID.randomUUID().toString()
        val now = System.currentTimeMillis()
        // F-312: pixels and capture metadata are frozen BEFORE hashing and encryption.
        files.write(localId, watermarked)
        val store = EncryptedFieldDatabase.store(context, scope)
        try {
            runBlocking {
                store.addPhoto(com.sunpride.field.storage.EvidencePhotoRow(scope.account, scope.deviceId,
                    scope.fingerprint, localId, clientVisitId, checkInRequestId, outletId, photoType,
                    com.sunpride.field.storage.EvidencePhotos.MIME, watermarked.size.toLong(),
                    com.sunpride.field.storage.EvidencePhotos.sha256Hex(watermarked), capturedAt, now), now)
            }
        } catch (e: Exception) { files.delete(localId); throw e }
        finally { store.close() }
        com.sunpride.field.diagnostics.SafeLog.event(context, "photo_saved")
        runCatching { com.sunpride.field.evidence.EvidenceWork.enqueue(context) }
        } }
    }
    override fun workforceView(): com.sunpride.field.storage.WorkforceView {
        if(storedScope()==null)return com.sunpride.field.storage.WorkforceView()
        return withStore { store->com.sunpride.field.storage.WorkforceForms.view(store.workforcePolicy(),store.history().map { it.first to it.second.state },System.currentTimeMillis()) }
    }
    override fun queueWorkforce(kind: String,name: String,answers: Map<String,String>,geo: JSONObject?,jpeg: ByteArray?,photoAt: Long) {
        val scope=storedScope()?:error("No verified partition")
        val epoch=authorizationEpoch
        val store=EncryptedFieldDatabase.store(context,scope)
        val files=com.sunpride.field.evidence.KeystorePhotoFiles(context)
        var localPhoto: String?=null
        try { runBlocking {
            val policy=store.workforcePolicy()?:error("Refresh today's field forms.")
            val history=store.history().map { it.first to it.second.state }
            val at=System.currentTimeMillis()
            val view=com.sunpride.field.storage.WorkforceForms.view(policy,history,at)
            val pair=com.sunpride.field.storage.WorkforceForms.create(scope,policy,kind,name,answers,geo,jpeg,photoAt,at,view.clockInRequestId,history.any { it.first.requestId==view.clockInRequestId })
            pair.second?.let { photo->files.write(photo.localId,requireNotNull(jpeg));localPhoto=photo.localId }
            store.enqueueWorkforce(pair.first,pair.second,at) { runCatching { authorizationEpoch==epoch && storedScope()==scope }.getOrDefault(false) }
        } } catch(e: Exception) { localPhoto?.let { runCatching { files.delete(it) } };throw e }
        finally { store.close() }
        com.sunpride.field.sync.work.SyncWork.enqueue(context)
        if(localPhoto!=null)com.sunpride.field.evidence.EvidenceWork.enqueue(context)
    }
    override fun uploadEvidence(): com.sunpride.field.evidence.UploadReport {
        val scope = storedScope() ?: return com.sunpride.field.evidence.UploadReport()
        val epoch=authorizationEpoch
        val store = EncryptedFieldDatabase.store(context, scope)
        val report=try {
            runBlocking { com.sunpride.field.evidence.EvidenceUploader(store, scope,
                com.sunpride.field.evidence.KeystorePhotoFiles(context),
                com.sunpride.field.evidence.ServerEvidenceApi(functions))
                .whileAuthorized { runCatching { epoch==authorizationEpoch && storedScope()==scope }.getOrDefault(false) }.run() }
        } finally { store.close() }
        if(report.uploaded>0)com.sunpride.field.sync.work.SyncWork.enqueue(context)
        com.sunpride.field.evidence.EvidenceWork.notifyFinished(report)
        return report
    }
    override fun queueCollection(clientVisitId: String, checkInRequestId: String, previousRequestId: String,
        amount: Long, method: String, reference: String) {
        val partition = storedScope() ?: error("No verified local partition")
        withStore { store ->
            val start = store.intent(checkInRequestId) ?: error("Start the visit first")
            require(start.clientVisitId == clientVisitId)
            val at = System.currentTimeMillis()
            store.enqueue(com.sunpride.field.storage.VisitCollection.intent(partition, start, previousRequestId, amount, method, reference, at), at)
        }
        runCatching { com.sunpride.field.sync.work.SyncWork.enqueue(context) }
    }
    override fun queueActivity(clientVisitId: String, checkInRequestId: String, previousRequestId: String,
        outletId: String, activity: JSONObject) {
        val scope = storedScope() ?: error("No verified local partition")
        val store = EncryptedFieldDatabase.store(context, scope)
        try { runBlocking {
            val intent = com.sunpride.field.ui.diagnosticvisit.VisitIntentFactory.create(scope, "visit.activity",
                clientVisitId, checkInRequestId, previousRequestId, null, outletId, emptyList(),
                null, null, null, null, null, activity = activity)
            com.sunpride.field.sync.work.QueueScheduler.enqueue(store, intent, System.currentTimeMillis()) {
                com.sunpride.field.sync.work.SyncWork.enqueue(context)
            }
        } } finally { store.close() }
    }
    override fun queueRetail(clientVisitId: String, checkInRequestId: String, previousRequestId: String,
        kind: String, data: JSONObject, photoIds: List<String>) {
        val identity=storedScope() ?: error("No verified local partition")
        withStore { store ->
            val start=store.intent(checkInRequestId) ?: error("Start the call first")
            require(start.clientVisitId==clientVisitId)
            val intent=com.sunpride.field.storage.RetailCaptureQueue.create(identity,start,previousRequestId,kind,data,photoIds,System.currentTimeMillis())
            com.sunpride.field.sync.work.QueueScheduler.enqueue(store,intent,System.currentTimeMillis()) {
                com.sunpride.field.sync.work.SyncWork.enqueue(context)
            }
        }
        com.sunpride.field.evidence.EvidenceWork.enqueue(context)
    }
    private fun <T> withStore(block: suspend (RoomFieldStore) -> T): T {
        val scope = storedScope() ?: error("No verified local partition")
        val store = EncryptedFieldDatabase.store(context, scope)
        return try { runBlocking { block(store) } } finally { store.close() }
    }
    override fun orderDrafts(): List<OrderDraft> = if (storedScope() == null) emptyList() else withStore { it.orderDrafts() }
    override fun saveOrderDraft(draftId: String?, clientVisitId: String, checkInRequestId: String,
        quantities: List<Pair<String, Int>>): OrderDraft = withStore {
        saveOrderDraftIn(it, draftId, clientVisitId, checkInRequestId, quantities, System.currentTimeMillis())
    }
    override fun saveOrderDraft(draftId: String?, clientVisitId: String, checkInRequestId: String,
        quantities: List<Pair<String, Int>>, units: Map<String, String>): OrderDraft = withStore {
        saveOrderDraftIn(it, draftId, clientVisitId, checkInRequestId, quantities, System.currentTimeMillis(), units)
    }
    override fun saveOrderDraft(draftId: String?, clientVisitId: String, checkInRequestId: String,
        quantities: List<Pair<String, Int>>, units: Map<String, String>, requestedDeliveryDate: String?): OrderDraft = withStore {
        saveOrderDraftIn(it, draftId, clientVisitId, checkInRequestId, quantities, System.currentTimeMillis(), units, requestedDeliveryDate)
    }
    override fun orderTerms(outletId: String): OrderTerms? = withStore { it.orderTerms(outletId) }
    override fun discardOrderDraft(draftId: String) = withStore { it.discardOrderDraft(draftId) }
    override fun orderChecks(draftId: String): List<com.sunpride.field.orders.OrderCheck> = withStore { store ->
        val draft = store.orderDrafts().firstOrNull { it.draftId == draftId } ?: return@withStore emptyList()
        com.sunpride.field.orders.OrderSubmission.checks(store, draft, System.currentTimeMillis())
    }
    override fun submitOrderDraft(draftId: String, previousRequestId: String): OrderDraft {
        val scope = storedScope() ?: error("No verified local partition")
        val sent = withStore {
            com.sunpride.field.orders.submitOrderDraftIn(it, scope, draftId, previousRequestId, System.currentTimeMillis())
        }
        // Only after the committed transaction: a scheduler failure cannot uncommit the queued order.
        runCatching { com.sunpride.field.sync.work.SyncWork.enqueue(context) }
        return sent
    }
    override fun queueDomain(kind:String,payload:JSONObject,aggregate:String,dependencies:List<String>):String{
        val partition=storedScope()?:error("Sync this account first")
        val life=sapMasterLifetime()?:error("Sign in again")
        val ticket=com.sunpride.field.sync.DomainOutbox.ticket()
        if(kind in setOf("jointcall.capture","collections.capture","truckweek.capture","truckweek.check","truckweek.request","truckweek.load")) checkNotNull(domainForms(kind.substringBefore("."),false)) {"Refresh this authorized form before recording"}
        val row=com.sunpride.field.sync.DomainOutbox.intent(partition,kind,payload,aggregate,dependencies)
        withStore { store->store.enqueueDomain(row,System.currentTimeMillis()) {com.sunpride.field.sync.DomainOutbox.current(ticket)&&sapMasterLifetime()==life&&storedScope()==partition} }
        runCatching{com.sunpride.field.sync.work.SyncWork.enqueue(context)}
        return row.requestId
    }
    /** Cached forms retain scope/denial grants across disconnected days; serialize stock readers. */
    override fun domainForms(kind:String,refresh:Boolean):JSONObject? =
        if (kind == "truckweek") com.sunpride.field.ui.truckstock.StockRequests.withProjection { readDomainForms(kind,refresh) }
        else readDomainForms(kind,refresh)
    private fun readDomainForms(kind:String,refresh:Boolean):JSONObject? {
        require(kind in setOf("jointcall","collections","truckweek"))
        val partition=storedScope()?:return null
        val session=sessionKey()?:return null
        val day=LocalDate.now(ZoneId.of("Asia/Manila")).toString()
        val cacheKey=if(kind=="truckweek") com.sunpride.field.ui.truckstock.StockRequests.CACHE_KEY else day
        val lastDayKey="$session.forms.$kind.day"
        var readKey=if(kind=="truckweek"||refresh)cacheKey else prefs.getString(lastDayKey,cacheKey)?:cacheKey
        val grant=projectionGrant("forms:$kind",cacheKey)?:return null
        val topic="field.$kind";val params=JSONObject().put("serviceDate",day)
        val store=EncryptedFieldDatabase.store(context,partition)
        fun refuse(){if(!grant.deny())auth.signOut()}
        return try{runBlocking{
            if(refresh)try{
                val me=functions.api.me()
                check(me.getJSONObject("profile").getBoolean("active")&&me.getJSONObject("device").getString("id")==partition.deviceId)
                check("v2:$environmentOrigin|${me.getJSONObject("profile").getString("subject")}"==partition.account&&me.getJSONObject("scope").getString("fingerprint")==partition.fingerprint)
                val response=functions.api.signed(com.sunpride.field.sync.V2Wire.PULL,com.sunpride.field.sync.V2Wire.pull(partition.deviceId,me.getJSONObject("scope").getString("id"),topic,params),loadSigner(),partition.deviceId)
                val b=com.sunpride.field.sync.V2Wire.bundle(response,me,topic,params)
                check(b.getBoolean("complete")&&!response.getBoolean("hasMore"))
                val data=b.getJSONObject("data")
                check(data.getString("profileId")==store.employeeId())
                val expires=minOf(b.getJSONObject("authorization").getLong("expiresAt"),b.getJSONObject("offlineLease").getLong("expiresAt"))
                if(grant.current()&&storedScope()==partition){
                    val text=JSONObject().put("expiresAt",expires).put("data",data).toString()
                    grant.wrap(text)?.let{
                        store.putLocalCache(domainFormsCacheEntity(topic),cacheKey,it,response.getLong("serverTime"),cacheKey)
                        check(prefs.edit().putString(lastDayKey,cacheKey).commit())
                    }
                    if(kind=="truckweek")try {
                        com.sunpride.field.ui.truckstock.StockRequestNotifications.update(context,store,com.sunpride.field.ui.truckstock.StockRequests.objects(data.optJSONArray("requests"))) {grant.current()&&storedScope()==partition}
                    } catch(e:Exception) { if(e is kotlinx.coroutines.CancellationException)throw e /* Notification failure is not an authorization refusal. */ }
                }
            }catch(e:Exception){if(e is kotlinx.coroutines.CancellationException)throw e;if(e !is AuthFailure||e.kind!=AuthFailure.Kind.OFFLINE)refuse() else readKey=prefs.getString(lastDayKey,cacheKey)?:cacheKey}
            if(!grant.current()||storedScope()!=partition||!store.isLeaseValid(System.currentTimeMillis()))return@runBlocking null
            val cache=store.localCache(domainFormsCacheEntity(topic),readKey)?.json?.let{grant.read(it,readKey)}?.let(::JSONObject)?:return@runBlocking null
            val data=cache.getJSONObject("data")
            if(kind=="truckweek") {
                val seen=com.sunpride.field.ui.truckstock.StockRequestNotifications.seen(store)
                com.sunpride.field.ui.truckstock.StockRequests.objects(data.optJSONArray("requests")).forEach { r -> r.put("unread",com.sunpride.field.ui.truckstock.StockRequests.decisionKey(r)?.let { it !in seen }==true) }
            }
            data.put("authorizationExpiresAt",Long.MAX_VALUE).put("localOperations",JSONArray().apply{for((row,out) in store.history().filter{com.sunpride.field.sync.DomainOutbox.forForm(kind,it.first.kind)})put(JSONObject().put("kind",row.kind).put("requestId",row.requestId).put("aggregateId",row.clientVisitId).put("state",out.state).put("payload",JSONObject(row.serializedOperation).getJSONObject("payload")))})
        }}finally{store.close()}
    }
    override fun markStockRequestSeen(id:String,revision:Int) {
        val data=domainForms("truckweek",false)?:return
        if(com.sunpride.field.ui.truckstock.StockRequests.objects(data.optJSONArray("requests")).none {it.getString("id")==id&&it.getInt("revision")==revision})return
        withStore { com.sunpride.field.ui.truckstock.StockRequestNotifications.markSeen(it,"$id:$revision") }
        context.getSystemService(android.app.NotificationManager::class.java).cancel(id,373)
    }
    private fun dsrToday(device:String,signer:DeviceSigner,me:JSONObject?,failure:Exception?=null,expectedKey:String?=sessionKey()):TodayData{
        val key=sessionKey()?:return TodayData(partnerMode=true)
        if(key!=expectedKey)return TodayData(partnerMode=true)
        val ticket=if(me!=null)com.sunpride.field.sync.DomainOutbox.begin()else com.sunpride.field.sync.DomainOutbox.ticket()
        val repo=com.sunpride.field.sync.DsrRepository(context,prefs,environmentOrigin,key,device,
            {sessionKey()==key&&com.sunpride.field.sync.DomainOutbox.current(ticket)},functions.api::get,
            {path,body->functions.api.signed(path,body,signer,device)})
        fun deny(e:Exception)=e !is AuthFailure||e.kind!=AuthFailure.Kind.OFFLINE
        fun refuse(){synchronized(com.sunpride.field.sync.DomainOutbox.authorizationLock){
            if(sessionKey()!=key||!com.sunpride.field.sync.DomainOutbox.current(ticket))return@synchronized
            com.sunpride.field.sync.DomainOutbox.deny(key)
            val saved=prefs.edit().putBoolean("$key.domainDenied",true).commit()
            val held=runCatching{runBlocking{EncryptedFieldDatabase.holdExisting(context)}}.isSuccess
            if(!saved||!held)runCatching{auth.signOut()}
        }}
        if(failure!=null&&deny(failure))refuse()
        return try{repo.load(me)}catch(e:Exception){if(e is kotlinx.coroutines.CancellationException)throw e;if(deny(e))refuse();repo.load(null).copy(stale=true,warning="Sync unavailable. Held or expired assignments cannot record.")}
    }
    private fun sessionKey(): String? = vault.readSession()?.let(::sessionIndexKey)
    private fun subjectFromToken(): String {
        val me = functions.api.me()
        check(me.getJSONObject("profile").getBoolean("active"))
        return "v2:${environmentOrigin}|${me.getJSONObject("profile").getString("subject")}"
    }
    /** SP-0277: outbox health after a sync run; read from the store only when one is due (every 15 minutes). */
    private fun reportSyncHealth(result: String) {
        runCatching {
            if (!Telemetry.syncHealthDue()) return
            val s = syncStatus()
            Telemetry.syncHealth(s.queued + s.sending, s.oldestPendingAt, s.review, s.held, result)
        }
    }
    private fun offlineFailure(e: Exception) = (e is AuthFailure && e.kind == AuthFailure.Kind.OFFLINE) ||
        (e is BootstrapFailure && e.kind == BootstrapFailure.Kind.OFFLINE)
    override fun today(deviceId: String, signer: DeviceSigner, sync: Boolean): TodayData =
        today(deviceId, signer, sync, scheduleRemainder = true)

    fun today(deviceId: String, signer: DeviceSigner, sync: Boolean, scheduleRemainder: Boolean): TodayData {
        // FLD-014/171: a session ended by another path (background sync, refresh) must not read as an empty phone.
        val key = sessionKey() ?: throw sessionEnded()
        var subject = prefs.getString("$key.subject", null)
        var fingerprint = prefs.getString("$key.scope", null)
        var warning: String? = null
        var refreshPending = false
        var waiting: com.sunpride.field.sync.SyncRetry.Waiting? = null
        var failed = prefs.getBoolean("$key.failed", true)
        val terminal = prefs.getInt("$key.updateVersion", -1) == com.sunpride.field.BuildConfig.VERSION_CODE
        if(!sync&&prefs.getBoolean("$key.partner",false))return dsrToday(deviceId,signer,null,expectedKey=key)
        if (sync && !terminal) {
            com.sunpride.field.diagnostics.SafeLog.event(context, "sync_started")
            Telemetry.process("sync", "run", "started") // SP-0277: every sync run, foreground or background
            try {
                val verifiedMe=functions.api.me()
                check(verifiedMe.getJSONObject("profile").getBoolean("active"))
                // NF-4: remember the verified person's name for the visit-photo watermark (snapshots made by an
                // older server carry no name in their employee header, and a delta sync never replaces that header).
                verifiedMe.getJSONObject("profile").let { p -> prefs.edit().putString("$key.personId", p.optString("id"))
                    .putString("$key.personName", p.optString("name").takeIf { it.isNotBlank() && it != "null" }).apply() }
                // SP-0192: the office's per-person Selling switch, re-read on every verified sync (off unless the server says true).
                val sellingNow = com.sunpride.field.sell.SellingFlag.from(verifiedMe)
                // Remember that Sell was ever on for this session (now or at the last check), so only former sellers
                // look for Sell work below; people who never sold do no selling database work.
                if (sellingNow || prefs.getBoolean("$key.selling", false)) prefs.edit().putBoolean("$key.sellEverOn", true).apply()
                prefs.edit().putBoolean("$key.selling", sellingNow).apply()
                // SP-0195: the office's App mode (and, for the owner, the modes to switch between), kept for offline launches.
                prefs.edit().putString("$key.appModes", AppModes.from(verifiedMe).encode()).apply()
                if(verifiedMe.getJSONObject("profile").getString("role")=="distributor"){
                    check(prefs.edit().putBoolean("$key.partner",true).commit())
                    return dsrToday(deviceId,signer,verifiedMe,expectedKey=key)
                }
                prefs.edit().putBoolean("$key.partner",false).apply()
                val authenticated = "v2:${environmentOrigin}|${verifiedMe.getJSONObject("profile").getString("subject")}"
                val existing = storedScope()?.takeIf { !phoneForceRefresh && it.account == authenticated && it.deviceId == deviceId }
                runBlocking {
                    com.sunpride.field.sync.FieldSyncSession(authenticated, deviceId,
                        stores = { scope -> EncryptedFieldDatabase.store(context, scope) },
                        bootstrap = {
                            val page = BootstrapClient(syncTransport, signer, deviceId,
                                { fp -> EncryptedFieldDatabase.store(context, StoreScope(authenticated, deviceId, fp)) })
                                .fetch(subject = authenticated)
                            if (fingerprint != page.fingerprint) retireSuggestions()
                            subject = authenticated; fingerprint = page.fingerprint
                            prefs.edit().putString("$key.subject", subject).putString("$key.scope", fingerprint)
                                .putString("$key.device", deviceId).apply()
                            page.fingerprint
                        },
                        gateway = com.sunpride.field.sync.SignedVisitGateway(visitTransport, signer, deviceId),
                        afterSync = { scoped ->
                            val done=scoped.history().filter { com.sunpride.field.storage.WorkforceForms.isForm(it.first.kind)&&it.second.state=="done" }
                            if(done.any { scoped.visitPhotos(it.first.clientVisitId).any { p->p.photoType in com.sunpride.field.storage.WorkforceForms.PHOTO_TYPES } })
                                com.sunpride.field.evidence.EvidenceWork.enqueue(context)
                        }, onWaiting = { waiting = it }).sync(existing)
                }
                val healthScope = storedScope()
                if(healthScope!=null&&healthScope.fingerprint==verifiedMe.getJSONObject("scope").getString("fingerprint")) {
                    val ticket=com.sunpride.field.sync.DomainOutbox.ticket()
                    val scoped=EncryptedFieldDatabase.store(context,healthScope)
                    try { runBlocking { com.sunpride.field.sync.DomainOutbox.sync(scoped,healthScope,verifiedMe.getJSONObject("scope").getString("id"),
                        {sessionKey()==key&&storedScope()==healthScope&&com.sunpride.field.sync.DomainOutbox.current(ticket)},
                        {path,body->functions.api.signed(path,body,signer,deviceId)}) } } finally {scoped.close()}
                }
                // Decisions arrive in the same sync, even when Truck stock is closed.
                runCatching { domainForms("truckweek",true) }
                val health = healthScope?.let { scope ->
                    val scoped = EncryptedFieldDatabase.store(context, scope)
                    try { runBlocking { scoped.syncHealth() } } finally { scoped.close() }
                }
                failed = health != "synced"
                // SP-0192: the office switched Selling off while Sell work was still saved here. Send it once (no van
                // bundle) so the office refuses it as final instead of it waiting unseen; never fails the Field sync.
                if (!sellingNow && prefs.getBoolean("$key.sellEverOn", false)) runCatching { sendSellAfterSwitchOff() }
                if(!failed) runCatching {sapMasters(true)} // F-004: independent authorized master cursor, no parallel selling book.
                com.sunpride.field.diagnostics.SafeLog.event(context, if (failed) "sync_retry" else "sync_complete")
                prefs.edit().putBoolean("$key.failed", failed).apply()
                Telemetry.process("sync", "run", if (waiting != null) "pending" else if (failed) "failed" else "completed",
                    errorCode = waiting?.code ?: if (failed) health ?: "no_partition" else null)
                reportSyncHealth(health ?: "unknown")
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                waiting = if (com.sunpride.field.sync.SyncRetry.waitingForSignal(e))
                    com.sunpride.field.sync.SyncRetry.Waiting.SIGNAL else null
                // The account check can lose signal before VisitSync starts. Persist its unfinished
                // attempt too, so an empty outbox or an app restart cannot discard the wake-up.
                if (waiting != null && sessionKey() == key) storedScope()?.let { scope ->
                    val scoped = EncryptedFieldDatabase.store(context, scope)
                    try { runBlocking { if (scoped.syncHealth() != "held_for_review") scoped.setSyncHealth("retry_pending") } }
                    finally { scoped.close() }
                }
                com.sunpride.field.diagnostics.SafeLog.event(context, "sync_retry")
                refreshPending = com.sunpride.field.sync.SyncRefresh.pending(e)
                Telemetry.process("sync", "run", if (refreshPending || waiting != null) "pending" else "failed", errorCode = failureCode(e))
                if (!refreshPending && !offlineFailure(e)) Telemetry.error("sync", "sync_failed", e)
                reportSyncHealth(if (refreshPending) "refresh_pending" else "failed")
                // FLD-171: the server ended this session; the controller returns to sign-in with the reason.
                if (e is AuthFailure && e.kind == AuthFailure.Kind.SESSION_EXPIRED) throw e
                // FLD-014: a 401 inside sync (mapped to UNAUTHORIZED) that ended the session is the same event.
                if (!auth.isSignedIn) throw sessionEnded()
                if(prefs.getBoolean("$key.partner",false))return dsrToday(deviceId,signer,null,e,expectedKey=key)
                failed = true
                prefs.edit().putBoolean("$key.failed", true).apply()
                warning = when (e) {
                    is BootstrapFailure -> when (e.kind) {
                        BootstrapFailure.Kind.REMOVED -> "Phone removed"
                        BootstrapFailure.Kind.UPDATE_REQUIRED -> "Update required"
                        BootstrapFailure.Kind.UNAUTHORIZED -> "Sign in again"
                        BootstrapFailure.Kind.RESTART -> null // Expected control flow; saved work stays held, not failed.
                        else -> "Sync unavailable — showing saved visits"
                    }
                    else -> "Sync unavailable — showing saved visits"
                }
                if (e is BootstrapFailure && e.kind == BootstrapFailure.Kind.UNAUTHORIZED) {
                    // HTTP gateway returns 401 for failed device authorization, including revocation.
                    // Distinguish it by a fresh authenticated enrollment read when possible.
                    val revoked = runCatching { ServerDeviceApi(functions).mine(signer.publicKeyBase64)?.status }
                        .getOrNull() in setOf("revoked", "suspended")
                    if (revoked) warning = "Phone removed"
                }
                if (warning == "Update required") prefs.edit()
                    .putInt("$key.updateVersion", com.sunpride.field.BuildConfig.VERSION_CODE).apply()
                if (warning == "Phone removed") {
                    // QSR-010: confirmed revocation/suspension drops cached plan, customers and prices.
                    retireSuggestions()
                    runBlocking { EncryptedFieldDatabase.purgeExisting(context) }
                } else if (e is BootstrapFailure && e.kind == BootstrapFailure.Kind.UNAUTHORIZED) {
                    retireSuggestions()
                    runBlocking { EncryptedFieldDatabase.holdExisting(context) }
                }
            }
            observeSuggestionScope(storedScope())
        }
        // WorkManager persists this delayed retry even if Home closes. The worker owns its own
        // bounded backoff, so it must not append a new job on every unsuccessful refresh.
        if (scheduleRemainder && (refreshPending || waiting != null))
            com.sunpride.field.sync.work.SyncWork.enqueueRefresh(context)
        if (subject == null || fingerprint == null || prefs.getString("$key.device", null) != deviceId)
            return TodayData(warning = warning ?: if (terminal) "Update required" else null, updateRequired = terminal,
                refreshPending = refreshPending, sendPending = waiting != null)
        val db = EncryptedFieldDatabase.shared(context)
        val store = EncryptedFieldDatabase.store(context, StoreScope(subject, deviceId, fingerprint))
        return runBlocking {
            val day = LocalDate.now(ZoneId.of("Asia/Manila")).toString()
            val localOutlets = store.outlets()
            val outletRows = localOutlets.associate { it.id to JSONObject(it.json) }
            val outlets = outletRows.mapValues { it.value.optString("name", "Outlet") }
            val customers = store.customers().associate { it.id to JSONObject(it.json).optString("code") }
            val visits = store.todaysVisits(day).map { row -> plannedVisitDisplay(row, outletRows, customers) }
            val history = store.history()
            val decorated = visits.map { visit ->
                val own = history.filter { (intent, _) ->
                    val op = JSONObject(intent.serializedOperation)
                    val payload = op.getJSONObject("payload")
                    intent.kind == "visit.checkIn" && payload.optString("outletId") == visit.outletId &&
                        payload.optString("serviceDate") == day && payload.optString("plannedVisitId") == visit.plannedVisitId
                }.map { it.first.clientVisitId }.toSet()
                val related = history.filter { it.first.clientVisitId in own }
                val call = related.map { it.first to it.second.state }
                visit.copy(status = when {
                    VisitCallRules.closed(call) -> "Done"
                    // SP-0432: a call the office already closed stays Done.
                    VisitCallRules.started(call) && visit.status != "Done" -> "In progress"
                    else -> visit.status
                }, timeSpent = VisitCallRules.timeSpent(call),
                    callFacts = com.sunpride.field.storage.ProductiveCall.factsOf(call))
            }
            val directory = com.sunpride.field.ui.customers.CustomerDirectory.build(localOutlets, customers,
                store.plannedVisits(), store.route(), store.directoryHeaders(localOutlets),
                history.map { it.first to it.second.state }, decorated)
            val tasks = store.tasks().mapNotNull { row ->
                runCatching { JSONObject(row.json) }.getOrNull()?.let {
                    com.sunpride.field.ui.customers.CustomerTask(it.optString("kind"), it.optBoolean("required"))
                }?.takeIf { it.kind.isNotBlank() }
            }
            val held = db.rows().heldCount(subject, deviceId)
            val result = TodayData(decorated, store.status().lastSuccess,
                failed || held > 0 || !store.isLeaseValid(System.currentTimeMillis()) || history.any { it.second.state in setOf("pending", "sending") } ||
                    store.syncHealth() != "synced",
                // SP-0189: held work just counts as "Waiting to send"; no warning for the salesman.
                warning ?: if (terminal) "Update required" else null,
                terminal || warning == "Update required",
                history.count { it.second.state == com.sunpride.field.storage.OutboxState.REVIEW } + held, history.count { it.second.state == "pending" },
                outlets.map { (id, name) -> VisitDisplay(name, "Unplanned", "Reason required", id) },
                store.status(), directory, tasks,
                com.sunpride.field.ui.team.TeamRepository.offered(store.employeeRole()),
                routeCode = store.routeCode(), sales = daySales(store, day, sync),targets=targetProgress(store,day,sync),
                tomorrow = store.todaysVisits(LocalDate.parse(day).plusDays(1).toString()).map { row -> plannedVisitDisplay(row,outletRows,customers) },
                refreshPending = refreshPending, sendPending = waiting != null)
            if (scheduleRemainder && sync && waiting == null && com.sunpride.field.sync.work.SyncWork.shouldRun(result.syncStatus))
                com.sunpride.field.sync.work.SyncWork.enqueue(context)
            // AND-016: a sync may have just delivered the Start ack that photos were waiting for.
            if (sync && result.syncStatus.photosWaiting > 0 && result.syncStatus.health != "held_for_review")
                runCatching { com.sunpride.field.evidence.EvidenceWork.enqueue(context) }
            result
        }
    }
    /** F-615 signed own-person read, encrypted same-partition cache and independent report grant. */
    private suspend fun targetProgress(store:RoomFieldStore,day:String,live:Boolean):com.sunpride.catalogue.TargetProgressView {
        val grant=projectionGrant("targets",day)?:return com.sunpride.catalogue.TargetProgressView(message="Sign in and sync to see targets")
        val cache=object:com.sunpride.catalogue.TargetProgressCache {
            override fun current()=grant.current()
            override fun revoke(){if(!grant.deny())auth.signOut()}
            override fun read(day:String)=runBlocking{store.localCache("local.targets",day)}?.let{r->r.json?.let{grant.read(it)?.let{raw->raw to r.revision}}}
            override fun write(day:String,text:String,at:Long){val wrapped=checkNotNull(grant.wrap(text));runBlocking{store.putLocalCache("local.targets",day,wrapped,at,day)}}
        }
        val personId=store.employeeId()
        val fetch:(()->String)?=if(!live)null else ({
            val text=functions.query(com.sunpride.catalogue.TargetProgressCodec.PATH,JSONObject().put("serviceDate",day)).toString()
            if(JSONObject(text).getString("profileId")!=personId){cache.revoke();error("Targets belong to another verified profile")};text
        })
        return com.sunpride.catalogue.TargetProgressRepository.load(day,cache,System.currentTimeMillis(),fetch){e->e is ServerError||e is AuthFailure&&e.kind==AuthFailure.Kind.SESSION_EXPIRED}
    }
    /** Live daily sales report when syncing, else today's saved copy; the server enforces who may read it. */
    private suspend fun daySales(store: RoomFieldStore, day: String, live: Boolean): com.sunpride.field.ui.today.DaySalesView {
        val grant = projectionGrant("sales", day) ?: return com.sunpride.field.ui.today.DaySalesView(
            message = "Sign in again to see sales")
        val cache = object : com.sunpride.field.ui.today.DaySalesCache {
            override fun current() = grant.current()
            override fun revoke() { if (!grant.deny()) auth.signOut() }
            override fun read(key: String) = runBlocking { store.localCache(SALES_CACHE, key) }
                ?.let { row -> row.json?.let { grant.read(it)?.let { text -> text to row.revision } } }
            override fun write(key: String, json: String, savedAt: Long) {
                grant.wrap(json)?.let { runBlocking { store.putLocalCache(SALES_CACHE, key, it, savedAt, day) } }
            }
        }
        val profileId = store.employeeId()
        val fetch: (() -> String)? = if (!live || profileId == null) null else ({
            val value = functions.query(com.sunpride.field.ui.today.DaySalesCodec.PATH,
                com.sunpride.field.ui.today.DaySalesCodec.args(profileId, day))
            (value as? JSONObject)?.toString() ?: throw com.sunpride.field.ui.today.DaySalesWireFailure()
        })
        return com.sunpride.field.ui.today.DaySalesRepository.load(day, cache, System.currentTimeMillis(), fetch)
    }
    override fun team(directOnly: Boolean): com.sunpride.field.ui.team.TeamView {
        val scope = storedScope() ?: return com.sunpride.field.ui.team.TeamView(message = "Sync first to see your team.")
        val day = LocalDate.now(ZoneId.of("Asia/Manila")).toString()
        val store = EncryptedFieldDatabase.store(context, scope)
        try {
            val grant = projectionGrant("team", com.sunpride.field.ui.team.TeamRepository.key(day, directOnly))
                ?: return com.sunpride.field.ui.team.TeamView(message = "Sign in again to see your team.")
            val cache = object : com.sunpride.field.ui.team.TeamCache {
                override fun current() = grant.current()
            override fun revoke() { if (!grant.deny()) auth.signOut() }
                override fun read(key: String) = runBlocking { store.localCache(TEAM_CACHE, key) }
                    ?.let { row -> row.json?.let { grant.read(it)?.let { text -> text to row.revision } } }
                override fun write(key: String, json: String, savedAt: Long) {
                    grant.wrap(json)?.let { runBlocking { store.putLocalCache(TEAM_CACHE, key, it, savedAt, "$day|") } }
                }
            }
            return com.sunpride.field.ui.team.TeamRepository.load(day, directOnly, cache, System.currentTimeMillis()) {
                val value = functions.query(com.sunpride.field.ui.team.TeamCodec.PATH,
                    com.sunpride.field.ui.team.TeamCodec.args(day, directOnly))
                (value as? JSONObject)?.toString() ?: throw com.sunpride.field.ui.team.TeamWireFailure()
            }
        } finally { store.close() }
    }
    override fun suggestedOrder(outletId: String): com.sunpride.field.ui.diagnosticvisit.SuggestedOrderView {
        val repo = com.sunpride.field.ui.diagnosticvisit.SuggestedOrderRepository
        val scope = storedScope() ?: return com.sunpride.field.ui.diagnosticvisit.SuggestedOrderView(message = repo.CONNECTION)
        val day = LocalDate.now(ZoneId.of("Asia/Manila")).toString()
        observeSuggestionScope(scope)
        val store = EncryptedFieldDatabase.store(context, scope)
        try {
            val cache = com.sunpride.field.ui.diagnosticvisit.StoreSuggestedOrderCache(store, day)
            return repo.load(outletId, day, cache, System.currentTimeMillis()) {
                val value = functions.query(com.sunpride.field.ui.diagnosticvisit.SuggestedOrderCodec.PATH,
                    com.sunpride.field.ui.diagnosticvisit.SuggestedOrderCodec.args(outletId, day))
                (value as? JSONObject)?.toString() ?: throw com.sunpride.field.ui.diagnosticvisit.SuggestedOrderWireFailure()
            }
        } finally { store.close() }
    }
    /** Verified scope the suggested-order lifetime belongs to; any change (A → B, or back to A) retires it.
     * SP-0196: tracked per process like the lifetime itself, so a background sync's own backend no longer retires it
     * on its first look at the same scope (that re-keyed the open Add customer form after every sync). */
    private fun observeSuggestionScope(scope: StoreScope?) {
        if (SuggestionScope.changed(scope)) retireSuggestions()
    }
    private fun retireSuggestions() {
        com.sunpride.field.sync.DomainOutbox.retire()
        com.sunpride.field.auth.ProjectionGrant.retire()
        com.sunpride.field.ui.diagnosticvisit.SuggestedOrderRepository.retire()
    }
    private fun projectionGrant(name: String, filter: String): com.sunpride.field.auth.ProjectionGrant? {
        val key = sessionKey() ?: return null
        val scope = storedScope() ?: return null
        if (key != sessionKey()) return null
        val grants = context.getSharedPreferences("field_v2_projection_grants", Context.MODE_PRIVATE)
        return com.sunpride.field.auth.ProjectionGrant("${scope}|$key", name,
            { grants.getString(it, null) }, { k, v -> grants.edit().putString(k, v).commit() }).also { it.begin(filter) }
    }
    /** SP-0136: the signed-in person's verified account (keys their consent and work day), or null. */
    fun locationAccount(): String? = storedScope()?.account
    override val workDay: com.sunpride.field.location.WorkDayHost by lazy {
        val local = com.sunpride.field.location.LocationShare.workDay(context) { locationAccount() }
        object : com.sunpride.field.location.WorkDayHost by local {
            override fun consent(now: Long) {
                local.consent(now)
                prefs.edit().putBoolean("${sessionKey()}.location-consent-pending", true).apply()
                locationCommands()
            }
            override fun startDay(now: Long) {
                local.startDay(now)
                prefs.edit().putLong("${sessionKey()}.location-start-pending", now)
                    .remove("${sessionKey()}.location-end-pending").commit()
                locationCommands()
            }
            override fun endDay(now: Long) {
                local.endDay(now)
                prefs.edit().remove("${sessionKey()}.location-start-pending")
                    .putBoolean("${sessionKey()}.location-end-pending", true).apply()
                locationCommands()
            }
        }
    }
    private fun locationCommands() {
        kotlinx.coroutines.CoroutineScope(Dispatchers.IO).launch {
            runCatching { flushLocationCommands() }
        }
    }
    @Synchronized private fun flushLocationCommands() {
        if (prefs.getBoolean("${sessionKey()}.location-consent-pending", false)) {
            functions.api.post("/api/v1/location/consent", JSONObject().put("enabled", true))
            prefs.edit().remove("${sessionKey()}.location-consent-pending").commit()
        }
        val startedAt = prefs.getLong("${sessionKey()}.location-start-pending", 0L)
        if (startedAt > 0) {
            functions.api.post("/api/v1/location/consent", JSONObject().put("enabled", true)
                .put("startDay", true).put("startedAt", startedAt))
            prefs.edit().remove("${sessionKey()}.location-start-pending").commit()
        }
        if (prefs.getBoolean("${sessionKey()}.location-end-pending", false)) {
            functions.api.post("/api/v1/location/end-day", JSONObject())
            prefs.edit().remove("${sessionKey()}.location-end-pending").commit()
        }
    }
    /** Buffer one live-map ping in the encrypted store; false when there is no usable partition. */
    fun recordLocation(fix: com.sunpride.field.location.Fix, trigger: String, battery: Int?, now: Long): Boolean {
        val scope = storedScope() ?: return false
        val store = EncryptedFieldDatabase.store(context, scope)
        return try { runBlocking {
            val open = com.sunpride.field.location.OpenVisit.checkInRequestId(store.history().map { it.first to it.second.state })
            val visitId = com.sunpride.field.location.OpenVisit.serverId(open?.let { store.ack(it)?.entityId })
            val ping = com.sunpride.field.location.PingCodec.ping(fix, trigger, battery, visitId)
            store.addPing(ping.getString("clientPingId"), fix.time, ping.toString(), now)
        } } finally { store.close() }
    }
    /** Upload buffered pings through the signed device gateway (`/api/sync/push`, `location.record`). */
    fun uploadLocation(): com.sunpride.field.location.PingUpload {
        flushLocationCommands()
        val scope = storedScope() ?: return com.sunpride.field.location.PingUpload()
        val device = vault.deviceId?.takeIf { it == scope.deviceId } ?: return com.sunpride.field.location.PingUpload()
        val gateway = com.sunpride.field.sync.SignedVisitGateway(visitTransport, loadSigner(), device)
        val store = EncryptedFieldDatabase.store(context, scope)
        return try { runBlocking {
            com.sunpride.field.location.LocationUploader(store, device) { path, bytes -> gateway.post(path, bytes) }.run()
        } } finally { store.close() }
    }
    override val cachedDeviceId get() = vault.deviceId
    override val isSignedIn get() = auth.isSignedIn
    override fun sellingEnabled(): Boolean = signedSessionIndexKey(vault::readSession)
        ?.let { prefs.getBoolean("$it.selling", false) } == true
    override fun appModes(): AppModes {
        // These flags belong to the same protected session. Re-reading it for each flag performed
        // four hardware decryptions for one settings read on a cheap phone.
        val key = signedSessionIndexKey(vault::readSession)
        val selling = key?.let { prefs.getBoolean("$it.selling", false) } == true
        return AppModes.decode(key?.let { prefs.getString("$it.appModes", null) }, selling)
    }
    /** The choice is remembered per person on this phone, across sign-ins. */
    private fun modeChoiceKey(): String? = sessionKey()?.let { prefs.getString("$it.personId", null) }
        ?.takeIf { it.isNotBlank() }?.let { "modeChoice.$it" }
    override fun appModeChoice(): AppMode? = modeChoiceKey()?.let { AppMode.fromWire(prefs.getString(it, null)) }
    override fun saveAppModeChoice(mode: AppMode?) {
        val key = modeChoiceKey() ?: return
        prefs.edit().apply { if (mode == null) remove(key) else putString(key, mode.wire) }.apply()
    }
    private val mappingReads = java.util.concurrent.atomic.AtomicLong()
    override fun mappingSaves(): List<com.sunpride.field.ui.mapping.MappingSave> {
        val partition = storedScope() ?: return emptyList()
        val epoch = authorizationEpoch
        val request = mappingReads.incrementAndGet()
        return withStore { store ->
            com.sunpride.field.ui.mapping.MappingSaves.load(store,
                { isSignedIn && epoch == authorizationEpoch && storedScope() == partition && request == mappingReads.get() })
        }
    }
    override fun sellAccess(): com.sunpride.field.sell.auth.SellAccess =
        com.sunpride.field.sell.FieldSellAccess(environment, auth, vault, signerLoader, ::sessionKey)
    /** SP-0192: Selling is off; Sell work still saved on this phone goes to the office once (refused there as final). */
    private fun sendSellAfterSwitchOff() {
        if (runBlocking { EncryptedFieldDatabase.sellUnsent(context) } == 0) return
        val repository = com.sunpride.field.sell.data.VanRepository.forWorker(context, sellAccess(), false)
        try { runBlocking { repository.restoreSession(); repository.sendAfterSellingOff() } } finally { repository.close() }
    }
    override fun loadSigner() = signerLoader()
    override fun queueMockRefusal(outletId: String) {
        val identity=storedScope() ?: error("No verified local partition")
        val at=System.currentTimeMillis()
        withStore {store ->
            check(store.outlets().any {it.id==outletId}) {"Outlet is not in the authorized snapshot"}
            store.enqueue(com.sunpride.field.storage.MockAttempts.create(identity,outletId,at),at)
        }
        schedulePendingWork()
    }
    override fun sapMasters(refresh: Boolean): JSONObject? {
        val identity=storedScope() ?: return null
        val session= sessionKey() ?: return null
        val epoch=authorizationEpoch
        val key=com.sunpride.field.device.RequestSigner.bodyDigest("$session|${identity.account}|${identity.deviceId}|${identity.fingerprint}".toByteArray())
        val store=EncryptedFieldDatabase.store(context,identity)
        val access=com.sunpride.catalogue.SapMasterAccess(context)
        val current={session==sessionKey() && identity==storedScope() && epoch==authorizationEpoch && auth.isSignedIn && runBlocking {store.isLeaseValid(System.currentTimeMillis())}}
        val read={runBlocking {store.localCache("local.sap.masters",key)?.takeUnless {it.tombstone}?.json}}
        try {
            fun display(state:JSONObject?):JSONObject?=state?.put("authorizationExpiresAt",runBlocking {store.masterReadUntil()})
            if(!refresh)return display(access.cached(key,read,current))
            val binding=com.sunpride.catalogue.SapMasterMirror.Binding("field-android",identity.deviceId,runBlocking {store.masterScopeId()},identity.fingerprint)
            return display(access.refresh(key,binding,read,{json->runBlocking {
                check(current());store.putLocalCache("local.sap.masters",key,json,System.currentTimeMillis(),key)
            }},{request->functions.api.signed("/api/sync/pull",request,signerLoader(),identity.deviceId)},current,
                {e->e !is AuthFailure || e.kind!=AuthFailure.Kind.OFFLINE}))
        }finally{store.close()}
    }
    override fun creditControl(action:String,args:JSONObject):JSONObject {
        val before=sapMasterLifetime();check(before!=null){"Sign in and sync before checking credit"}
        val result=when(action){
            "list"->functions.api.get("/api/v1/credit/control")
            "exposure"->functions.api.get("/api/v1/credit/exposure?customerCode="+java.net.URLEncoder.encode(args.getString("customerCode"),"UTF-8")+"&outletId="+java.net.URLEncoder.encode(args.optString("outletId"),"UTF-8")+"&orderId="+java.net.URLEncoder.encode(args.getString("orderId"),"UTF-8"))
            "request"->functions.api.post("/api/v1/credit/request-override",args)
            "status"->functions.api.post("/api/v1/credit/exception/status",args)
            else->error("Unsupported credit action")
        }
        check(before==sapMasterLifetime()){"The account changed"};return result
    }
    override fun sapMasterLifetime(): String? = if(auth.isSignedIn) "${sessionKey()}|${storedScope()}|$authorizationEpoch" else null
    override fun signIn(email: String, password: String) {
        auth.signIn(email, password)
        sessionEnd.edit().remove("removed").commit()
    }
    override fun companySignIn(tokens: JSONObject) {
        auth.acceptCompanySession(tokens)
        sessionEnd.edit().remove("removed").commit()
    }
    override fun replacementCode(): JSONObject = functions.api.post("/api/v1/integrity/devices/pairing/start",
        signerLoader().let { signer -> com.sunpride.integrity.replacementPairingBody("field-android",
            JSONObject().put("keyId",com.sunpride.field.device.RequestSigner.bodyDigest(signer.publicKeySpki)).put("publicKeySpki",signer.publicKeyBase64),signer::sign) })
    override fun changePassword(current: String, next: String, confirm: String) = auth.changePassword(current, next, confirm)
    override fun signOut() {
        // SP-0136: sharing stops before anything else (the account key is still readable here).
        runCatching { workDay.signOut(System.currentTimeMillis()) }
        signOutNow()
    }
    private fun signOutNow(): Unit {
        runCatching { com.sunpride.field.ui.truckstock.StockRequestNotifications.clear(context) }
        // SP-0148: chat stops polling/sending and its saved messages, outbox and pictures go with the session.
        runCatching { com.sunpride.field.chat.FieldChat.signOut(context) }
        retireSuggestions()
        signOutTeardown(
        // QSR-010: sign-out leaves only held, encrypted unsent evidence; no cached plan, customers,
        // prices or session-keyed scope index survive for the next person on this phone.
        // Suggested-order authorization ends before the purge, which can fail (SP-0067).
        purgeCache = {
            com.sunpride.field.ui.diagnosticvisit.SuggestedOrderRepository.endSession {
                runBlocking { EncryptedFieldDatabase.purgeExisting(context) }
            }
        },
        clearIndex = {
            val cleared = context.getSharedPreferences("field_v2_projection_grants", Context.MODE_PRIVATE).edit().clear().commit()
            if (!prefs.edit().clear().commit() || !cleared) throw SessionStorageFailure()
        },
        authSignOut = { try { auth.signOut() } finally { accountCopy.wipe() } },
    )
        sessionEnd.edit().clear().commit() // a chosen sign-out is not an ended session
        passwordFlag.edit().clear().commit()
    }
    override fun unsentOnPhone(): Int = runBlocking { EncryptedFieldDatabase.unsentOnPhone(context) }
    override fun endedSessionReason(): String? =
        if (sessionEnd.contains("removed") && !auth.isSignedIn) sessionEnded().text else null
    override fun refreshEnrollment(signer: DeviceSigner): EnrollmentState {
        val state = try {
            Enrollment(ServerDeviceApi(functions), signer, vault).refresh()
        } catch (e: AuthFailure) {
            if (e.kind == AuthFailure.Kind.SESSION_EXPIRED) {
                retireSuggestions()
                runBlocking { EncryptedFieldDatabase.holdExisting(context) }
            }
            throw e
        }
        if (state !is EnrollmentState.Ready) retireSuggestions()
        if (state == EnrollmentState.Removed) runBlocking { EncryptedFieldDatabase.purgeExisting(context) }
        else if (state == EnrollmentState.Unregistered) runBlocking { EncryptedFieldDatabase.holdExisting(context) }
        return state
    }
    companion object {
        /** SP-0192: the same backend a background worker builds (no Activity, no prompt). */
        fun forWorker(context: Context): LiveFieldBackend {
            val app = context.applicationContext
            return LiveFieldBackend(AppEnvironment(com.sunpride.field.BuildConfig.SUNPRIDE_API_ORIGIN),
                com.sunpride.field.auth.SessionVaults.app(app), app) { com.sunpride.field.device.KeystoreDeviceKey.loadOrCreate(app) }
        }
    }
}

/** Non-secret key facts shown on the enrollment screen and in diagnostics. */
data class DeviceKeyInfo(val publicKey: String, val fingerprint: String, val protection: String)

/** SP-0277: the fixed code a failure is reported with (its kind or type, never its message). */
internal fun failureCode(e: Throwable): String = when (e) {
    is AuthFailure -> e.kind.name.lowercase()
    is VisitRuleFailure -> e.code.name.lowercase()
    is OrderDraftFailure -> e.code.name.lowercase()
    is BootstrapFailure -> "bootstrap_" + e.kind.name.lowercase()
    else -> e.javaClass.simpleName
}

/** SP-0277: the telemetry form id of an office form recorded through the domain outbox. */
internal fun domainForm(kind: String): String = when {
    kind == "collections.capture" -> "collection"
    kind == com.sunpride.field.remit.RemitCash.KIND -> "cash_remittance"
    kind == com.sunpride.field.ui.truckstock.TruckStock.OP -> "truck_stock_count"
    kind == "jointcall.capture" -> "work_with"
    kind.startsWith("dsr.") -> "dsr_visit"
    else -> kind.replace('.', '_')
}

class FieldController(
    private val backend: FieldBackend,
    private val scope: CoroutineScope,
    val io: CoroutineDispatcher = Dispatchers.IO,
    /** Compose state is only written here (main thread in the app; tests may pass EmptyCoroutineContext). */
    private val ui: CoroutineContext = Dispatchers.Main.immediate,
    private val now: () -> Long = System::currentTimeMillis,
    /** Let the cached screen draw before scheduling retries or starting its online refresh. */
    private val awaitCachedFrame: suspend () -> Unit = {},
    private val onKeyLoaded: (DeviceKeyInfo) -> Unit = {}
) {
    var state by mutableStateOf<EnrollmentState>(EnrollmentState.SignedOut); private set
    /** SP-0186: the full Set a new password screen shows (before Today/any sync) while this is true. */
    var mustChangePassword by mutableStateOf(false); private set
    /** SP-0186: the temporary password just typed, kept in memory only to prefill the screen; never saved. */
    var temporaryPassword: String? = null; private set
    init {
        backend.setPasswordChangeListener { scope.launch(ui) { if (state != EnrollmentState.SignedOut) requirePasswordChange() } }
    }
    fun dispose() { backend.setPasswordChangeListener(null) }
    private fun requirePasswordChange() {
        syncing = false
        if (!mustChangePassword) ++sessionGeneration // retire in-flight Today/sync reads
        mustChangePassword = true
        clearAccount()
        busy = false; syncMessage = null
        today = TodayData(); selling = false; sellsNow = false; appModes = AppModes(AppMode.VISITS); modeChoice = null; modeChoiceConfirmed = false; mappingSaves = emptyList(); retireSuggestedOrder()
        resetPasswordForm()
    }
    var busy by mutableStateOf(false); private set
    var error by mutableStateOf<String?>(null); private set
    /** FLD-014/E2E-004: unsent work kept on this phone, shown on Sign in / Phone removed after the office removed it. */
    var unsentOnPhone by mutableStateOf(0); private set
    private fun countUnsent() = scope.launch(ui) {
        unsentOnPhone = runCatching { withContext(io) { backend.unsentOnPhone() } }.getOrDefault(0)
    }
    var accountProfile by mutableStateOf<AccountProfile?>(null); private set
    var accountLoading by mutableStateOf(false); private set
    var accountMessage by mutableStateOf<String?>(null); private set
    private var accountRequest = 0L
    private fun clearAccount() {
        ++accountRequest
        accountProfile = null; accountLoading = false; accountMessage = null
    }
    fun loadAccount() = scope.launch(ui) {
        if (state == EnrollmentState.SignedOut || mustChangePassword) return@launch
        val request = ++accountRequest
        val generation = sessionGeneration
        accountLoading = true; accountMessage = null
        try {
            val saved = withContext(io) { backend.cachedAccountProfile() }
            if (request != accountRequest || generation != sessionGeneration) return@launch
            accountProfile = saved
            // Show this sign-in's saved name/email while the online check runs, not after its timeout.
            val value = withContext(io) { backend.accountProfile() }
            if (request == accountRequest && generation == sessionGeneration) {
                accountProfile = value
                if (value == null) accountMessage = "Connect to load your account details."
            }
        } catch (e: kotlinx.coroutines.CancellationException) { throw e }
        catch (e: Exception) {
            if (request == accountRequest && generation == sessionGeneration) {
                accountProfile = null
                if (e is AuthFailure && e.kind == AuthFailure.Kind.SESSION_EXPIRED) sessionEnded(e)
                else if (e is AuthFailure && e.kind == AuthFailure.Kind.PASSWORD_CHANGE_REQUIRED) requirePasswordChange()
                else accountMessage = "Account didn't load. Tap Try again."
            }
        } finally { if (request == accountRequest) accountLoading = false }
    }
    var key by mutableStateOf<DeviceKeyInfo?>(null); private set
    var today by mutableStateOf(TodayData()); private set
    /** SP-0198: every manual sync has visible progress and a result, including unchanged data and failures. */
    var syncMessage by mutableStateOf<String?>(null); private set
    /** SP-0192: the office switched Selling on for this person: the Sell tab shows. Re-read after every Today load. */
    var selling by mutableStateOf(false); private set
    /** SP-0195: the office's App mode for this person (and, for the owner, the modes to switch between). */
    var appModes by mutableStateOf(AppModes(AppMode.VISITS)); private set
    /** Last chosen enabled mode, kept per person on this phone. */
    var modeChoice by mutableStateOf<AppMode?>(null); private set
    private var sellsNow = false
    /** SP-0228, loosened (jc): every salesman sees More > Remit cash, Selling on or not; the server decides. */
    val canRemitCash: Boolean get() = true
    private var modeChoiceVersion = 0L
    private var modeChoiceConfirmed by mutableStateOf(false)
    /** SP-0195: the mode the phone shows: its tabs, its Home, and whether any Sell work runs. */
    val appMode: AppMode get() = appModes.effective(modeChoice, sellsNow)
    /** Sign-in offers the remembered choice; removed choices ask again. Single-mode people continue unchanged. */
    val needsModeChoice: Boolean get() = appModes.canSwitch && (!modeChoiceConfirmed || modeChoice !in appModes.modes)
    /** More > Switch mode. No work is deleted; SharedPreferences applies disk writes asynchronously. */
    fun switchMode(mode: AppMode) {
        if (state !is EnrollmentState.Ready || mode !in appModes.modes) return
        ++modeChoiceVersion
        modeChoiceConfirmed = true
        modeChoice = mode
        selling = sellsNow && appMode == AppMode.SELLING
        runCatching { backend.saveAppModeChoice(mode) }
    }
    /** SP-0195: Add customer saves on this phone for the Customer mapping Home (re-read after a save or a sync). */
    var mappingSaves by mutableStateOf<List<com.sunpride.field.ui.mapping.MappingSave>>(emptyList()); private set
    private var mappingRefreshVersion = 0L
    fun refreshMappingSaves() = scope.launch(ui) {
        if (state !is EnrollmentState.Ready) return@launch
        val version = ++mappingRefreshVersion
        val generation = sessionGeneration
        val epoch = backend.authorizationEpoch
        val got = try { withContext(io) { backend.mappingSaves() } }
        catch (e: kotlinx.coroutines.CancellationException) { throw e }
        catch (_: Exception) { return@launch }
        if (state is EnrollmentState.Ready && generation == sessionGeneration && epoch == backend.authorizationEpoch && version == mappingRefreshVersion)
            mappingSaves = got
        if (mappingDecisionRefresh?.isActive != true) mappingDecisionRefresh = scope.launch(ui) {
            val changed = try { withContext(io) { backend.refreshCustomerDecisions() } }
            catch (e: kotlinx.coroutines.CancellationException) { throw e }
            catch (_: Exception) { false }
            if (changed && generation == sessionGeneration && state is EnrollmentState.Ready && epoch == backend.authorizationEpoch) {
                val updatedVersion = ++mappingRefreshVersion
                val updated = try { withContext(io) { backend.mappingSaves() } }
                catch (e: kotlinx.coroutines.CancellationException) { throw e }
                catch (_: Exception) { null }
                if (updated != null && generation == sessionGeneration && state is EnrollmentState.Ready &&
                    epoch == backend.authorizationEpoch && updatedVersion == mappingRefreshVersion)
                    mappingSaves = updated
            }
        }
    }
    private var mappingDecisionRefresh: kotlinx.coroutines.Job? = null
    /** SP-0192: the Field session lent to the Sell area (only asked for while [selling]). */
    fun sellAccess(): com.sunpride.field.sell.auth.SellAccess? = backend.sellAccess()
    /** SP-0192: the Sell area's own send, run by Sync now after the field sync (set by the Sell area while it is open). */
    @Volatile var sellSync: (suspend () -> Unit)? = null
    var workforceOpen by mutableStateOf(false); private set
    private var workforceData by mutableStateOf(com.sunpride.field.storage.WorkforceView())
    // Snapshot state, and read BEFORE the guard: a short-circuited read would leave the screen
    // unsubscribed, so a later load (offline cold start included) would never recompose it.
    private var workforceEpoch by mutableStateOf(Long.MIN_VALUE)
    val workforceLifetime: Long get()=backend.authorizationEpoch
    val workforce: com.sunpride.field.storage.WorkforceView get() {
        val data=workforceData;val loadedIn=workforceEpoch
        return if(state is EnrollmentState.Ready && loadedIn==backend.authorizationEpoch)data else com.sunpride.field.storage.WorkforceView()
    }
    private var workforceLoading=false
    fun openWorkforce() {workforceOpen=true;error=null;reloadWorkforce()}
    fun reloadWorkforce()=scope.launch(ui) {
        if(workforceLoading)return@launch
        workforceLoading=true
        try {
            val epoch=backend.authorizationEpoch
            val data=withContext(io) { backend.workforceView() }
            if(state is EnrollmentState.Ready && epoch==backend.authorizationEpoch) {workforceData=data;workforceEpoch=epoch}
        } catch(e: kotlinx.coroutines.CancellationException) {throw e}
        catch(_: Exception) {workforceData=com.sunpride.field.storage.WorkforceView();error="Field forms need a refresh or office configuration."}
        finally {workforceLoading=false}
    }
    fun closeWorkforce() { workforceOpen=false;error=null }
    fun saveWorkforce(kind: String,name: String,answers: Map<String,String>,geo: JSONObject?,jpeg: ByteArray?,photoAt: Long,onSaved: () -> Unit)=scope.launch(ui) {
        if(busy)return@launch
        busy=true;error=null
        val epoch=backend.authorizationEpoch
        try {
            withContext(io) { backend.queueWorkforce(kind,name,answers,geo,jpeg,photoAt) }
            Telemetry.formSubmit("attendance", "success"); Telemetry.process("attendance", kind, "completed")
            if(state !is EnrollmentState.Ready || epoch!=backend.authorizationEpoch)return@launch
            workforceData=withContext(io) { backend.workforceView() };workforceEpoch=epoch
            onSaved();loadToday(sync=false)
        } catch(e: kotlinx.coroutines.CancellationException) {throw e}
        catch(e: Exception) {error="Could not save. Check required fields, a recent photo and location, then try again."
            Telemetry.formSubmit("attendance", "error"); Telemetry.process("attendance", kind, "failed", errorCode = failureCode(e))}
        finally {busy=false}
    }
    var diagnostic by mutableStateOf<VisitDisplay?>(null); private set
    var diagnosticRows by mutableStateOf<List<Pair<com.sunpride.field.storage.IntentRow, String>>>(emptyList()); private set
    var refusalCodes by mutableStateOf<Map<String, String>>(emptyMap()); private set
    var diagnosticError by mutableStateOf<String?>(null); private set
    var retailCall by mutableStateOf<com.sunpride.retail.RetailCall?>(null); private set
    val retailSaved: Boolean get() = diagnostic?.let { v -> relatedCall(v).firstOrNull { it.first.kind=="visit.checkIn" }?.first?.clientVisitId }?.let { com.sunpride.field.storage.RetailQueueRules.saved(it,diagnosticRows) } ?: false
    var diagnosticCallSheet by mutableStateOf<CallSheet?>(null); private set
    var diagnosticOrderTerms by mutableStateOf<OrderTerms?>(null); private set
    var callSheetOpen by mutableStateOf(false); private set
    /** Order drafts that belong to this visit's calls (local only, SP-0061). */
    var visitOrderDrafts by mutableStateOf<List<OrderDraft>>(emptyList()); private set
    var orderOpen by mutableStateOf(false); private set
    /** Draft being edited; null while composing a new one (set after its first save). */
    var orderDraftId by mutableStateOf<String?>(null); private set
    val openOrderDraft: OrderDraft? get() = orderDraftId?.let { id -> visitOrderDrafts.firstOrNull { it.draftId == id } }
    /** Merchandiser calls are execution-only: they never prepare, send or require an order (or a no-order reason). */
    val executionOnlyCall: Boolean get() = com.sunpride.callflow.CallFlowEngine.executionOnly(diagnosticFlow)
    fun saveRetail(answers: List<com.sunpride.retail.ShelfAnswer>, proposed: Map<String,Long>) = scope.launch(ui) {
        // Merchandiser: the availability check is saved, but no order draft is prepared (it could never be sent).
        val quantities = if (executionOnlyCall) proposed.mapValues { 0L } else proposed
        val visit=diagnostic ?: return@launch
        val call=retailCall ?: return@launch
        if(busy)return@launch
        busy=true;diagnosticError=null
        try {
            refreshDiagnostic()
            val start=openCheckIn(visit) ?: error("Start the call first")
            val previous=continuingCall(visit).lastOrNull()?.first?.requestId ?: start.requestId
            val saved=withContext(io) {backend.saveRetail(call,start.clientVisitId,start.requestId,previous,answers,quantities)}
            refreshDiagnostic()
            if(saved!=null){orderDraftId=saved.draftId;orderOpen=true}
        }catch(e:kotlinx.coroutines.CancellationException){throw e}
        catch(_:Exception){diagnosticError="Could not save availability or prepare the order. Check every MSL line and use whole selling quantities."}
        finally{busy=false}
    }
    fun openCallSheet() = scope.launch(ui) {
        callSheetOpen = true; diagnosticError = null; endReview = null
        diagnosticCallSheet?.outletId?.let { loadSuggestedOrder(it) }
    }
    /** ANA-010 suggested order for the open call sheet; only ever fills local Order fields. */
    var suggestedOrder by mutableStateOf(com.sunpride.field.ui.diagnosticvisit.SuggestedOrderView()); private set
    private var suggestedOrderFor: String? = null
    /** Bumped by every load, close, sign-out and lifetime change: only the newest request may publish its answer. */
    private var suggestedOrderRequest = 0L
    /** Authorization epoch the shown (or loading) suggestion belongs to. */
    private var suggestedOrderEpoch: Long? = null
    fun loadSuggestedOrder(outletId: String) = scope.launch(ui) {
        if (state !is EnrollmentState.Ready || (suggestedOrder.loading && suggestedOrderFor == outletId)) return@launch
        val request = ++suggestedOrderRequest
        val epoch = backend.authorizationEpoch
        suggestedOrderFor = outletId; suggestedOrderEpoch = epoch
        suggestedOrder = com.sunpride.field.ui.diagnosticvisit.SuggestedOrderView(loading = true,
            message = com.sunpride.field.ui.diagnosticvisit.SuggestedOrderRepository.LOADING)
        val result = try { withContext(io) { backend.suggestedOrder(outletId) } }
            catch (e: kotlinx.coroutines.CancellationException) { throw e }
            catch (_: Exception) { com.sunpride.field.ui.diagnosticvisit.SuggestedOrderView(
                message = com.sunpride.field.ui.diagnosticvisit.SuggestedOrderRepository.CONNECTION) }
        // A newer request (same or another store), a closed sheet or sign-out overtook this one: drop it.
        // Matching the store alone is not enough — A → B → A would let the first A answer undo a newer refusal.
        // Nor is an equal scope: the answer must come from the same, still-current authorization lifetime.
        if (request != suggestedOrderRequest) return@launch
        if (state is EnrollmentState.Ready && backend.authorizationEpoch == epoch) suggestedOrder = result
        else retireSuggestedOrder()
    }
    /** Scope, session or enrollment changed: drop the shown suggestion and any answer still in flight. */
    private fun retireSuggestedOrder() {
        suggestedOrderRequest++
        suggestedOrder = com.sunpride.field.ui.diagnosticvisit.SuggestedOrderView()
        suggestedOrderFor = null; suggestedOrderEpoch = null
    }
    private fun checkSuggestedOrderLifetime() {
        val epoch = suggestedOrderEpoch ?: return
        if (state !is EnrollmentState.Ready || backend.authorizationEpoch != epoch) retireSuggestedOrder()
    }
    fun closeCallSheet() = scope.launch(ui) {
        callSheetOpen = false; diagnosticError = null
        runCatching { backend.abandonSuggestedOrders() }
        retireSuggestedOrder()
    }
    /** AND-013: downloaded activity-form rules, the open form, and an unplanned visit's chosen purposes. */
    var diagnosticRules by mutableStateOf<List<com.sunpride.field.storage.ActivityRule>>(emptyList()); private set
    var activityForm by mutableStateOf<String?>(null); private set
    var selectedIntents by mutableStateOf<List<String>>(emptyList()); private set
    fun openActivityForm(kind: String) = scope.launch(ui) { activityForm = kind; diagnosticError = null; endReview = null }
    /** AND-016: configured photo types, the open visit's saved photos, and the camera screen. */
    var diagnosticPhotoTypes by mutableStateOf<List<com.sunpride.field.storage.PhotoType>>(emptyList()); private set
    var diagnosticPhotos by mutableStateOf<List<com.sunpride.field.storage.VisitPhoto>>(emptyList()); private set
    var photoCaptureOpen by mutableStateOf(false); private set
    fun openPhotoCapture() = scope.launch(ui) {
        val visit = diagnostic ?: return@launch
        diagnosticError = null; diagnosticFailure = null; endReview = null
        val checkin = openCheckIn(visit)
        when {
            checkin == null -> { diagnosticFailure = VisitRuleFailure.Code.CALL_NOT_OPEN; diagnosticError = VisitRuleFailure.Code.CALL_NOT_OPEN.text }
            VisitCallRules.closed(relatedCall(visit)) -> {
                diagnosticFailure = VisitRuleFailure.Code.ALREADY_ENDED; diagnosticError = VisitRuleFailure.Code.ALREADY_ENDED.text }
            else -> photoCaptureOpen = true
        }
    }
    fun closePhotoCapture() = scope.launch(ui) { photoCaptureOpen = false; diagnosticError = null }
    /** Types this phone offers: the downloaded list, or the provisional defaults. */
    fun photoTypeChoices(): List<com.sunpride.field.storage.PhotoType> =
        com.sunpride.field.storage.EvidencePhotos.offered(diagnosticPhotoTypes)
    /** Save one captured JPEG for the open call. Never needs a network; upload follows on its own. */
    fun savePhoto(photoType: String, jpeg: ByteArray, capturedAt: Long, onSaved: () -> Unit = {}) = scope.launch(ui) {
        val visit = diagnostic ?: return@launch
        if (busy) return@launch
        busy = true; diagnosticError = null; diagnosticFailure = null
        try {
            refreshDiagnostic()
            if (photoTypeChoices().none { it.code == photoType }) throw IllegalArgumentException("type")
            val checkin = openCheckIn(visit) ?: throw VisitRuleFailure(VisitRuleFailure.Code.CALL_NOT_OPEN)
            if (VisitCallRules.closed(relatedCall(visit)))
                throw VisitRuleFailure(VisitRuleFailure.Code.ALREADY_ENDED)
            withContext(io) { backend.savePhoto(checkin.clientVisitId, checkin.requestId, visit.outletId, photoType, jpeg, capturedAt) }
            Telemetry.process("photo_upload", "capture", "completed", ref = checkin.clientVisitId)
            photoCaptureOpen = false
            onSaved()
            refreshDiagnostic(); loadToday(sync = false)
        } catch (e: VisitRuleFailure) { diagnosticFailure = e.code; diagnosticError = e.code.text }
        catch (e: kotlinx.coroutines.CancellationException) { throw e }
        catch (e: Exception) {
            Telemetry.process("photo_upload", "capture", "failed", errorCode = failureCode(e))
            com.sunpride.field.diagnostics.SafeLog.failure(null, "photo_save_failed", e)
            diagnosticError = com.sunpride.field.storage.PhotoFailureText.of(e)
        }
        finally { busy = false }
    }
    fun closeActivityForm() = scope.launch(ui) { activityForm = null; diagnosticError = null }
    fun toggleIntent(intent: String) = scope.launch(ui) {
        if (intent !in com.sunpride.field.storage.ActivityRules.INTENTS) return@launch
        selectedIntents = if (intent in selectedIntents) selectedIntents - intent
            else com.sunpride.field.storage.ActivityRules.INTENTS.filter { it in selectedIntents || it == intent }
    }
    /** SP-0060: review step of the open draft, and its locally checked rules. */
    var orderReview by mutableStateOf(false); private set
    var orderChecks by mutableStateOf<List<com.sunpride.field.orders.OrderCheck>>(emptyList()); private set
    /** A sent order opens straight to its read-only review/status. */
    fun openOrder(draftId: String? = null) = scope.launch(ui) {
        orderOpen = true; orderDraftId = draftId; diagnosticError = null; endReview = null
        orderReview = draftId != null && visitOrderDrafts.firstOrNull { it.draftId == draftId }?.submittedRequestId != null
        if (orderReview) loadOrderChecks()
    }
    fun closeOrder() = scope.launch(ui) {
        orderOpen = false; orderDraftId = null; orderReview = false; orderChecks = emptyList(); diagnosticError = null
    }
    fun openOrderReview() = scope.launch(ui) {
        if (orderDraftId == null) return@launch
        orderReview = true; diagnosticError = null; loadOrderChecks()
    }
    fun closeOrderReview() = scope.launch(ui) {
        orderReview = false; orderChecks = emptyList(); diagnosticError = null
        // A sent order has no editor to go back to.
        if (openOrderDraft?.submittedRequestId != null) { orderOpen = false; orderDraftId = null }
    }
    private suspend fun loadOrderChecks() {
        val id = orderDraftId ?: return
        orderChecks = runCatching { withContext(io) { backend.orderChecks(id) } }.getOrDefault(emptyList())
    }
    /** What the person sees about a draft's journey to the office (outbox state). */
    fun orderStatus(draft: OrderDraft) = com.sunpride.field.orders.OrderSubmission.status(draft, diagnosticRows, orderDecisions())
    /** E2E-018: the office's decisions on this seller's phone orders, from the last synced sales report. */
    private fun orderDecisions() = today.sales.sales?.orderDecisions.orEmpty()
    /** Why the office refused this order or needs to review its setup. */
    fun orderRejectionReason(draft: OrderDraft): String? =
        orderDecisions()[draft.draftId]?.takeIf { it.status in setOf("rejected", "voided", "office_review") }?.reason
    /** Submit the reviewed draft: queue its order request behind the call's latest request. */
    fun submitOrder() = scope.launch(ui) {
        val visit = diagnostic ?: return@launch
        val id = orderDraftId ?: return@launch
        if (busy) return@launch
        busy = true; diagnosticError = null
        try {
            refreshDiagnostic() // Re-read before enforcing, never trust a stale screen projection.
            val draft = visitOrderDrafts.firstOrNull { it.draftId == id } ?: throw OrderDraftFailure(OrderDraftFailure.Code.CALL_NOT_OPEN)
            if (draft.submittedRequestId != null) throw OrderDraftFailure(OrderDraftFailure.Code.SUBMITTED)
            val related = continuingCall(visit).filter { it.first.clientVisitId == draft.clientVisitId }
            if (related.any { it.first.kind == "visit.checkOut" }) throw OrderDraftFailure(OrderDraftFailure.Code.CALL_ENDED)
            val previous = related.lastOrNull()?.first?.requestId ?: throw OrderDraftFailure(OrderDraftFailure.Code.CALL_NOT_OPEN)
            withContext(io) { backend.submitOrderDraft(id, previous) }
            Telemetry.process("order", "submit", "completed", ref = id)
            refreshDiagnostic(); loadToday(sync = false)
        } catch (e: OrderDraftFailure) { diagnosticError = e.code.text; Telemetry.process("order", "submit", "failed", ref = id, errorCode = failureCode(e)) }
        catch (e: kotlinx.coroutines.CancellationException) { throw e }
        catch (e: Exception) { diagnosticError = "Could not send the order. Check the lines and try again."
            Telemetry.process("order", "submit", "failed", ref = id, errorCode = failureCode(e)) }
        finally {
            busy = false
            if (diagnostic == visit) loadOrderChecks()
        }
    }
    /** FLD-084: set when this visit's Start or End was refused outside the radius; shows the approval request. */
    var outsideRadius by mutableStateOf(false); private set
    fun openDiagnostic(visit: VisitDisplay) = scope.launch(ui) {
        diagnostic = visit; diagnosticError = null; diagnosticFailure = null; outsideRadius = false
        callSheetOpen = false; diagnosticCallSheet = null; diagnosticOrderTerms = null; activityForm = null; selectedIntents = emptyList()
        orderOpen = false; orderDraftId = null; visitOrderDrafts = emptyList(); orderReview = false; orderChecks = emptyList()
        endReview = null; photoCaptureOpen = false; diagnosticPhotos = emptyList(); officeVisit = null
        refreshDiagnostic()
        checkOfficeVisit(visit)
    }
    private var officeVisit by mutableStateOf<OfficeOpenVisit?>(null)
    /** SP-0434: the open visit this phone never started (new phone or new sign-in), so it can be ended from here. */
    fun openElsewhere(): OfficeOpenVisit? = officeVisit?.takeUnless { office -> diagnosticRows.any {
        it.first.clientVisitId == office.clientVisitId && VisitCallRules.started(listOf(it)) } }
    private suspend fun checkOfficeVisit(visit: VisitDisplay) {
        officeVisit = null
        if (VisitCallRules.started(relatedCall(visit)) || openCall()?.first?.onThisPhone == true) return
        val generation = sessionGeneration
        try {
            val found = withContext(io) { backend.officeOpenVisit() }
            if (generation != sessionGeneration) return
            officeVisit = found
            // Already closed in the office but still open in this phone's copy of the day.
            if (found == null && openCall() != null) reloadOfficeDay()
        } catch (e: kotlinx.coroutines.CancellationException) { throw e }
        catch (_: Exception) { } // Offline: the saved day's own notice stays.
    }
    private suspend fun reloadOfficeDay() {
        withContext(io) { backend.refreshFromOffice() }
        loadToday(sync = false)
        diagnostic = diagnostic?.let { open -> today.visits.firstOrNull {
            it.outletId == open.outletId && it.plannedVisitId == open.plannedVisitId } ?: open }
        refreshDiagnostic()
    }
    fun endElsewhere() = scope.launch(ui) {
        val target = openElsewhere() ?: return@launch
        if (busy) return@launch
        busy = true; diagnosticError = null
        try {
            withContext(io) { backend.endOfficeVisit(target.id) }
            officeVisit = null
            reloadOfficeDay()
        } catch (e: kotlinx.coroutines.CancellationException) { throw e }
        catch (_: Exception) { diagnosticError = "Could not end that visit. Check the internet and try again." }
        finally { busy = false }
    }
    var diagnosticFailure by mutableStateOf<VisitRuleFailure.Code?>(null); private set
    fun closeDiagnostic() = scope.launch(ui) {
        Telemetry.formLeft("visit") // SP-0277: anything typed on the visit screen and not saved is left behind
        diagnostic = null; diagnosticError = null; diagnosticFailure = null; outsideRadius = false; callSheetOpen = false; diagnosticCallSheet = null; diagnosticOrderTerms = null
        activityForm = null; selectedIntents = emptyList(); endReview = null
        orderOpen = false; orderDraftId = null; visitOrderDrafts = emptyList(); orderReview = false; orderChecks = emptyList()
        photoCaptureOpen = false; diagnosticPhotos = emptyList()
    }
    /** AND-017: the End confirmation (what will be recorded) while the person decides; null otherwise. */
    var endReview by mutableStateOf<com.sunpride.field.storage.EndReview?>(null); private set
    /** Re-read the call and show what End will record; the same rules End enforces refuse it here first. */
    fun reviewEnd(outcome: String?, reasonCode: String?, zeroSaleReason: String? = null) = scope.launch(ui) {
        val visit = diagnostic ?: return@launch
        if (busy) return@launch
        busy = true; diagnosticError = null; diagnosticFailure = null; endReview = null
        try {
            refreshDiagnostic()
            val checkin = openCheckIn(visit) ?: throw VisitRuleFailure(VisitRuleFailure.Code.CALL_NOT_OPEN)
            if (retailCall != null && !retailSaved) throw com.sunpride.field.storage.RetailChecklistUnsaved()
            // FLD-105: say so up front (the screen scrolls to the choices), not after Confirm end silently stalls.
            if (com.sunpride.field.storage.ConfiguredFieldCalls.needsNoOrderReason(diagnosticFlow, diagnosticRows, checkin.clientVisitId, zeroSaleReason))
                throw com.sunpride.callflow.CallFlowRefused(com.sunpride.callflow.CallFlowEngine.NO_ORDER_REASON)
            endReview = com.sunpride.field.storage.VisitCompletion.review(checkin.clientVisitId, outcome,
                reasonCode?.trim(), diagnosticRules, diagnosticRows, diagnosticCallSheet, now())
        } catch (e: VisitRuleFailure) { diagnosticFailure = e.code; diagnosticError = e.code.text }
        catch (e: kotlinx.coroutines.CancellationException) { throw e }
        catch (e: com.sunpride.callflow.CallFlowRefused) { diagnosticError = e.message }
        catch (e: com.sunpride.field.storage.RetailChecklistUnsaved) { diagnosticError = e.message }
        // Only a truly unexpected failure (storage, decode) keeps the generic text.
        catch (_: Exception) { diagnosticError = END_CHECK_GENERIC }
        finally { busy = false }
    }
    fun cancelEnd() = scope.launch(ui) { endReview = null
        // A changed choice clears a refusal it answers (no stale "Record the call outcome" under a chosen outcome).
        if (diagnosticError == com.sunpride.callflow.CallFlowEngine.NO_ORDER_REASON ||
            diagnosticFailure in setOf(VisitRuleFailure.Code.OUTCOME_REQUIRED, VisitRuleFailure.Code.REASON_REQUIRED)) {
            diagnosticError = null; diagnosticFailure = null
        } }
    /** The call's final, immutable result once its End is queued. */
    fun visitResult(visit: VisitDisplay): com.sunpride.field.storage.VisitResult? = openCheckIn(visit)?.let {
        com.sunpride.field.storage.VisitCompletion.result(it.clientVisitId, diagnosticRules, diagnosticRows,
            diagnosticCallSheet)
    }
    private fun openCheckIn(visit: VisitDisplay) = relatedCall(visit).lastOrNull { (row, state) ->
        row.kind == "visit.checkIn" && !com.sunpride.field.storage.OutboxState.refused(state)
    }?.first
    /** The visit's purposes: from its own Start once started, else the plan, else the person's choice. */
    fun visitIntents(visit: VisitDisplay): List<String> = openCheckIn(visit)?.let {
        com.sunpride.field.storage.ActivityRules.intentsOf(it.clientVisitId, diagnosticRows)
    } ?: if (visit.plannedVisitId != null) visit.intents else selectedIntents
    /** The activity checklist for the open visit, from backend rules. */
    fun activityChecklist(visit: VisitDisplay): List<com.sunpride.field.storage.ActivityRequirement> {
        val recorded = openCheckIn(visit)?.let {
            com.sunpride.field.storage.ActivityRules.recordedKinds(it.clientVisitId, diagnosticRows)
        } ?: emptySet()
        val sheet = diagnosticCallSheet
        val legacy = com.sunpride.field.storage.ActivityRules.checklist(diagnosticRules, visitIntents(visit), recorded) {
            com.sunpride.field.storage.ActivityRules.capturable(it, sheet)
        }
        return com.sunpride.field.storage.ConfiguredFieldCalls.retailActivityChecklist(diagnosticFlow, legacy, recorded) {
            com.sunpride.field.storage.ActivityRules.capturable(it, sheet)
        }
    }
    private fun serviceDay() = java.time.Instant.ofEpochMilli(now()).atZone(ZoneId.of("Asia/Manila")).toLocalDate().toString()
    private fun plans() = today.visits.mapIndexed { index, visit ->
        val json = JSONObject().put("outletId", visit.outletId)
        visit.sequence?.let { json.put("sequence", it) }
        visit.serverExecution?.let { json.put("serverExecution", JSONObject(it)) }
        SnapshotItem(visit.plannedVisitId ?: "", json.toString(), serviceDay(), visit.listPosition ?: index)
    }
    fun relatedCall(visit: VisitDisplay) = VisitCallRules.related(visit.plannedVisitId, visit.outletId, serviceDay(), diagnosticRows)
    /** A refused attempt stays in history, but cannot close a call or become a retry dependency (SP-0410). */
    private fun continuingCall(visit: VisitDisplay) = relatedCall(visit).filterNot { com.sunpride.field.storage.OutboxState.refused(it.second) }
    fun startFailure(visit: VisitDisplay) = VisitCallRules.startFailure(visit.plannedVisitId, visit.outletId,
        serviceDay(), plans(), diagnosticRows)
    /** SP-0408: the open visit the office tracks as a call (it has a downloaded call setup), read from the phone's
     * store. While it is open the office refuses a Truck selling Start visit. */
    suspend fun openTrackedVisit(): VisitDisplay? {
        val rows = withContext(io) { backend.visitStates() }
        val (call, visit) = openCall(rows) ?: return null
        val tracked = VisitCallRules.related(call.plannedVisitId, call.outletId, serviceDay(), rows)
            .any { com.sunpride.field.storage.ConfiguredFieldCalls.config(rows, it.first.clientVisitId) != null } ||
            !call.onThisPhone && withContext(io) { backend.callFlow(call.outletId) } != null
        return visit.takeIf { tracked }
    }
    /** SP-0432: the visit that blocks Start, as a row that can be opened with its store's name. */
    fun openCall(rows: List<Pair<com.sunpride.field.storage.IntentRow, String>> = diagnosticRows):
        Pair<com.sunpride.field.storage.OpenCall, VisitDisplay>? {
        val call = VisitCallRules.openCall(serviceDay(), plans(), rows) ?: return null
        val planned = today.visits.firstOrNull { it.plannedVisitId == call.plannedVisitId && it.outletId == call.outletId }
        if (call.plannedVisitId != null && planned != null) return call to planned
        val name = (today.visits + today.unplannedOutlets).firstOrNull { it.outletId == call.outletId }?.outlet
            ?: "a store no longer on your list"
        return call to VisitDisplay(name, if (call.plannedVisitId == null) "Unplanned" else "Planned",
            "In progress", call.outletId, call.plannedVisitId)
    }
    fun endedElsewhere(visit: VisitDisplay) = VisitCallRules.endedElsewhere(visit.plannedVisitId, plans(), diagnosticRows)
    fun recordCollection(amount: String, method: String, reference: String) = scope.launch(ui) {
        val visit = diagnostic ?: return@launch
        if (busy) return@launch
        busy = true; diagnosticError = null
        try {
            refreshDiagnostic()
            val rows = relatedCall(visit)
            val start = rows.firstOrNull { it.first.kind == "visit.checkIn" }?.first ?: error("Start the visit first")
            val previous = rows.lastOrNull { !com.sunpride.field.storage.OutboxState.refused(it.second) }?.first ?: start
            val minor = CollectorDraft.minor(amount)
            withContext(io) { backend.queueCollection(start.clientVisitId, start.requestId, previous.requestId, minor, method, reference) }
            Telemetry.formSubmit("visit", "success"); Telemetry.process("collection", "record", "completed", ref = start.clientVisitId)
            refreshDiagnostic()
        } catch (e: kotlinx.coroutines.CancellationException) { throw e }
        catch (e: Exception) { diagnosticError = e.message ?: "Could not save the collection. Your entries are still here."
            Telemetry.formSubmit("visit", if (e is IllegalArgumentException) "validation_failed" else "error")
            Telemetry.process("collection", "record", "failed", errorCode = failureCode(e)) }
        finally { busy = false }
    }
    fun requestCallGeofence(reason: String, started: Boolean) = scope.launch(ui) {
        val visit=diagnostic ?: return@launch
        if (busy) return@launch
        busy=true
        try { withContext(io) { backend.requestGeofence(visit.outletId,reason,if (started) "geofence_end" else "geofence_start") }; diagnosticError="Sent for supervisor approval. Sync after approval, then get a fresh location." }
        catch (e: kotlinx.coroutines.CancellationException) { throw e }
        catch (_: Exception) { diagnosticError="Connect to request approval. The call has not started or ended." }
        finally { busy=false }
    }
    var diagnosticFlow by mutableStateOf<JSONObject?>(null); private set
    private suspend fun refreshDiagnostic() {
        val visit = diagnostic
        // Rows are device-wide (not per visit), so a refresh that finishes after the screen changed
        // must still land; otherwise the next visit's Start rules read a stale, empty history.
        diagnosticRows = withContext(io) { backend.visitStates() }
        refusalCodes = withContext(io) { backend.refusalCodes() }
        diagnosticRules = withContext(io) { backend.activityRules() }
        val sheet = visit?.outletId?.let { withContext(io) { backend.callSheet(it) } }
        val terms = visit?.outletId?.let { withContext(io) { backend.orderTerms(it) } }
        val retail = visit?.outletId?.let { withContext(io) { backend.retailCall(it) } }
        val drafts = if (visit == null) emptyList() else withContext(io) { backend.orderDrafts() }
        if (diagnostic == visit) {
            diagnosticFlow = visit?.let { v -> openCheckIn(v)?.let { com.sunpride.field.storage.ConfiguredFieldCalls.payload(it).optJSONObject("callFlowSnapshot") }
                ?: withContext(io) { backend.callFlow(v.outletId) } }
            diagnosticCallSheet = sheet
            diagnosticOrderTerms = terms
            retailCall = retail
            val calls = visit?.let { relatedCall(it) }.orEmpty().map { it.first.clientVisitId }.toSet()
            visitOrderDrafts = drafts.filter { it.clientVisitId in calls }
        }
        diagnosticPhotoTypes = withContext(io) { backend.photoTypes() }
        // The visit's latest accepted-or-pending Start owns its photos (shown after End as well).
        val call = visit?.let { openCheckIn(it) }
        val photos = call?.let { withContext(io) { backend.visitPhotos(it.clientVisitId) } } ?: emptyList()
        if (diagnostic == visit) diagnosticPhotos = photos
    }
    /** Save the open draft (or a new one) for the open call. [quantities] = productId → whole number. */
    fun saveOrderDraft(quantities: List<Pair<String, Int>>, units: Map<String, String> = emptyMap(), requestedDeliveryDate: String? = null, onSaved: () -> Unit = {}) = scope.launch(ui) {
        val visit = diagnostic ?: return@launch
        if (busy) return@launch
        busy = true; diagnosticError = null
        try {
            refreshDiagnostic() // Re-read before enforcing, never trust a stale screen projection.
            val checkin = relatedCall(visit).lastOrNull { (row, state) -> row.kind == "visit.checkIn" && !com.sunpride.field.storage.OutboxState.refused(state) }
                ?.first ?: throw OrderDraftFailure(OrderDraftFailure.Code.CALL_NOT_OPEN)
            val first = orderDraftId == null
            val saved = withContext(io) {
                backend.saveOrderDraft(orderDraftId, checkin.clientVisitId, checkin.requestId, quantities, units, requestedDeliveryDate)
            }
            // SP-0277: the order form ends at its saved draft; the order process starts with the first one.
            Telemetry.formSubmit("order", "success")
            if (first) Telemetry.process("order", "draft", "started", ref = saved.draftId)
            refreshDiagnostic()
            // Switch the editor to the saved draft only once its row is loaded (the editor re-seeds then).
            orderDraftId = saved.draftId
            onSaved()
        } catch (e: OrderDraftFailure) { diagnosticError = e.code.text; Telemetry.formSubmit("order", "server_rejected") }
        catch (e: kotlinx.coroutines.CancellationException) { throw e }
        catch (e: IllegalArgumentException) { diagnosticError = e.message ?: "Check the requested delivery day."; Telemetry.formSubmit("order", "validation_failed") }
        catch (e: Exception) { diagnosticError = "Could not save the order draft. Check the quantities and try again."
            Telemetry.formSubmit("order", "error"); Telemetry.error("storage", "order_draft_save_failed", e) }
        finally { busy = false }
    }
    fun discardOrderDraft() = scope.launch(ui) {
        val id = orderDraftId ?: run { orderOpen = false; return@launch }
        if (busy) return@launch
        busy = true; diagnosticError = null
        try {
            withContext(io) { backend.discardOrderDraft(id) }
            Telemetry.formAbandon("order", "close"); Telemetry.process("order", "discard", "abandoned", ref = id)
            orderOpen = false; orderDraftId = null
            refreshDiagnostic()
        } catch (e: OrderDraftFailure) { diagnosticError = e.code.text }
        catch (e: kotlinx.coroutines.CancellationException) { throw e }
        catch (_: Exception) { diagnosticError = "Could not discard the order draft." }
        finally { busy = false }
    }
    /** Do not mix separate planned visits to the same account in the editor or its dependency chain. */
    fun relatedVisitRows(visit: VisitDisplay): List<Pair<com.sunpride.field.storage.IntentRow, String>> = relatedCall(visit)
    fun queueCallSheet(drafts: List<CallSheetDraftLine>, onQueued: () -> Unit = {}) = scope.launch(ui) {
        val visit = diagnostic ?: return@launch
        if (busy) return@launch
        busy = true; diagnosticError = null; diagnosticFailure = null
        try {
            refreshDiagnostic() // Re-read before enforcing, never trust a stale screen projection.
            val sheet = diagnosticCallSheet ?: error("No call sheet")
            CallSheetPayload.activity(sheet, drafts)
            // The call sheet belongs to the open call: after Start, before End.
            val checkin = relatedCall(visit).lastOrNull { (row, state) ->
                row.kind == "visit.checkIn" && !com.sunpride.field.storage.OutboxState.refused(state)
            }?.first ?: throw VisitRuleFailure(VisitRuleFailure.Code.CALL_NOT_OPEN)
            val related = continuingCall(visit).filter { it.first.clientVisitId == checkin.clientVisitId }
            if (related.any { it.first.kind == "visit.checkOut" }) throw VisitRuleFailure(VisitRuleFailure.Code.ALREADY_ENDED)
            withContext(io) { backend.queueCallSheet(checkin.clientVisitId, checkin.requestId,
                related.last().first.requestId, visit.outletId, drafts) }
            Telemetry.formSubmit("call_sheet", "success")
            onQueued() // Main only, and only after the durable enqueue succeeded.
            refreshDiagnostic(); loadToday(sync = false)
        } catch (e: VisitRuleFailure) { diagnosticFailure = e.code; diagnosticError = e.code.text }
        catch (e: kotlinx.coroutines.CancellationException) { throw e }
        catch (_: Exception) {
            Telemetry.formSubmit("call_sheet", "validation_failed")
            diagnosticError = "Could not save call sheet. Use whole numbers from 0 to 1,000,000. Sync to refresh today's access."
        } finally { busy = false }
    }
    /** Queue one AND-013 structured form for the open call (after Start, before End). */
    fun queueActivity(activity: JSONObject, onQueued: () -> Unit = {}) = scope.launch(ui) {
        val visit = diagnostic ?: return@launch
        if (busy) return@launch
        busy = true; diagnosticError = null; diagnosticFailure = null
        try {
            refreshDiagnostic()
            com.sunpride.field.ui.diagnosticvisit.ActivityForms.validate(activity, diagnosticCallSheet)
            val checkin = openCheckIn(visit) ?: throw VisitRuleFailure(VisitRuleFailure.Code.CALL_NOT_OPEN)
            val related = continuingCall(visit).filter { it.first.clientVisitId == checkin.clientVisitId }
            if (related.any { it.first.kind == "visit.checkOut" }) throw VisitRuleFailure(VisitRuleFailure.Code.ALREADY_ENDED)
            withContext(io) { backend.queueActivity(checkin.clientVisitId, checkin.requestId,
                related.last().first.requestId, visit.outletId, activity) }
            Telemetry.formSubmit("visit_activity", "success")
            activityForm = null
            onQueued()
            refreshDiagnostic(); loadToday(sync = false)
        } catch (e: VisitRuleFailure) { diagnosticFailure = e.code; diagnosticError = e.code.text }
        catch (e: kotlinx.coroutines.CancellationException) { throw e }
        catch (e: com.sunpride.field.ui.diagnosticvisit.ActivityFormError) { diagnosticError = e.message; Telemetry.formSubmit("visit_activity", "validation_failed") }
        catch (_: Exception) { diagnosticError = "Could not save this activity. Check the fields, then sync to refresh today's access."
            Telemetry.formSubmit("visit_activity", "error") }
        finally { busy = false }
    }
    /** F-310: real forms join the same call and encrypted outbox; no parallel visit state. */
    fun queueRetail(kind: String, data: JSONObject, onQueued: () -> Unit = {}) = scope.launch(ui) {
        val visit=diagnostic ?: return@launch
        if(busy) return@launch
        busy=true;diagnosticError=null;endReview=null
        try {
            refreshDiagnostic()
            val start=openCheckIn(visit) ?: throw VisitRuleFailure(VisitRuleFailure.Code.CALL_NOT_OPEN)
            val related=continuingCall(visit)
            if(related.any { it.first.kind=="visit.checkOut" }) throw VisitRuleFailure(VisitRuleFailure.Code.ALREADY_ENDED)
            val photoIds=diagnosticPhotos.filter { it.state in setOf("pending","uploaded") }.takeLast(1).map { it.localId }
            withContext(io) { backend.queueRetail(start.clientVisitId,start.requestId,related.last().first.requestId,kind,data,photoIds) }
            Telemetry.formSubmit("retail_audit", "success")
            refreshDiagnostic();loadToday(sync=false);onQueued()
        } catch(e: kotlinx.coroutines.CancellationException) { throw e }
        catch(e: com.sunpride.callflow.CallFlowRefused) { diagnosticError=e.message }
        catch(_: Exception) { diagnosticError="Could not save the audit. Check the fields, take a photo, and complete earlier required steps."
            Telemetry.formSubmit("retail_audit", "error") }
        finally { busy=false }
    }
    fun queueMockRefusal(outletId: String) = scope.launch(ui) {
        try { withContext(io) { backend.queueMockRefusal(outletId) }; refreshDiagnostic() }
        catch(e: kotlinx.coroutines.CancellationException) { throw e }
        catch(_: Exception) { diagnosticError="Check-in refused. The integrity report could not be saved; reconnect and refresh today's access." }
    }
    /** SP-0277: the visit process step a queued call record is. */
    private fun visitStep(kind: String) = when (kind) { "visit.checkIn" -> "start"; "visit.checkOut" -> "end"; else -> "activity" }
    fun queueDiagnostic(kind: String, reason: String?, note: String?, outcome: String?, location: JSONObject?, flowOptions: JSONObject? = null) = scope.launch(ui) {
        val visit = diagnostic ?: return@launch
        if (busy) return@launch
        busy = true; diagnosticError = null; diagnosticFailure = null
        if (kind != "visit.checkOut") endReview = null // a new activity changes what End would record
        try {
            refreshDiagnostic() // Re-read before enforcing, never trust a stale screen projection.
            val related = continuingCall(visit)
            val checkin = related.lastOrNull { it.first.kind == "visit.checkIn" && !com.sunpride.field.storage.OutboxState.refused(it.second) }?.first
            if (kind == "visit.checkIn") VisitCallRules.requireStart(visit.plannedVisitId, visit.outletId,
                serviceDay(), plans(), diagnosticRows, if (diagnosticFlow != null) flowOptions?.optString("sequenceReason") else null)
            if (kind != "visit.checkIn" && checkin == null) throw VisitRuleFailure(VisitRuleFailure.Code.CALL_NOT_OPEN)
            if (kind == "visit.checkOut") {
                VisitCallRules.requireEnd(checkin!!.clientVisitId,
                    JSONObject().put("outcome", outcome ?: JSONObject.NULL).put("reasonCode", reason ?: JSONObject.NULL), diagnosticRows)
                com.sunpride.field.storage.ActivityRules.requireForEnd(checkin.clientVisitId, outcome, diagnosticRules,
                    diagnosticRows, diagnosticCallSheet)
            }
            // A planned visit keeps its signed MCP intents; an unplanned one needs at least one chosen purpose.
            val intents = if (visit.plannedVisitId != null) visit.intents else selectedIntents
            if (kind == "visit.checkIn" && visit.plannedVisitId == null && intents.isEmpty())
                throw VisitRuleFailure(VisitRuleFailure.Code.INTENT_REQUIRED)
            withContext(io) {
                backend.queueConfiguredVisit(kind, checkin?.clientVisitId, checkin?.requestId,
                    related.lastOrNull()?.first?.requestId, visit.plannedVisitId, visit.outletId, intents,
                    reason, note, outcome, if (outcome == "nonproductive") reason?.trim() else null, location, flowOptions)
            }
            if (kind == "visit.checkOut") endReview = null
            if (kind == "visit.checkIn" || kind == "visit.checkOut") outsideRadius = false
            Telemetry.formSubmit("visit", "success")
            Telemetry.process("visit", visitStep(kind), "completed", ref = visit.plannedVisitId ?: visit.outletId)
            // SP-0136: the day's first Start begins location sharing (if this person consented).
            if (kind == "visit.checkIn") runCatching { withContext(io) { backend.workDay?.onCheckIn(now()) } }
            refreshDiagnostic()
            loadToday(sync = false)
        } catch (e: VisitRuleFailure) { diagnosticFailure = e.code; diagnosticError = e.code.text
            Telemetry.formSubmit("visit", "validation_failed", listOfNotNull(e.code.name.lowercase().takeIf { it.endsWith("_required") }?.removeSuffix("_required")))
            Telemetry.process("visit", visitStep(kind), "failed", ref = visit.plannedVisitId ?: visit.outletId, errorCode = failureCode(e)) }
        catch (e: kotlinx.coroutines.CancellationException) { throw e }
        catch (e: com.sunpride.callflow.CallFlowRefused) {
            diagnosticError = e.message
            // FLD-084: the approval request appears only once the phone has refused an outside-radius fix.
            if (com.sunpride.callflow.CallFlowEngine.outsideRadius(e.message)) outsideRadius = true
            Telemetry.process("visit", visitStep(kind), "failed", ref = visit.plannedVisitId ?: visit.outletId,
                errorCode = if (outsideRadius) "outside_radius" else "call_flow_refused")
        }
        catch (e: Exception) { diagnosticError = com.sunpride.field.storage.QueueFailureText.of(e)
            Telemetry.process("visit", visitStep(kind), "failed", ref = visit.plannedVisitId ?: visit.outletId, errorCode = failureCode(e))
            Telemetry.error("storage", "visit_queue_failed", e) }
        finally { busy = false }
    }
    /** AND-020 Team page: the summary, its direct-reports filter and an in-flight flag. */
    var team by mutableStateOf(com.sunpride.field.ui.team.TeamView()); private set
    var teamDirectOnly by mutableStateOf(true); private set
    var teamLoading by mutableStateOf(false); private set
    fun loadTeam(directOnly: Boolean = teamDirectOnly) = scope.launch(ui) {
        if (teamLoading || state !is EnrollmentState.Ready) return@launch
        if (directOnly != teamDirectOnly) team = com.sunpride.field.ui.team.TeamView()
        teamDirectOnly = directOnly; teamLoading = true
        val epoch = backend.authorizationEpoch
        try {
            val result = withContext(io) { backend.team(directOnly) }
            if (state is EnrollmentState.Ready && epoch == backend.authorizationEpoch) team = result
        }
        catch (e: kotlinx.coroutines.CancellationException) { throw e }
        catch (_: Exception) { team = team.copy(message = "Couldn't load your team. Try again.") }
        finally { teamLoading = false }
    }
    private var signer: DeviceSigner? = null
    private var sessionGeneration = 0L
    /** SP-0277: phone registration as a process: waiting for the admin, then ready (completed) or removed (failed). */
    private fun phoneRegisterTelemetry(before: EnrollmentState, after: EnrollmentState) {
        if (before::class == after::class) return
        when (after) {
            EnrollmentState.Unregistered -> Telemetry.process("phone_register", "waiting", "started")
            is EnrollmentState.Ready -> if (before == EnrollmentState.Unregistered) Telemetry.process("phone_register", "ready", "completed")
            EnrollmentState.Removed -> Telemetry.process("phone_register", "removed", "failed", errorCode = "removed")
            else -> Unit
        }
    }

    /** On launch: restore a stored session and re-verify the device with the server. */
    fun start(configured: Boolean = true) = scope.launch(ui) {
        val generation = sessionGeneration
        try {
            runCatching { ensureKey() } // create the device key on first launch; failures surface on refresh
            if (!configured) return@launch
            val signedIn = runCatching { withContext(io) { backend.isSignedIn } }.getOrDefault(false)
            if (generation != sessionGeneration) return@launch
            if (signedIn) {
                val cached = runCatching { withContext(io) { backend.cachedDeviceId } }.getOrNull()
                if (generation != sessionGeneration) return@launch
                // SP-0186: a restart mid-flow comes straight back to Set a new password; no Today, no sync.
                if (runCatching { withContext(io) { backend.passwordChangeRequired() } }.getOrDefault(false)) {
                    state = cached?.let { EnrollmentState.Ready(it) } ?: EnrollmentState.Unregistered
                    requirePasswordChange()
                    launchSettled = true
                    refresh() // the server check: /api/me clears the flag if it was already done on the website
                    return@launch
                }
                if (cached != null) {
                    state = EnrollmentState.Ready(cached)
                    loadToday(sync = false)
                    today = today.copy(stale = true, warning = "Offline verification pending")
                    // Saved work is usable now. Retry scheduling and the online refresh must not
                    // compete with its first frame on an entry-level phone.
                    launchSettled = true
                    awaitCachedFrame()
                    if (generation != sessionGeneration || state !is EnrollmentState.Ready) return@launch
                    runCatching { withContext(io) { backend.schedulePendingWork() } }
                    if (generation != sessionGeneration || state !is EnrollmentState.Ready) return@launch
                }
                refresh()
            } else {
                // FLD-171: after a relaunch the Sign in screen still says why the session ended.
                runCatching { withContext(io) { backend.endedSessionReason() } }.getOrNull()?.let { error = it; countUnsent() }
            }
        } catch (e: kotlinx.coroutines.CancellationException) { throw e }
        catch (e: Exception) {
            if (generation == sessionGeneration) {
                if (e is AuthFailure && e.kind == AuthFailure.Kind.SESSION_EXPIRED) sessionEnded(e)
                else if (e is AuthFailure && e.kind == AuthFailure.Kind.PASSWORD_CHANGE_REQUIRED) requirePasswordChange()
                else {
                    // A failed saved-data read must render a recoverable screen, not kill
                    // the Activity coroutine (a blank window on a weak/offline restart).
                    error = userMessage(e)
                    today = today.copy(stale = true, warning = "Could not open saved work. Try Sync when you have signal.")
                }
            }
        } finally { launchSettled = true }
    }

    /**
     * SP-0140: true once the launch shows a screen the person can use (saved Today, sign-in, or the
     * device status). The activity reports "fully drawn" then, so `measure-performance.sh` can time
     * cold start to a usable home, not only the first frame.
     */
    var launchSettled by mutableStateOf(false); private set

    private suspend fun ensureKey(): DeviceSigner = signer ?: withContext(io) { backend.loadSigner() }.also { s ->
        signer = s
        val info = DeviceKeyInfo(s.publicKeyBase64, fingerprint(s.publicKeySpki), s.protection.label)
        key = info
        runCatching { withContext(io) { onKeyLoaded(info) } }
    }

    /** [onSignedIn] runs on the UI context once the password sign-in succeeded (SP-0128 biometric offer). */
    fun signIn(email: String, password: String, onSignedIn: () -> Unit = {}) = scope.launch(ui) {
        val generation = ++sessionGeneration
        clearAccount()
        busy = true; error = null; syncMessage = null
        Telemetry.process("sign_in", "password", "started")
        try {
            withContext(io) { backend.signIn(email, password) }
            Telemetry.formSubmit("sign_in", "success"); Telemetry.process("sign_in", "password", "completed")
            if (generation != sessionGeneration) return@launch
            state = EnrollmentState.Unregistered // signed in; device status not yet known
            runCatching { onSignedIn() }
            if (runCatching { withContext(io) { backend.passwordChangeRequired() } }.getOrDefault(false)) {
                // SP-0186: the temporary password stays in memory only, to prefill the screen.
                requirePasswordChange(); temporaryPassword = password
                busy = false
                return@launch
            }
        } catch (e: Exception) {
            Telemetry.formSubmit("sign_in", if (e is AuthFailure && e.kind == AuthFailure.Kind.INVALID_CREDENTIALS) "server_rejected" else "error")
            Telemetry.process("sign_in", "password", "failed", errorCode = failureCode(e))
            error = userMessage(e)
            if (e is AuthFailure && e.removed) countUnsent()
            busy = false
            return@launch
        }
        busy = false
        refresh()
    }

    var companySignInPending by mutableStateOf(false)
        private set
    fun updateCompanyWaiting(value: Boolean) { companySignInPending=value }
    fun companyKey(): JSONObject = backend.loadSigner().let { JSONObject().put("keyId", com.sunpride.field.device.RequestSigner.bodyDigest(it.publicKeySpki)).put("publicKeySpki",it.publicKeyBase64) }
    fun signCompanyMessage(message: String): String = backend.loadSigner().sign(message)
    fun replacementCode(): JSONObject = backend.replacementCode()
    fun creditControl(action:String,args:JSONObject):JSONObject=backend.creditControl(action,args)
    fun domainForms(kind:String,refresh:Boolean):JSONObject?=backend.domainForms(kind,refresh)
    fun markStockRequestSeen(id:String,revision:Int)=backend.markStockRequestSeen(id,revision)
    fun sapMasters(refresh: Boolean): JSONObject? = backend.sapMasters(refresh)
    internal fun formDraftBackend(): FieldBackend = backend
    fun sapMasterLifetime(): String? = backend.sapMasterLifetime()
    fun companySignIn(tokens: JSONObject) = scope.launch(ui) {
        ++sessionGeneration; clearAccount(); busy=true; error=null; syncMessage=null
        try { withContext(io) { backend.companySignIn(tokens) }; state=EnrollmentState.Unregistered; Telemetry.process("sign_in", "company", "completed") }
        catch(e: Exception) { Telemetry.process("sign_in", "company", "failed", errorCode = failureCode(e)); error=userMessage(e); return@launch }
        finally { busy=false; companySignInPending=false }
        refresh()
    }

    /** `mine` lookup (+ bind when registered but unbound). [quiet] polls keep the current message. */
    suspend fun refresh(quiet: Boolean = false): Unit = withContext(ui) { refreshOnUi(quiet) }

    private var enrollmentChecking = false
    private suspend fun refreshOnUi(quiet: Boolean) {
        if (enrollmentChecking) return
        enrollmentChecking = true
        val generation = sessionGeneration
        var blocking = state !is EnrollmentState.Ready
        if (blocking) busy = true
        if (!quiet) error = null
        try {
            val loaded = ensureKey()
            val enrollment = withContext(io) { backend.refreshEnrollment(loaded) }
            if (generation != sessionGeneration) return
            phoneRegisterTelemetry(state, enrollment)
            state = enrollment
            if (enrollment is EnrollmentState.Ready && blocking) { busy = false; blocking = false }
            error = null
            if (mustChangePassword && !backend.passwordChangeRequired()) { mustChangePassword = false; temporaryPassword = null }
            if (mustChangePassword) return
            if (enrollment == EnrollmentState.Removed) countUnsent()
            if (state is EnrollmentState.Ready) loadToday(sync = true)
        } catch (e: AuthFailure) {
            if (generation != sessionGeneration) return
            if (e.kind == AuthFailure.Kind.PASSWORD_CHANGE_REQUIRED) { requirePasswordChange(); return }
            if (e.kind == AuthFailure.Kind.SESSION_EXPIRED) sessionEnded(e)
            else error = userMessage(e)
        } catch (e: kotlinx.coroutines.CancellationException) { throw e }
        catch (e: Exception) {
            if (generation == sessionGeneration) error = userMessage(e)
        } finally {
            enrollmentChecking = false
            if (blocking && generation == sessionGeneration) busy = false
            checkSuggestedOrderLifetime()
        }
    }

    private suspend fun loadToday(sync: Boolean) {
        val ready = state as? EnrollmentState.Ready ?: return
        if (mustChangePassword) return // SP-0186: nothing loads or syncs until the new password is set
        val loaded = ensureKey()
        val generation = sessionGeneration
        val choiceVersion = modeChoiceVersion
        try {
            val value = withContext(io) { backend.today(ready.deviceId, loaded, sync) }
            val sells = withContext(io) { backend.sellingEnabled() }
            val modes = withContext(io) { runCatching { backend.appModes() }.getOrDefault(AppModes.fallback(sells)) }
            val choice = withContext(io) { runCatching { backend.appModeChoice() }.getOrNull() }
            if (generation == sessionGeneration && state == ready) {
                today = value; officeUpdate = backend.officeUpdateRequested(); appModes = modes
                modeChoice = (if (choiceVersion == modeChoiceVersion) choice else modeChoice)?.takeIf { it in modes.modes }
                sellsNow = sells && !value.partnerMode
                // SP-0195: Sell work runs only in Truck selling (SP-0192: and only with the office's Selling switch).
                selling = sellsNow && appMode == AppMode.SELLING
            }
        } catch (e: AuthFailure) {
            // FLD-014/171: every path that finds the session ended (Sync now, background sync, a reload) returns to
            // Sign in with the plain reason. Nothing local is cleared: unsent work stays for the same person/office.
            if (e.kind == AuthFailure.Kind.SESSION_EXPIRED && generation == sessionGeneration) sessionEnded(e)
            if (e.kind == AuthFailure.Kind.PASSWORD_CHANGE_REQUIRED && generation == sessionGeneration) requirePasswordChange()
            throw e
        } finally { checkSuggestedOrderLifetime() }
    }
    /** FLD-147: a background photo upload finished; re-read the local status and the open visit's photos. */
    fun photosChanged() = scope.launch(ui) {
        if (state is EnrollmentState.Ready && !busy) {
            runCatching { loadToday(sync = false) }
            if (diagnostic != null) runCatching { refreshDiagnostic() }
        }
    }
    fun refreshCache() = scope.launch(ui) {
        if (state is EnrollmentState.Ready && !busy) {
            runCatching { loadToday(sync = false) }.onFailure { today = today.copy(stale = true) }
        }
    }
    /** FLD-176: the person read a refused item and clears it; the pill then reflects only real pending work. */
    fun dismissReview(requestId: String) = scope.launch(ui) {
        if (busy || state !is EnrollmentState.Ready) return@launch
        runCatching { withContext(io) { backend.dismissReview(requestId) } }
        runCatching { loadToday(sync = false) }
    }
    /** FLD-122: the background sync finished; re-read local status so the pill never freezes a mid-sync state. */
    fun backgroundSyncFinished() = scope.launch(ui) {
        if (state is EnrollmentState.Ready && !busy) runCatching { loadToday(sync = false) }
    }
    var syncing by mutableStateOf(false); private set
    fun syncNow() = scope.launch(ui) {
        if (syncing || mustChangePassword || state !is EnrollmentState.Ready) return@launch
        if (today.updateRequired) { syncMessage = com.sunpride.field.ui.syncstatus.SyncFeedback.UPDATE; return@launch }
        val generation = sessionGeneration
        syncing = true; syncMessage = com.sunpride.field.ui.syncstatus.SyncFeedback.RUNNING
        try {
            loadToday(sync = true)
            if (generation != sessionGeneration || state !is EnrollmentState.Ready) return@launch
            if (diagnostic != null) refreshDiagnostic()
            // SP-0192: the Sell area's saved work goes in the same Sync now (its own failures stay in the Sell area).
            var sellFailed = false
            if (selling) sellSync?.let { send ->
                try { send() }
                catch (e: kotlinx.coroutines.CancellationException) { throw e }
                catch (_: Exception) { sellFailed = true }
            }
            if (generation == sessionGeneration && state is EnrollmentState.Ready)
                syncMessage = com.sunpride.field.ui.syncstatus.SyncFeedback.result(today, sellFailed)
        }
        catch (e: kotlinx.coroutines.CancellationException) { throw e }
        catch (e: AuthFailure) {
            if (generation != sessionGeneration) return@launch
            // FLD-171: a session ended elsewhere returns to sign-in; queued work stays encrypted.
            if (e.kind == AuthFailure.Kind.SESSION_EXPIRED) sessionEnded(e)
            else if (e.kind == AuthFailure.Kind.PASSWORD_CHANGE_REQUIRED) requirePasswordChange()
            else {
                today = today.copy(stale = true, warning = "Sync unavailable — showing saved visits")
                syncMessage = com.sunpride.field.ui.syncstatus.SyncFeedback.UNAVAILABLE
            }
        }
        catch (_: Exception) {
            if (generation == sessionGeneration) {
                today = today.copy(stale = true, warning = "Sync unavailable — showing saved visits")
                syncMessage = com.sunpride.field.ui.syncstatus.SyncFeedback.UNAVAILABLE
            }
        }
        finally { if (generation == sessionGeneration) syncing = false }
    }
    /** FLD-014/171: Sign in with the reason; [today] is reset only in memory (the encrypted store is untouched). */
    private fun sessionEnded(e: AuthFailure) {
        syncing = false
        clearAccount()
        ++sessionGeneration; state = EnrollmentState.SignedOut; today = TodayData(); selling = false; sellsNow = false; appModes = AppModes(AppMode.VISITS); modeChoice = null; modeChoiceConfirmed = false; mappingSaves = emptyList(); error = userMessage(e)
        busy = false; syncMessage = null
        mustChangePassword = false; temporaryPassword = null
        retireSuggestedOrder()
        countUnsent()
    }
    var officeUpdate by mutableStateOf(false); private set
    fun dismissOfficeUpdate() { officeUpdate = false }
    /** The service already applied/acknowledged the effect; do not issue a second network poll. */
    fun phoneSupportFinished() = scope.launch(ui) {
        if (state == EnrollmentState.SignedOut) return@launch
        val generation = sessionGeneration
        val signedIn = withContext(io) { backend.isSignedIn }
        if (generation != sessionGeneration) return@launch
        if (!signedIn) { sessionEnded(sessionEndedFailure(false)); return@launch }
        officeUpdate = backend.officeUpdateRequested()
        if (!busy && state is EnrollmentState.Ready) runCatching { loadToday(false) }
    }
    private var phoneChecking = false
    fun phonePulse() = scope.launch(ui) {
        if (phoneChecking) return@launch
        phoneChecking = true
        val generation = sessionGeneration
        try {
            val ended = withContext(io) { backend.phoneControls() }
            if (generation != sessionGeneration || state == EnrollmentState.SignedOut) return@launch
            officeUpdate = backend.officeUpdateRequested()
            if (ended || !backend.isSignedIn) sessionEnded(sessionEndedFailure(false))
            else if (state is EnrollmentState.Ready) loadToday(false)
        } catch (e: kotlinx.coroutines.CancellationException) { throw e }
        catch (_: Exception) { /* No answer is not a removal. */ }
        finally { phoneChecking = false }
    }
    fun checkAgain(quiet: Boolean = false) = scope.launch(ui) { refresh(quiet); officeUpdate = backend.officeUpdateRequested() }
    fun queueDomain(kind:String,payload:JSONObject,aggregate:String,dependencies:List<String> = emptyList())=scope.launch(ui){
        if(busy||state !is EnrollmentState.Ready)return@launch
        busy=true;error=null
        val form = domainForm(kind)
        try{withContext(io){backend.queueDomain(kind,payload,aggregate,dependencies)}
            Telemetry.formSubmit(form, "success"); Telemetry.process(form, "record", "completed")
            loadToday(sync=false)}
        catch(e:Exception){if(e is kotlinx.coroutines.CancellationException)throw e
            Telemetry.formSubmit(form, if (e is IllegalArgumentException) "validation_failed" else "error")
            Telemetry.process(form, "record", "failed", errorCode = failureCode(e))
            error=if(e is IllegalArgumentException||e is IllegalStateException)e.message else userMessage(e)}
        finally{busy=false}
    }

    var passwordBusy by mutableStateOf(false); private set
    var passwordMessage by mutableStateOf<String?>(null); private set
    var passwordChanged by mutableStateOf(false); private set
    fun resetPasswordForm() { passwordMessage = null; passwordChanged = false }
    fun changePassword(current: String, next: String, confirm: String, onChanged: () -> Unit = {}) = scope.launch(ui) {
        if (passwordBusy || state == EnrollmentState.SignedOut) return@launch
        passwordBusy = true; passwordMessage = null; passwordChanged = false
        // SP-0277: the forced change after an admin reset is the in-app password reset.
        val form = if (mustChangePassword) "password_reset" else "password_change"
        try {
            withContext(io) { backend.changePassword(current, next, confirm) }
            Telemetry.formSubmit(form, "success"); Telemetry.process(form, "change", "completed")
            onChanged()
            passwordChanged = true
            passwordMessage = com.sunpride.field.auth.PasswordChange.SUCCESS
            temporaryPassword = null
        } catch (e: com.sunpride.field.auth.PasswordChangeFailure) {
            Telemetry.formSubmit(form, "validation_failed"); Telemetry.process(form, "change", "failed", errorCode = e.kind.name.lowercase())
            passwordMessage = e.kind.text
            if (e.kind == com.sunpride.field.auth.PasswordChangeFailure.Kind.LOCAL_SESSION) signOut()
        } catch (e: AuthFailure) {
            Telemetry.formSubmit(form, "error"); Telemetry.process(form, "change", "failed", errorCode = failureCode(e))
            passwordMessage = e.text
            if (e.kind == AuthFailure.Kind.SESSION_EXPIRED) signOut()
        } catch (e: kotlinx.coroutines.CancellationException) { throw e }
        catch (_: Exception) { passwordMessage = com.sunpride.field.auth.PasswordChangeFailure.Kind.SERVER.text }
        finally { passwordBusy = false }
    }

    /** SP-0186: the new password is set; continue to the phone check, Today and sync. */
    fun finishForcedPasswordChange() = scope.launch(ui) {
        if (!passwordChanged) return@launch
        mustChangePassword = false; temporaryPassword = null; resetPasswordForm()
        refresh()
    }

    fun signOut() = scope.launch(ui) {
        sessionGeneration++ // retire pending cache/enrollment reads before fallible teardown
        syncing = false
        clearAccount()
        busy = true; syncMessage = null
        runCatching { withContext(io) { backend.signOut() } }
        state = EnrollmentState.SignedOut; today = TodayData(); selling = false; sellsNow = false; appModes = AppModes(AppMode.VISITS); modeChoice = null; modeChoiceConfirmed = false; mappingSaves = emptyList(); error = null; busy = false
        mustChangePassword = false; temporaryPassword = null
        team = com.sunpride.field.ui.team.TeamView(); teamDirectOnly = true
        retireSuggestedOrder()
    }

    companion object {
        /** End review failed for a reason the phone did not expect (not a rule refusal). */
        const val END_CHECK_GENERIC = "Could not check this call. Try again."
        /** Fixed copy only — server text, URLs and credentials never reach the screen. */
        fun userMessage(e: Throwable): String = when (e) {
            is AuthFailure -> e.text
            is ServerError -> when (e.code) {
                "device_handover_required" -> "Another phone is active. Ask the office to switch phones."
                "device_integrity_blocked" -> "Phone blocked. Ask the office to check it."
                "device_integrity_required" -> "Phone needs checking. Connect, then tap Send now."
                "Device identity mismatch" -> "Different account. Ask the office to reconnect this phone."
                "Device scope changed", "Device scope unavailable" ->
                    "Assignment changed. Ask the office to reconnect this phone."
                "Device unavailable" -> "Phone unavailable. Ask the office to check it."
                else -> "Phone check failed. Tap Check again."
            }
            else -> "Couldn't finish. Go back, then try again."
        }
    }
}
