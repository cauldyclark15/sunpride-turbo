package com.sunpride.field.ui.diagnosticvisit

import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import com.sunpride.field.AppEnvironment
import com.sunpride.field.auth.EnrollmentState
import com.sunpride.field.device.DeviceSigner
import com.sunpride.field.device.KeystoreDeviceKey
import com.sunpride.field.storage.*
import com.sunpride.field.ui.*
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import androidx.compose.ui.test.assertTextEquals
import org.junit.Rule
import org.junit.Test
import java.util.UUID

class DiagnosticVisitTest {
    @get:Rule val rule = createAndroidComposeRule<androidx.activity.ComponentActivity>()
    private val identity = StoreScope("test|${UUID.randomUUID()}", "test-device", "test-scope")
    private val alias = "diagnostic-visit-ui-test"
    private val context get() = rule.activity
    private fun scoped(): RoomFieldStore = EncryptedFieldDatabase.store(context, identity)
    private open inner class Backend(private val plans: List<VisitDisplay> = listOf(
        VisitDisplay("Test outlet", "Planned", "Scheduled", "outlet-1", "planned-1")),
        private val unplanned: List<VisitDisplay> = emptyList(),
        private val customers: List<com.sunpride.field.ui.customers.CustomerRecord> = emptyList()) : FieldBackend {
        override val isSignedIn = true
        override val cachedDeviceId = identity.deviceId
        override fun loadSigner(): DeviceSigner = KeystoreDeviceKey.loadOrCreate(context, alias)
        override fun signIn(email: String, password: String) = Unit
        override fun signOut() = Unit
        override fun refreshEnrollment(signer: DeviceSigner) = EnrollmentState.Ready(identity.deviceId)
        override fun today(deviceId: String, signer: DeviceSigner, sync: Boolean) = TodayData(
            plans,
            stale = true, queuedCount = visitStates().count { it.second == "pending" }, unplannedOutlets = unplanned,
            customers = customers, sales = sales,
            syncStatus = com.sunpride.field.ui.syncstatus.SyncStatus(queued = visitStates().count { it.second == "pending" }))
        var sales = com.sunpride.field.ui.today.DaySalesView()
        override fun visitStates(): List<Pair<IntentRow, String>> {
            val store = scoped()
            return try { runBlocking { store.history().map { it.first to it.second.state } } }
            finally { store.close() }
        }
        var suggestion: SuggestedOrderView? = null
        override fun suggestedOrder(outletId: String) = suggestion ?: super.suggestedOrder(outletId)
        override fun callSheet(outletId: String): CallSheet? {
            val store = scoped()
            return try { runBlocking { store.callSheet(outletId) } } finally { store.close() }
        }
        override fun queueCallSheet(clientVisitId: String, checkInRequestId: String, previousRequestId: String,
            outletId: String, drafts: List<CallSheetDraftLine>) {
            val store = scoped()
            try { runBlocking {
                val sheet = store.callSheet(outletId) ?: error("No call sheet")
                store.enqueue(VisitIntentFactory.create(identity, "visit.activity", clientVisitId, checkInRequestId,
                    previousRequestId, null, outletId, emptyList(), null, null, null, null, null,
                    callSheet = CallSheetPayload.activity(sheet, drafts)), System.currentTimeMillis())
            } } finally { store.close() }
        }
        override fun activityRules(): List<ActivityRule> {
            val store = scoped()
            return try { runBlocking { store.activityRules() } } finally { store.close() }
        }
        override fun queueActivity(clientVisitId: String, checkInRequestId: String, previousRequestId: String,
            outletId: String, activity: JSONObject) {
            val store = scoped()
            try { runBlocking {
                store.enqueue(VisitIntentFactory.create(identity, "visit.activity", clientVisitId, checkInRequestId,
                    previousRequestId, null, outletId, emptyList(), null, null, null, null, null, activity = activity),
                    System.currentTimeMillis())
            } } finally { store.close() }
        }
        override fun orderDrafts(): List<com.sunpride.field.orders.OrderDraft> {
            val store = scoped()
            return try { runBlocking { store.orderDrafts() } } finally { store.close() }
        }
        override fun saveOrderDraft(draftId: String?, clientVisitId: String, checkInRequestId: String,
            quantities: List<Pair<String, Int>>): com.sunpride.field.orders.OrderDraft {
            val store = scoped()
            return try { runBlocking { saveOrderDraftIn(store, draftId, clientVisitId, checkInRequestId, quantities,
                System.currentTimeMillis()) } } finally { store.close() }
        }
        override fun orderTerms(outletId: String): OrderTerms? {
            val store = scoped()
            return try { runBlocking { store.orderTerms(outletId) } } finally { store.close() }
        }
        override fun saveOrderDraft(draftId: String?, clientVisitId: String, checkInRequestId: String,
            quantities: List<Pair<String, Int>>, units: Map<String, String>): com.sunpride.field.orders.OrderDraft {
            val store = scoped()
            return try { runBlocking { saveOrderDraftIn(store, draftId, clientVisitId, checkInRequestId, quantities,
                System.currentTimeMillis(), units) } } finally { store.close() }
        }
        override fun discardOrderDraft(draftId: String) {
            val store = scoped()
            try { runBlocking { store.discardOrderDraft(draftId) } } finally { store.close() }
        }
        override fun orderChecks(draftId: String): List<com.sunpride.field.orders.OrderCheck> {
            val store = scoped()
            return try { runBlocking { com.sunpride.field.orders.OrderSubmission.checks(store,
                store.orderDrafts().single { it.draftId == draftId }, System.currentTimeMillis()) } } finally { store.close() }
        }
        override fun submitOrderDraft(draftId: String, previousRequestId: String): com.sunpride.field.orders.OrderDraft {
            val store = scoped()
            return try { runBlocking { com.sunpride.field.orders.submitOrderDraftIn(store, identity, draftId,
                previousRequestId, System.currentTimeMillis()) } } finally { store.close() }
        }
        val photoFiles = com.sunpride.field.evidence.KeystorePhotoFiles(context, "diagnostic-photo-ui-test")
        override fun photoTypes(): List<PhotoType> {
            val store = scoped()
            return try { runBlocking { store.photoTypes() } } finally { store.close() }
        }
        override fun visitPhotos(clientVisitId: String): List<VisitPhoto> {
            val store = scoped()
            return try { runBlocking { store.visitPhotos(clientVisitId).map { EvidencePhotos.view(it) } } } finally { store.close() }
        }
        override fun savePhoto(clientVisitId: String, checkInRequestId: String, outletId: String, photoType: String,
            jpeg: ByteArray, capturedAt: Long) {
            val id = UUID.randomUUID().toString()
            photoFiles.write(id, jpeg)
            val store = scoped()
            try { runBlocking {
                store.addPhoto(EvidencePhotoRow(identity.account, identity.deviceId, identity.fingerprint, id,
                    clientVisitId, checkInRequestId, outletId, photoType, EvidencePhotos.MIME, jpeg.size.toLong(),
                    EvidencePhotos.sha256Hex(jpeg), capturedAt, System.currentTimeMillis()), System.currentTimeMillis())
            } } finally { store.close() }
        }
        override fun queueVisit(kind: String, clientVisitId: String?, checkInRequestId: String?, previousRequestId: String?,
            plannedVisitId: String?, outletId: String, intents: List<String>, unplannedReason: String?, note: String?,
            outcome: String?, reasonCode: String?, location: JSONObject?) {
            val store = scoped()
            try { runBlocking {
                store.enqueue(VisitIntentFactory.create(identity, kind, clientVisitId, checkInRequestId,
                    previousRequestId, plannedVisitId, outletId, intents, unplannedReason, note, outcome, reasonCode,
                    location), System.currentTimeMillis())
            } } finally { store.close() }
        }
    }
    // SP-0141: the phone's Back key walks the same steps as the on-screen ‹ and never closes the app mid-visit.
    @Test fun phoneBackStepsFromCallSheetToVisitCustomerCustomersAndToday() {
        val sheet = CallSheet("outlet-1", 1, CallSheetHeader("Test account", "Sample address", "Buyer",
            "Contact", "Account lead", null, "Distributor", "Tuesday", null, "SRP"),
            listOf(CallSheetProduct("product-1", "SKU-1", "Test product", "PC", null, "₱10")))
        val store = scoped()
        runBlocking {
            store.swap(store.stage(ScopedSnapshot("{\"id\":\"test\"}", null, emptyList(), emptyList(),
                emptyList(), emptyList(), listOf(sheet))), "cursor", Long.MAX_VALUE, Long.MAX_VALUE)
        }
        store.close()
        val plan = VisitDisplay("Test outlet", "Planned", "Scheduled", "outlet-1", "planned-1")
        val backend = Backend(customers = listOf(com.sunpride.field.ui.customers.CustomerRecord("outlet-1", "Test outlet",
            "OUT-1", today = plan)))
        backend.queueVisit("visit.checkIn", null, null, null, "planned-1", "outlet-1", emptyList(), null, null, null, null, null)
        val location = object : VisitLocation {
            override val requiresPermission = false
            override suspend fun fix(): JSONObject? = null
        }
        rule.setContent { FieldApp(AppEnvironment("https://sunpride.cauldnclark.com"),
            dark = false, debug = true, backend = backend, visitLocation = location) }
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("customers-open").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("customers-open").performScrollTo().performClick()
        rule.onNodeWithTag("customer-folder-approved").performClick()
        rule.onNodeWithTag("customer-result").performClick()
        rule.onNodeWithTag("customer-visit").performScrollTo().performClick()
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("call-sheet-open").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("call-sheet-open").performScrollTo().performClick()
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("call-sheet-products").fetchSemanticsNodes().isNotEmpty() }
        androidx.test.espresso.Espresso.pressBack() // call sheet -> visit
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("call-sheet-open").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("call-sheet-products").assertDoesNotExist()
        rule.onNodeWithTag("visit-back").assertIsDisplayed()
        androidx.test.espresso.Espresso.pressBack() // visit -> customer
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("customer-title").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("visit-back").assertDoesNotExist()
        androidx.test.espresso.Espresso.pressBack() // customer -> selected list
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("customer-list-title").fetchSemanticsNodes().isNotEmpty() }
        androidx.test.espresso.Espresso.pressBack() // selected list -> customer folders
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("customers-title").fetchSemanticsNodes().isNotEmpty() }
        androidx.test.espresso.Espresso.pressBack() // customers -> Today
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("today-title").fetchSemanticsNodes().isNotEmpty() }
        // Nothing was lost on the way out: the check-in is still the only queued work.
        assertEquals(listOf("visit.checkIn"), backend.visitStates().map { it.first.kind })
    }

    @Test fun enterAndSaveCallSheetOfflineAndSaveAgain() {
        val sheet = CallSheet("outlet-1", 1, CallSheetHeader("Test account", "Sample address", "Buyer",
            "Contact", "Account lead", null, "Distributor", "Tuesday", null, "SRP"),
            listOf(CallSheetProduct("product-1", "SKU-1", "Test product", "PC", null, "₱10"),
                CallSheetProduct("product-2", "SKU-2", "Untouched product", "CAN", null, null)))
        val store = scoped()
        runBlocking {
            store.swap(store.stage(ScopedSnapshot("{\"id\":\"test\"}", null, emptyList(), emptyList(),
                emptyList(), emptyList(), listOf(sheet))), "cursor", Long.MAX_VALUE, Long.MAX_VALUE)
        }
        store.close()
        val backend = Backend()
        val location = object : VisitLocation {
            override val requiresPermission = false
            override suspend fun fix(): JSONObject? = null
        }
        rule.setContent { FieldApp(AppEnvironment("https://sunpride.cauldnclark.com"),
            dark = false, debug = true, backend = backend, visitLocation = location) }
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("diagnostic-open").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("diagnostic-open").performScrollTo().performClick()
        // Inject a check-in without requesting or granting any device permission.
        backend.queueVisit("visit.checkIn", null, null, null, "planned-1", "outlet-1", emptyList(), null, null, null, null, null)
        rule.onNodeWithTag("visit-back").performClick()
        rule.onNodeWithTag("diagnostic-open").performScrollTo().performClick()
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("call-sheet-open").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("call-sheet-open").performScrollTo().performClick()
        rule.onNodeWithTag("call-sheet-save").assertIsNotEnabled()
        rule.onNodeWithTag("call-sheet-products").performScrollToNode(hasTestTag("call-sheet-product-1-order"))
        // Fields stay disabled while the app's own start-up refresh is still running.
        rule.waitUntil(10_000) { runCatching { rule.onNodeWithTag("call-sheet-product-1-order").assertIsEnabled() }.isSuccess }
        rule.onNodeWithTag("call-sheet-product-1-order").performTextInput("24")
        rule.onNodeWithTag("call-sheet-product-1-beginningInventory").performTextInput("0")
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        rule.onNodeWithTag("call-sheet-save").assertIsEnabled().performClick()
        rule.waitUntil(10_000) { backend.visitStates().count { it.first.kind == "visit.activity" } == 1 }
        rule.onNodeWithTag("call-sheet-products").performScrollToNode(hasTestTag("call-sheet-status"))
        rule.onNodeWithTag("call-sheet-status").assertTextContains("Queued", substring = true)
        rule.onNodeWithTag("call-sheet-save").assertIsNotEnabled()
        val reopened = scoped()
        try { runBlocking {
            val activity = JSONObject(reopened.history().last().first.serializedOperation).getJSONObject("payload").getJSONObject("activity")
            assertEquals("call_sheet", activity.getString("kind"))
            assertEquals(1, activity.getJSONArray("lines").length())
            val line = activity.getJSONArray("lines").getJSONObject(0)
            assertEquals(24, line.getInt("order")); assertEquals(0, line.getInt("beginningInventory"))
            assertEquals(JSONObject.NULL, line.get("take"))
        } } finally { reopened.close() }
        rule.onNodeWithTag("call-sheet-products").performScrollToNode(hasTestTag("call-sheet-product-1-order"))
        // Inputs re-enable once the save finishes re-reading the call (busy covers the whole save).
        rule.waitUntil(10_000) { runCatching { rule.onNodeWithTag("call-sheet-product-1-order").assertIsEnabled() }.isSuccess }
        rule.onNodeWithTag("call-sheet-product-1-order").performTextInput("5")
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        rule.onNodeWithTag("call-sheet-save").performClick()
        rule.waitUntil(10_000) { backend.visitStates().count { it.first.kind == "visit.activity" } == 2 }
    }
    /** ANA-010: a suggestion fills Order only when tapped, stays editable, and nothing queues before Save. */
    @Test fun suggestedOrderIsAcceptedEditedAndNeverQueuedUntilSave() {
        val sheet = CallSheet("outlet-1", 1, CallSheetHeader("Test account", null, null, null, null, null, null,
            null, null, null), listOf(CallSheetProduct("product-1", "SKU-1", "Test product", "PC", null, null),
                CallSheetProduct("product-2", "SKU-2", "Stocked product", "CAN", null, null)))
        val store = scoped()
        runBlocking {
            store.swap(store.stage(ScopedSnapshot("{\"id\":\"test\"}", null, emptyList(), emptyList(),
                emptyList(), emptyList(), listOf(sheet))), "cursor", Long.MAX_VALUE, Long.MAX_VALUE)
        }
        store.close()
        val backend = Backend().apply {
            suggestion = SuggestedOrderView(SuggestedOrder("v1", "2026-09-29", "outlet-1", 8, 7, 1, true, listOf(
                SuggestedLine("product-1", "SKU-1", "Test product", "PC", "suggest", 8.0,
                    listOf("Bought 84 PC in 84 days: 1 a day", "Suggest 8 PC")),
                SuggestedLine("product-2", "SKU-2", "Stocked product", "CAN", "enough_stock", 0.0,
                    listOf("Store stock covers the period")),
                SuggestedLine("product-9", "SKU-9", "Off-sheet product", "PC", "suggest", 3.0, emptyList()))))
        }
        val location = object : VisitLocation {
            override val requiresPermission = false
            override suspend fun fix(): JSONObject? = null
        }
        rule.setContent { FieldApp(AppEnvironment("https://sunpride.cauldnclark.com"),
            dark = false, debug = true, backend = backend, visitLocation = location) }
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("diagnostic-open").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("diagnostic-open").performScrollTo().performClick()
        backend.queueVisit("visit.checkIn", null, null, null, "planned-1", "outlet-1", emptyList(), null, null, null, null, null)
        rule.onNodeWithTag("visit-back").performClick()
        rule.onNodeWithTag("diagnostic-open").performScrollTo().performClick()
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("call-sheet-open").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("call-sheet-open").performScrollTo().performClick()
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("suggested-order-summary").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("suggested-order-summary").assertTextContains("2 product(s) suggested", substring = true)
        rule.onNodeWithText("SKU-9 Off-sheet product — 3 PC").assertExists()
        rule.onNodeWithTag("call-sheet-products").performScrollToNode(hasTestTag("suggestion-product-2"))
        rule.onNodeWithTag("suggestion-product-2").assertTextContains("Enough stock", substring = true)
        rule.onNodeWithTag("call-sheet-products").performScrollToNode(hasTestTag("suggestion-use-product-1"))
        rule.waitUntil(10_000) { runCatching { rule.onNodeWithTag("suggestion-use-product-1").assertIsEnabled() }.isSuccess }
        rule.onNodeWithTag("suggestion-product-1").assertTextContains("Suggested: 8 PC")
        rule.onNodeWithTag("suggestion-use-product-1").performClick()
        rule.onNodeWithTag("call-sheet-products").performScrollToNode(hasTestTag("call-sheet-product-1-order"))
        rule.onNodeWithTag("call-sheet-product-1-order").assertTextContains("8")
        // Accepting queued nothing: the outbox still holds only the check-in.
        assertEquals(listOf("visit.checkIn"), backend.visitStates().map { it.first.kind })
        rule.onNodeWithTag("call-sheet-product-1-order").performTextClearance()
        rule.onNodeWithTag("call-sheet-product-1-order").performTextInput("6")
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        assertEquals(listOf("visit.checkIn"), backend.visitStates().map { it.first.kind })
        rule.onNodeWithTag("call-sheet-save").assertIsEnabled().performClick()
        rule.waitUntil(10_000) { backend.visitStates().count { it.first.kind == "visit.activity" } == 1 }
        val reopened = scoped()
        try { runBlocking {
            val lines = JSONObject(reopened.history().last().first.serializedOperation).getJSONObject("payload")
                .getJSONObject("activity").getJSONArray("lines")
            assertEquals(1, lines.length())
            assertEquals(6, lines.getJSONObject(0).getInt("order"))
        } } finally { reopened.close() }
    }
    @Test fun captureOrderDraftOfflineFromTheAccountCatalog() {
        val sheet = CallSheet("outlet-1", 1, CallSheetHeader("Test account", null, null, null, null, null, null, null, null, "SRP"),
            listOf(CallSheetProduct("product-1", "SKU-1", "Sunpride Hotdog 1kg", "PC", "4800000000017", "₱189.00"),
                CallSheetProduct("product-2", "SKU-2", "Holiday Corned Beef 150g", "CAN", null, null)))
        val outlet = JSONObject().put("id", "outlet-1").put("name", "Test outlet").put("routeId", "route-1")
            .put("customerId", "customer-1").put("territoryId", "territory-1").put("territoryCode", "PASIG-01")
        val store = scoped()
        runBlocking {
            store.swap(store.stage(ScopedSnapshot("{\"id\":\"test\"}", null, emptyList(),
                listOf(SnapshotItem("outlet-1", outlet.toString())),
                listOf(SnapshotItem("customer-1", "{\"id\":\"customer-1\",\"code\":\"CUST-1\"}")), emptyList(),
                listOf(sheet))), "cursor", Long.MAX_VALUE, Long.MAX_VALUE)
        }
        store.close()
        val backend = Backend()
        val location = object : VisitLocation { override val requiresPermission = false; override suspend fun fix(): JSONObject? = null }
        rule.setContent { FieldApp(AppEnvironment("https://sunpride.cauldnclark.com"),
            dark = false, debug = true, backend = backend, visitLocation = location) }
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("diagnostic-open").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("diagnostic-open").performScrollTo().performClick()
        backend.queueVisit("visit.checkIn", null, null, null, "planned-1", "outlet-1", emptyList(), null, null, null, null, null)
        rule.onNodeWithTag("visit-back").performClick()
        rule.onNodeWithTag("diagnostic-open").performScrollTo().performClick()
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("order-new").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("order-new").performScrollTo().performClick()
        rule.onNodeWithTag("order-title").assertTextContains("Add order")
        rule.onNodeWithTag("order-save").assertIsNotEnabled()
        rule.waitForIdle(); Thread.sleep(350)
        com.sunpride.field.captureCalmScreenshot("light-order-new")
        rule.onNodeWithTag("order-search").performTextInput("corned")
        rule.waitUntil(5_000) { rule.onAllNodesWithTag("order-qty-product-1").fetchSemanticsNodes().isEmpty() }
        androidx.test.espresso.Espresso.closeSoftKeyboard() // hide the keyboard so the list stops relaying out
        rule.waitForIdle()
        rule.onNodeWithTag("order-products").performScrollToNode(hasTestTag("order-qty-product-2"))
        rule.onNodeWithTag("order-qty-product-2").performTextInput("12")
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        rule.onNodeWithTag("order-count").assertTextContains("1 of 2 products", substring = true)
        rule.onNodeWithTag("order-save").assertIsEnabled().performClick()
        rule.waitUntil(10_000) { backend.orderDrafts().size == 1 }
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("order-saved").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("order-association").assertTextContains("Customer CUST-1 · Territory PASIG-01")
        val draft = backend.orderDrafts().single()
        assertEquals(listOf("SKU-2" to 12), draft.lines.map { it.code to it.quantity })
        assertEquals("CAN", draft.lines.single().uom)
        assertEquals("territory-1", draft.territoryId); assertEquals("route-1", draft.routeId)
        // Drafts never enter the outbox: only the injected check-in is queued.
        assertEquals(1, backend.visitStates().size)
        rule.runOnUiThread {
            androidx.core.view.WindowCompat.getInsetsController(rule.activity.window,
                rule.activity.window.decorView).isAppearanceLightStatusBars = true
        }
        rule.waitForIdle(); Thread.sleep(350)
        com.sunpride.field.captureCalmScreenshot("light-order-draft")
        rule.onNodeWithTag("visit-back").performClick()
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("order-draft").fetchSemanticsNodes().size == 1 }
        rule.onNodeWithTag("order-draft").performScrollTo().assertTextContains("1 product", substring = true).performClick()
        rule.onNodeWithTag("order-title").assertTextContains("Edit order")
        rule.onNodeWithTag("order-products").performScrollToNode(hasTestTag("order-qty-product-1"))
        rule.onNodeWithTag("order-qty-product-1").performTextInput("3")
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        rule.onNodeWithTag("order-save").performClick()
        rule.waitUntil(10_000) { backend.orderDrafts().single().lines.size == 2 }
        assertEquals(draft.draftId, backend.orderDrafts().single().draftId)
        rule.waitUntil(10_000) { runCatching { rule.onNodeWithTag("order-discard").assertIsEnabled() }.isSuccess }
        rule.onNodeWithTag("order-discard").performClick()
        rule.waitUntil(10_000) { backend.orderDrafts().isEmpty() }
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("order-new").fetchSemanticsNodes().isNotEmpty() }
    }
    /** FLD-110: an invalid Qty in a long catalogue says why on screen, next to the box and above the disabled Save. */
    @Test fun invalidQuantityShowsTheWholeNumberRuleOnScreen() {
        val products = (1..40).map { CallSheetProduct("product-$it", "SKU-$it", "Product $it", "PC", null, "₱10.00") }
        val sheet = CallSheet("outlet-1", 1, CallSheetHeader("Test account", null, null, null, null, null, null, null, null, "SRP"), products)
        val outlet = JSONObject().put("id", "outlet-1").put("name", "Test outlet").put("routeId", "route-1")
            .put("customerId", "customer-1").put("territoryId", "territory-1").put("territoryCode", "PASIG-01")
        val store = scoped()
        runBlocking {
            store.swap(store.stage(ScopedSnapshot("{\"id\":\"test\"}", null, emptyList(),
                listOf(SnapshotItem("outlet-1", outlet.toString())),
                listOf(SnapshotItem("customer-1", "{\"id\":\"customer-1\",\"code\":\"CUST-1\"}")), emptyList(),
                listOf(sheet))), "cursor", Long.MAX_VALUE, Long.MAX_VALUE)
        }
        store.close()
        val backend = Backend()
        val location = object : VisitLocation { override val requiresPermission = false; override suspend fun fix(): JSONObject? = null }
        rule.setContent { FieldApp(AppEnvironment("https://sunpride.cauldnclark.com"),
            dark = false, debug = true, backend = backend, visitLocation = location) }
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("diagnostic-open").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("diagnostic-open").performScrollTo().performClick()
        backend.queueVisit("visit.checkIn", null, null, null, "planned-1", "outlet-1", emptyList(), null, null, null, null, null)
        rule.onNodeWithTag("visit-back").performClick()
        rule.onNodeWithTag("diagnostic-open").performScrollTo().performClick()
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("order-new").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("order-new").performScrollTo().performClick()
        for (bad in listOf("2.5", "0", "100000")) {
            rule.onNodeWithTag("order-products").performScrollToNode(hasTestTag("order-qty-product-1"))
            rule.onNodeWithTag("order-qty-product-1").performTextClearance()
            rule.onNodeWithTag("order-qty-product-1").performTextInput(bad)
            androidx.test.espresso.Espresso.closeSoftKeyboard()
            rule.waitForIdle()
            rule.onNodeWithTag("order-invalid").assertIsDisplayed().assertTextEquals("Use whole numbers from 1 to 99,999.")
            rule.onNodeWithTag("order-qty-error-product-1").assertIsDisplayed()
            rule.onNodeWithTag("order-save").assertIsNotEnabled()
        }
        rule.onNodeWithTag("order-qty-product-1").performTextClearance()
        rule.onNodeWithTag("order-qty-product-1").performTextInput("2")
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        rule.waitForIdle()
        assertTrue(rule.onAllNodesWithTag("order-invalid").fetchSemanticsNodes().isEmpty())
        rule.onNodeWithTag("order-save").assertIsEnabled()
    }
    /** SP-0088: account terms survive Room reopen; switch selling units, review credit and send despite warning. */
    @Test fun pricedOrderSwitchesUnitAndShowsAdvisoryCreditAboveThePhoneNavigationBar() {
        val sheet = CallSheet("outlet-1", 1, CallSheetHeader("Test account", null, null, null, null, null, null, null, null, null),
            listOf(CallSheetProduct("product-1", "SKU-1", "Corned beef", "CAN", null, null)))
        val terms = OrderTerms("outlet-1", OrderPriceList("sample", "SAMPLE", "General trade", "PHP", true),
            listOf(OrderUnit("product-1", "CAN", 4525), OrderUnit("product-1", "CS", 105325)))
        val summary = AccountSummary("outlet-1", "2026-10-02", "available", 10000, null, AccountOpenOrders(1, 1000))
        val outlet = JSONObject().put("id", "outlet-1").put("name", "Test outlet").put("routeId", JSONObject.NULL)
            .put("orderTerms", OrderTermsCodec.encode(terms)).put("accountSummary", AccountSummaryCodec.encode(summary))
        val store = scoped()
        try { runBlocking {
            store.swap(store.stage(ScopedSnapshot("{\"id\":\"test\"}", null, emptyList(),
                listOf(SnapshotItem("outlet-1", outlet.toString())), emptyList(), emptyList(), listOf(sheet))),
                "cursor", Long.MAX_VALUE, Long.MAX_VALUE)
        } } finally { store.close() }
        val backend = Backend()
        val location = object : VisitLocation { override val requiresPermission = false; override suspend fun fix(): JSONObject? = null }
        rule.setContent { FieldApp(AppEnvironment("https://sunpride.cauldnclark.com"),
            dark = false, debug = true, backend = backend, visitLocation = location) }
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("diagnostic-open").fetchSemanticsNodes().isNotEmpty() }
        backend.queueVisit("visit.checkIn", null, null, null, "planned-1", "outlet-1", emptyList(), null, null, null, null, null)
        rule.onNodeWithTag("diagnostic-open").performScrollTo().performClick()
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("order-new").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("order-new").performScrollTo().performClick()
        rule.onNodeWithTag("order-products").performScrollToNode(hasTestTag("order-price-product-1"))
        rule.onNodeWithTag("order-price-product-1").assertTextContains("₱45.25 / CAN")
        rule.onNodeWithTag("order-products").performScrollToNode(hasTestTag("order-unit-product-1-CS"))
        rule.onNodeWithTag("order-unit-product-1-CS").assertIsEnabled().performClick()
        rule.onNodeWithTag("order-price-product-1").assertTextContains("₱1,053.25 / CS")
        rule.onNodeWithTag("order-qty-product-1").performTextInput("1")
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        rule.onNodeWithTag("order-save").assertIsEnabled().performClick()
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("order-review").fetchSemanticsNodes().isNotEmpty() }
        assertEquals("CS", backend.orderDrafts().single().lines.single().uom)
        assertEquals(105325L, backend.orderDrafts().single().lines.single().unitPriceMinor)
        rule.onNodeWithTag("order-review").performClick()
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("order-credit").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("order-line-amount-product-1").assertTextContains("₱1,053.25")
        rule.onNodeWithTag("order-amount").assertTextContains("₱1,053.25")
        rule.onNodeWithTag("order-sample-prices").assertTextContains("Sample prices")
        rule.onNodeWithTag("order-credit").performScrollTo().assertTextContains(
            "Over the customer's credit limit by ₱963.25. You can still send it; the office must approve.", substring = true)
        rule.onNodeWithTag("order-submit").assertIsEnabled()
        // Physical Galaxy three-button navigation: the pinned button must clear the safe drawing inset.
        val bounds = rule.onNodeWithTag("order-submit").fetchSemanticsNode().boundsInWindow
        rule.runOnUiThread {
            val view = rule.activity.window.decorView
            val insets = androidx.core.view.ViewCompat.getRootWindowInsets(view)!!
            val safe = insets.getInsets(androidx.core.view.WindowInsetsCompat.Type.systemBars())
            org.junit.Assert.assertTrue(bounds.bottom <= view.height - safe.bottom)
            org.junit.Assert.assertTrue(bounds.top >= safe.top)
        }
        rule.onNodeWithTag("order-submit").performClick()
        rule.waitUntil(10_000) { backend.orderDrafts().single().submittedRequestId != null }
        val activity = JSONObject(backend.visitStates().single { it.first.kind == "visit.activity" }.first.serializedOperation)
            .getJSONObject("payload").getJSONObject("activity")
        val line = activity.getJSONArray("lines").getJSONObject(0)
        assertEquals("CS", line.getString("uom"))
        assertEquals(setOf("productId", "uom", "quantity"), line.keys().asSequence().toSet())
    }
    /** SP-0060: save → review totals and checks → send queues one order; the order then shows its status. */
    @Test fun reviewAndSendOrderQueuesItOnceAndShowsStatus() {
        val sheet = CallSheet("outlet-1", 1, CallSheetHeader("Test account", null, null, null, null, null, null, null, null, "SRP"),
            listOf(CallSheetProduct("product-1", "SKU-1", "Sunpride Hotdog 1kg", "PC", null, null),
                CallSheetProduct("product-2", "SKU-2", "Holiday Corned Beef 150g", "CAN", null, null)))
        val outlet = JSONObject().put("id", "outlet-1").put("name", "Test outlet").put("routeId", "route-1")
            .put("customerId", "customer-1").put("territoryId", "territory-1").put("territoryCode", "PASIG-01")
        val store = scoped()
        runBlocking {
            store.swap(store.stage(ScopedSnapshot("{\"id\":\"test\"}", null, emptyList(),
                listOf(SnapshotItem("outlet-1", outlet.toString())),
                listOf(SnapshotItem("customer-1", "{\"id\":\"customer-1\",\"code\":\"CUST-1\"}")), emptyList(),
                listOf(sheet))), "cursor", Long.MAX_VALUE, Long.MAX_VALUE)
        }
        store.close()
        val backend = Backend()
        val location = object : VisitLocation { override val requiresPermission = false; override suspend fun fix(): JSONObject? = null }
        rule.setContent { FieldApp(AppEnvironment("https://sunpride.cauldnclark.com"),
            dark = false, debug = true, backend = backend, visitLocation = location) }
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("diagnostic-open").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("diagnostic-open").performScrollTo().performClick()
        backend.queueVisit("visit.checkIn", null, null, null, "planned-1", "outlet-1", emptyList(), null, null, null, null, null)
        rule.onNodeWithTag("visit-back").performClick()
        rule.onNodeWithTag("diagnostic-open").performScrollTo().performClick()
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("order-new").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("order-new").performScrollTo().performClick()
        rule.onNodeWithTag("order-products").performScrollToNode(hasTestTag("order-qty-product-1"))
        rule.onNodeWithTag("order-qty-product-1").performTextInput("24")
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        rule.onNodeWithTag("order-products").performScrollToNode(hasTestTag("order-qty-product-2"))
        rule.onNodeWithTag("order-qty-product-2").performTextInput("12")
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        rule.onNodeWithTag("order-save").assertIsEnabled().performClick()
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("order-review").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("order-review").performClick()
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("order-check-ok").fetchSemanticsNodes().size == 5 }
        rule.onNodeWithTag("order-review-title").assertTextContains("Review order")
        rule.onNodeWithTag("order-totals").assertTextContains("2 products · 24 PC · 12 CAN")
        rule.onNodeWithTag("order-amount").assertTextContains("₱0.00")
        rule.onNodeWithTag("order-office-lines").assertTextContains("+ 2 lines priced by the office")
        rule.onNodeWithTag("order-status").assertTextContains("Draft · not sent")
        rule.waitForIdle(); Thread.sleep(350)
        com.sunpride.field.captureCalmScreenshot("light-order-review")
        rule.onNodeWithTag("order-submit").assertIsEnabled().performClick()
        rule.waitUntil(10_000) { backend.visitStates().any { it.first.kind == "visit.activity" } }
        rule.waitUntil(10_000) { runCatching { rule.onNodeWithTag("order-status").assertTextContains("Waiting to send") }.isSuccess }
        rule.onNodeWithTag("order-submit").assertDoesNotExist()
        rule.waitForIdle(); Thread.sleep(350)
        com.sunpride.field.captureCalmScreenshot("light-order-sent")
        val queued = backend.visitStates().single { it.first.kind == "visit.activity" }.first
        val activity = JSONObject(queued.serializedOperation).getJSONObject("payload").getJSONObject("activity")
        assertEquals("order_intent", activity.getString("kind"))
        assertEquals(listOf("product-1" to 24, "product-2" to 12), (0 until activity.getJSONArray("lines").length()).map {
            activity.getJSONArray("lines").getJSONObject(it).let { l -> l.getString("productId") to l.getInt("quantity") } })
        assertEquals(queued.requestId, backend.orderDrafts().single().submittedRequestId)
        // Back closes the sent order; the visit lists it with its status and nothing is left unsent.
        rule.onNodeWithTag("visit-back").performClick()
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("order-sent").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("order-sent").performScrollTo().assertTextContains("Waiting to send", substring = true)
        rule.onNodeWithTag("order-unsent").assertDoesNotExist()
        rule.onNodeWithTag("activity-order_intent").assertDoesNotExist() // no office rule asks for an order here
        assertEquals(2, backend.visitStates().size)
    }
    /** SP-0412: real Compose + encrypted store; the office response is an explicit fixture. */
    @Test fun officeReviewShowsMissingPlanAndNextStepWithoutAnotherSendButton() {
        val sheet = CallSheet("outlet-1", 1, CallSheetHeader("Test account", null, null, null, null, null, null, null, null, "SRP"),
            listOf(CallSheetProduct("product-1", "SKU-1", "Test product", "PC", null, null)))
        val outlet = JSONObject().put("id", "outlet-1").put("name", "Test outlet")
            .put("customerId", "customer-1")
        val store = scoped()
        runBlocking {
            store.swap(store.stage(ScopedSnapshot("{\"id\":\"test\"}", null, emptyList(),
                listOf(SnapshotItem("outlet-1", outlet.toString())),
                listOf(SnapshotItem("customer-1", "{\"id\":\"customer-1\",\"code\":\"CUST-1\"}")), emptyList(),
                listOf(sheet))), "cursor", Long.MAX_VALUE, Long.MAX_VALUE)
        }
        store.close()
        val backend = Backend()
        backend.queueVisit("visit.checkIn", null, null, null, "planned-1", "outlet-1", emptyList(), null, null, null, null, null)
        val check = backend.visitStates().single().first
        val draft = backend.saveOrderDraft(null, check.clientVisitId, check.requestId, listOf("product-1" to 1))
        backend.submitOrderDraft(draft.draftId, check.requestId)
        val reason = "Salesman has no approved coverage plan for the order's month. Approve the plan for that month before retrying."
        backend.sales = com.sunpride.field.ui.today.DaySalesView(com.sunpride.field.ui.today.DaySales(
            draft.serviceDate, null, 0, null, null, 0, null,
            orderDecisions = mapOf(draft.draftId to com.sunpride.field.ui.today.OrderDecision("office_review", reason))))
        val location = object : VisitLocation { override val requiresPermission = false; override suspend fun fix(): JSONObject? = null }
        rule.setContent { FieldApp(AppEnvironment("http://127.0.0.1:5000"),
            dark = false, debug = true, backend = backend, visitLocation = location) }
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("diagnostic-open").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("diagnostic-open").performScrollTo().performClick()
        rule.onNodeWithTag("order-sent").performScrollTo().assertTextContains("Waiting for office action", substring = true).performClick()
        rule.onNodeWithTag("order-status").assertTextContains("Waiting for office action")
        rule.onNodeWithTag("order-office-review-reason").performScrollTo().assertTextContains(reason)
        rule.onNodeWithText("Ask the office to check Work > Orders and retry this order after setup. Do not send another copy.")
            .performScrollTo().assertIsDisplayed()
        rule.onNodeWithTag("order-submit").assertDoesNotExist()
        rule.onNodeWithTag("order-edit").assertDoesNotExist()
        assertEquals(2, backend.visitStates().size)
        rule.waitForIdle()
        androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot()?.let { image ->
            context.openFileOutput("sp412-office-review.png", android.content.Context.MODE_PRIVATE).use {
                image.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it)
            }
            image.recycle()
        } ?: error("Phone screenshot unavailable")
    }

    @After fun cleanup() {
        KeystoreDeviceKey.delete(alias)
        PhotoCameraSeam.fake = null
        java.security.KeyStore.getInstance("AndroidKeyStore").apply { load(null) }.deleteEntry("diagnostic-photo-ui-test")
    }
    /** AND-016: a typed photo is sealed on the phone during the call and End does not wait for its upload. */
    @Test fun visitPhotoIsSavedOfflineAndEndIsNotBlocked() {
        val jpeg = byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 1, 2, 3, 0xFF.toByte(), 0xD9.toByte())
        PhotoCameraSeam.fake = { jpeg }
        val store = scoped()
        runBlocking {
            store.swap(store.stage(ScopedSnapshot("{\"id\":\"test\"}", null, emptyList(), emptyList(),
                emptyList(), emptyList(), photoTypes = listOf(PhotoType("storefront", "Store front"),
                    PhotoType("shelf_display", "Shelf and display")))), "cursor", Long.MAX_VALUE, Long.MAX_VALUE)
        }
        store.close()
        val backend = Backend()
        val location = object : VisitLocation {
            override val requiresPermission = false
            override suspend fun fix(): JSONObject? = null
        }
        rule.setContent { FieldApp(AppEnvironment("https://sunpride.cauldnclark.com"),
            dark = false, debug = true, backend = backend, visitLocation = location) }
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("diagnostic-open").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("diagnostic-open").performScrollTo().performClick()
        rule.onNodeWithTag("photo-open").assertDoesNotExist() // no photos before Start
        backend.queueVisit("visit.checkIn", null, null, null, "planned-1", "outlet-1", emptyList(), null, null, null, null, null)
        rule.onNodeWithTag("visit-back").performClick()
        rule.onNodeWithTag("diagnostic-open").performScrollTo().performClick()
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("photo-open").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("photo-open").performScrollTo().performClick()
        rule.onNodeWithTag("photo-take").assertIsNotEnabled() // type first
        rule.onNodeWithTag("photo-type-shelf_display").performScrollTo().performClick()
        rule.onNodeWithTag("photo-take").assertIsEnabled().performClick()
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("visit-photo").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("visit-photo").performScrollTo().assertTextContains("Shelf and display", substring = true)
        rule.onNodeWithTag("visit-photo").assertTextContains("Saved on phone", substring = true)
        val saved = scoped()
        val row = try { runBlocking { saved.pendingPhotos().single() } } finally { saved.close() }
        assertEquals("shelf_display", row.photoType)
        assertEquals(EvidencePhotos.sha256Hex(jpeg), row.sha256)
        org.junit.Assert.assertArrayEquals(jpeg, backend.photoFiles.read(row.localId))
        assertEquals(listOf("visit.checkIn"), backend.visitStates().map { it.first.kind })
        // End with the photo still waiting (no network in this test): nothing blocks it.
        rule.onNodeWithTag("diagnostic-outcome").performScrollTo().performClick() // completed
        rule.waitUntil(10_000) { runCatching { rule.onNodeWithTag("diagnostic-checkout").assertIsEnabled() }.isSuccess }
        rule.onNodeWithTag("diagnostic-checkout").performClick()
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("diagnostic-confirm-end").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("diagnostic-confirm-end").performClick()
        rule.waitUntil(10_000) { backend.visitStates().any { it.first.kind == "visit.checkOut" } }
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("result-photos").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("result-photos").performScrollTo().assertTextContains("1 waiting to upload", substring = true)
        rule.onNodeWithTag("photo-open").assertDoesNotExist() // no new photos after End
        backend.photoFiles.delete(row.localId)
    }
    /** AND-013: an unplanned multi-purpose visit fills the backend-required forms before a completed End. */
    @Test fun unplannedMultiIntentVisitRequiresRuleFormsBeforeCompletedEnd() {
        val rules = listOf(
            ActivityRule("merchandise", "rule:1", listOf(RuleActivity("merchandising", true), RuleActivity("price_check", false))),
            ActivityRule("complaint", "rule:2", listOf(RuleActivity("note", true))))
        val store = scoped()
        runBlocking {
            store.swap(store.stage(ScopedSnapshot("{\"id\":\"test\"}", null, emptyList(), emptyList(), emptyList(),
                emptyList(), activityRules = rules)), "cursor", System.currentTimeMillis() + 120_000,
                System.currentTimeMillis() + 120_000)
            assertEquals(rules, store.activityRules()) // survives Room staging/promotion
        }
        store.close()
        val backend = Backend(emptyList(), listOf(VisitDisplay("Walk-in outlet", "Unplanned", "Reason required", "outlet-9")))
        val location = object : VisitLocation { override val requiresPermission = false; override suspend fun fix(): JSONObject? = null }
        rule.setContent { FieldApp(AppEnvironment("https://sunpride.cauldnclark.com"),
            dark = false, debug = true, backend = backend, visitLocation = location) }
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("unplanned-open").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("unplanned-open").performScrollTo().performClick()
        rule.onNodeWithTag("unplanned-reason").assertDoesNotExist()
        rule.onNodeWithTag("diagnostic-checkin").assertIsNotEnabled() // no purpose chosen yet
        rule.onNodeWithTag("intent-merchandise").performScrollTo().performClick()
        rule.onNodeWithTag("intent-complaint").performScrollTo().performClick()
        rule.waitUntil(10_000) { runCatching { rule.onNodeWithTag("diagnostic-checkin").assertIsEnabled() }.isSuccess }
        rule.onNodeWithTag("diagnostic-checkin").performClick()
        rule.waitUntil(10_000) { backend.visitStates().size == 1 }
        val start = JSONObject(backend.visitStates().single().first.serializedOperation).getJSONObject("payload")
        assertEquals("""["merchandise","complaint"]""", start.getJSONArray("intents").toString())
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("activity-merchandising").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("visit-intents").assertTextContains("Merchandise, Complaint", substring = true)
        rule.onNodeWithTag("activity-note").assertTextContains("Required", substring = true)
        rule.onNodeWithTag("diagnostic-outcome").performScrollTo().performClick() // completed
        rule.onNodeWithTag("activities-missing").performScrollTo().assertTextContains("Merchandising", substring = true)
        rule.onNodeWithTag("diagnostic-checkout").assertIsNotEnabled()
        rule.onNodeWithTag("activity-merchandising").performScrollTo().performClick()
        rule.onNodeWithTag("activity-form-title").assertTextContains("Merchandising")
        rule.onNodeWithTag("activity-save").assertIsNotEnabled()
        // Form inputs stay disabled until Start finishes re-reading the call and today's list (busy covers
        // the whole Start). On a real phone that encrypted re-read outlasts the tap, so wait like the call sheet.
        rule.waitUntil(10_000) { runCatching {
            rule.onNodeWithTag("activity-display-needs_action").assertIsEnabled()
            rule.onNodeWithTag("activity-text").assertIsEnabled()
        }.isSuccess }
        rule.onNodeWithTag("activity-display-needs_action").performScrollTo().performClick()
        rule.onNodeWithTag("activity-text").performScrollTo().performTextInput("Re-faced shelf")
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        rule.onNodeWithTag("activity-save").assertIsEnabled().performClick()
        rule.waitUntil(10_000) { backend.visitStates().size == 2 }
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("diagnostic-note").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("diagnostic-note").performScrollTo().performTextInput("Damaged cans reported")
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        // Add note is held while the saved activity's re-read finishes; a tap on a disabled button is dropped.
        rule.waitUntil(10_000) { runCatching { rule.onNodeWithTag("diagnostic-add-note").assertIsEnabled() }.isSuccess }
        rule.onNodeWithTag("diagnostic-add-note").performScrollTo().performClick()
        rule.waitUntil(10_000) { backend.visitStates().size == 3 }
        // The outcome is chosen on the visit screen; opening a form screen leaves it, so choose again.
        rule.onNodeWithTag("diagnostic-outcome").performScrollTo().performClick() // completed
        rule.waitUntil(10_000) { runCatching { rule.onNodeWithTag("diagnostic-checkout").assertIsEnabled() }.isSuccess }
        rule.onNodeWithTag("activities-missing").assertDoesNotExist()
        rule.onNodeWithTag("diagnostic-checkout").performClick()
        // AND-017: End is reviewed first; nothing is queued until the person confirms.
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("end-review").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("end-review-activities").performScrollTo().assertTextContains("Merchandising, Note", substring = true)
        assertEquals(3, backend.visitStates().size)
        rule.onNodeWithTag("diagnostic-confirm-end").performClick()
        rule.waitUntil(10_000) { backend.visitStates().size == 4 }
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("visit-result").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("result-outcome").performScrollTo().assertTextContains("Completed", substring = true)
        rule.onNodeWithTag("diagnostic-note").assertDoesNotExist() // final: nothing more can be added
        val activity = JSONObject(backend.visitStates()[1].first.serializedOperation).getJSONObject("payload").getJSONObject("activity")
        assertEquals(mapOf("kind" to "merchandising", "displayCondition" to "needs_action", "actionTaken" to "Re-faced shelf"),
            activity.keys().asSequence().associateWith { activity.get(it) })
        assertEquals(listOf("visit.checkIn", "visit.activity", "visit.activity", "visit.checkOut"),
            backend.visitStates().map { it.first.kind })
    }
    @Test fun queuesCheckInAndCheckOutOfflineWithoutPhoneLocationPermission() = runScenario(false)
    @Test fun darkVisitScreenshot() = runScenario(true)
    @Test fun nextStoreStartIsDisabledUntilCurrentCallEndsWithProductivity() {
        val first = VisitDisplay("First", "Planned", "Scheduled", "first", "p-first", sequence = 0)
        val next = VisitDisplay("Next", "Planned", "Scheduled", "next", "p-next", sequence = 1)
        val backend = Backend(listOf(next, first))
        val store = scoped()
        val day = java.time.LocalDate.now(java.time.ZoneId.of("Asia/Manila")).toString()
        runBlocking {
            val plans = listOf(next, first).map { v -> SnapshotItem(v.plannedVisitId!!, JSONObject()
                .put("id", v.plannedVisitId).put("outletId", v.outletId).put("serviceDate", day)
                .put("sequence", v.sequence).toString(), day) }
            store.swap(store.stage(ScopedSnapshot("{}", null, plans, emptyList(), emptyList(), emptyList())),
                "cursor", System.currentTimeMillis() + 120_000, System.currentTimeMillis() + 120_000)
        }
        store.close()
        val location = object : VisitLocation { override val requiresPermission = false; override suspend fun fix(): JSONObject? = null }
        rule.setContent { FieldApp(AppEnvironment("https://sunpride.cauldnclark.com"),
            dark = false, debug = true, backend = backend, visitLocation = location) }
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("diagnostic-open").fetchSemanticsNodes().size == 2 }
        rule.onAllNodesWithTag("diagnostic-open")[0].assertTextContains("First", substring = true)
        rule.onAllNodesWithTag("diagnostic-open")[1].performScrollTo().performClick()
        rule.onNodeWithTag("diagnostic-checkin").assertIsNotEnabled()
        rule.onNodeWithTag("start-blocked").assertTextContains("Visit customers in plan order")
        rule.onNodeWithTag("visit-back").performClick()
        rule.onAllNodesWithTag("diagnostic-open")[0].performScrollTo().performClick()
        // Start stays disabled while the launch sync is still running; a tap on a disabled button is dropped.
        rule.waitUntil(10_000) { runCatching { rule.onNodeWithTag("diagnostic-checkin").assertIsEnabled() }.isSuccess }
        rule.onNodeWithTag("diagnostic-checkin").performClick()
        rule.waitUntil(10_000) { backend.visitStates().size == 1 }
        rule.onNodeWithTag("visit-back").performClick()
        rule.onAllNodesWithTag("diagnostic-open")[1].performScrollTo().performClick()
        rule.onNodeWithTag("diagnostic-checkin").assertIsNotEnabled()
        rule.onNodeWithTag("start-blocked").assertTextContains("Finish the open call first")
        rule.onNodeWithTag("visit-back").performClick()
        rule.onAllNodesWithTag("diagnostic-open")[0].performScrollTo().performClick()
        rule.onNodeWithTag("diagnostic-checkout").assertIsNotEnabled()
        rule.onNodeWithTag("diagnostic-outcome").performScrollTo().performClick() // completed
        rule.onNodeWithTag("diagnostic-outcome").performClick() // nonproductive
        rule.onNodeWithTag("diagnostic-checkout").assertIsNotEnabled()
        rule.onNodeWithTag("diagnostic-reason").performScrollTo().performTextInput("other")
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        rule.onNodeWithTag("diagnostic-checkout").performClick()
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("diagnostic-confirm-end").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("end-review-outcome").performScrollTo().assertTextContains("Not productive · other", substring = true)
        rule.onNodeWithTag("diagnostic-confirm-end").performClick()
        rule.waitUntil(10_000) { backend.visitStates().size == 2 }
        rule.onNodeWithTag("visit-back").performClick()
        rule.onAllNodesWithTag("diagnostic-open")[1].performScrollTo().performClick()
        rule.waitUntil(10_000) { runCatching { rule.onNodeWithTag("diagnostic-checkin").assertIsEnabled() }.isSuccess }
    }
    /** SP-0410: a previously refused End is recoverable through the real UI and encrypted store after reopen.
     * Transport/office responses are deliberately seeded, not a live-service proof. */
    @Test fun refusedEndAfterReceivedOrderCanFinishAndStartTheNextStore() {
        val first = VisitDisplay("Sample review store", "Planned", "Scheduled", "first", "p-first", sequence = 0)
        val next = VisitDisplay("Sample next store", "Planned", "Scheduled", "next", "p-next", sequence = 1)
        val day = java.time.LocalDate.now(java.time.ZoneId.of("Asia/Manila")).toString()
        val backend = object : Backend(listOf(first, next)) {
            override fun today(deviceId: String, signer: DeviceSigner, sync: Boolean): TodayData {
                val data = super.today(deviceId, signer, sync)
                val rows = visitStates()
                // Match the real backend's Room-history projection, not permanently Scheduled fixture rows.
                return data.copy(visits = data.visits.map { visit ->
                    val call = VisitCallRules.related(visit.plannedVisitId, visit.outletId, day, rows)
                    visit.copy(status = when {
                        VisitCallRules.closed(call) -> "Done"
                        VisitCallRules.started(call) -> "In progress"
                        else -> visit.status
                    })
                })
            }
        }
        val sheet = CallSheet("first", 1, CallSheetHeader("Sample review store", "Sample address", "Buyer",
            "Contact", "Account lead", null, "Distributor", "Wednesday", null, "SRP"),
            listOf(CallSheetProduct("sample-product", "SAMPLE", "Sample product", "PC", null, null)))
        val seed = scoped()
        runBlocking {
            val plans = listOf(first, next).map { v -> SnapshotItem(v.plannedVisitId!!, JSONObject()
                .put("id", v.plannedVisitId).put("outletId", v.outletId).put("serviceDate", day).put("sequence", v.sequence).toString(), day) }
            seed.swap(seed.stage(ScopedSnapshot("{}", null, plans, listOf(SnapshotItem("first", "{\"id\":\"first\"}")),
                emptyList(), emptyList(), listOf(sheet))), "cursor", Long.MAX_VALUE, Long.MAX_VALUE)
        }
        seed.close()
        backend.queueVisit("visit.checkIn", null, null, null, "p-first", "first", emptyList(), null, null, null, null, null)
        val start = backend.visitStates().single().first
        val initial = scoped()
        lateinit var refused: IntentRow
        lateinit var poisoned: IntentRow
        lateinit var order: IntentRow
        runBlocking {
            val draft = saveOrderDraftIn(initial, null, start.clientVisitId, start.requestId,
                listOf("sample-product" to 2), System.currentTimeMillis())
            com.sunpride.field.orders.submitOrderDraftIn(initial, identity, draft.draftId, start.requestId, System.currentTimeMillis())
            order = initial.history().last().first
            initial.recordAck(start.requestId, "sample-visit", "[]", System.currentTimeMillis())
            initial.recordAck(order.requestId, "sample-order", "[]", System.currentTimeMillis())
            refused = VisitIntentFactory.create(identity, "visit.checkOut", start.clientVisitId, start.requestId,
                order.requestId, null, "first", emptyList(), null, null, "completed", null, null)
            initial.enqueue(refused, System.currentTimeMillis())
            initial.recordRejection(refused.requestId, "invalid_transition", kept = true)
            poisoned = VisitIntentFactory.create(identity, "visit.checkOut", start.clientVisitId, start.requestId,
                refused.requestId, null, "first", emptyList(), null, null, "completed", null, null)
            initial.enqueue(poisoned, System.currentTimeMillis())
            initial.recordRejection(poisoned.requestId, "dependency_missing")
        }
        initial.close()
        val location = object : VisitLocation { override val requiresPermission = false; override suspend fun fix(): JSONObject? = null }
        rule.setContent { FieldApp(AppEnvironment("http://127.0.0.1:5020"),
            dark = false, debug = true, backend = backend, visitLocation = location) }
        rule.waitUntil(20_000) { rule.onAllNodesWithTag("diagnostic-open").fetchSemanticsNodes().size == 2 }
        rule.onNode(hasTestTag("diagnostic-open") and androidx.compose.ui.test.hasText(first.outlet)).performScrollTo().performClick()
        rule.waitUntil(20_000) { rule.onAllNodesWithTag("order-sent").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("order-sent").performScrollTo().assertTextContains("Received by office", substring = true)
        rule.onNodeWithTag("diagnostic-outcome-completed").performScrollTo().performClick()
        rule.waitUntil(20_000) { runCatching { rule.onNodeWithTag("diagnostic-checkout").assertIsEnabled() }.isSuccess }
        rule.onNodeWithTag("diagnostic-checkout").performClick()
        rule.waitUntil(20_000) { rule.onAllNodesWithTag("diagnostic-confirm-end").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("diagnostic-confirm-end").performClick()
        rule.waitUntil(20_000) { backend.visitStates().count { it.first.kind == "visit.checkOut" } == 3 }
        val reopened = scoped()
        runBlocking {
            val retry = reopened.history().last().first
            assertEquals(order.requestId, JSONObject(retry.serializedOperation).getJSONArray("dependsOn").getString(0))
            assertEquals(refused.serializedOperation, reopened.intent(refused.requestId)!!.serializedOperation)
            assertEquals(poisoned.serializedOperation, reopened.intent(poisoned.requestId)!!.serializedOperation)
            reopened.recordAck(retry.requestId, "sample-visit", "[]", System.currentTimeMillis())
        }
        reopened.close()
        rule.waitUntil(20_000) { rule.onAllNodesWithTag("visit-result").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("visit-back").performClick()
        rule.waitUntil(20_000) { rule.onAllNodesWithTag("diagnostic-open").fetchSemanticsNodes().size == 2 }
        // The queued End refreshes Today after the encrypted-store write; wait for that projection, not only navigation.
        rule.waitUntil(20_000) { runCatching { rule.onNodeWithTag("today-calls").assertTextContains("1 of 2", substring = true) }.isSuccess }
        rule.onNodeWithTag("today-next-store").assertTextContains(next.outlet, substring = true).performClick()
        rule.onNodeWithTag("diagnostic-title").assertTextContains("Not started", substring = true)
        val beforeStart = checkNotNull(androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot())
        java.io.File(context.getExternalFilesDir(null), "sp410-next-store-ready.png").outputStream().use {
            beforeStart.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it)
        }
        beforeStart.recycle()
        rule.waitUntil(20_000) { runCatching { rule.onNodeWithTag("diagnostic-checkin").assertIsEnabled() }.isSuccess }
        rule.onNodeWithTag("diagnostic-checkin").performClick()
        rule.waitUntil(20_000) { backend.visitStates().count { it.first.kind == "visit.checkIn" } == 2 }
        rule.waitUntil(20_000) { runCatching { rule.onNodeWithTag("diagnostic-title").assertTextContains("In progress", substring = true) }.isSuccess }
        val bitmap = checkNotNull(androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot())
        java.io.File(context.getExternalFilesDir(null), "sp410-next-store.png").outputStream().use {
            bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it)
        }
        bitmap.recycle()
    }

    @Test fun missingLocationNeverBlocksStartOrEnd() = runScenario(false, missingFix = true)
    @Test fun realFusedCaptureReportsMissingPermissionInsteadOfFailing() = runBlocking {
        // The test APK is never granted location; the real capture must explain why there is no fix.
        org.junit.Assume.assumeTrue(androidx.core.content.ContextCompat.checkSelfPermission(context,
            android.Manifest.permission.ACCESS_COARSE_LOCATION) != android.content.pm.PackageManager.PERMISSION_GRANTED)
        assertEquals(LocationCapture.Unavailable(UnavailableReason.PERMISSION_DENIED),
            AndroidVisitLocation(context).captureOrUnavailable())
    }
    private fun runScenario(dark: Boolean, missingFix: Boolean = false) {
        val store = scoped()
        runBlocking {
            store.swap(store.stage(ScopedSnapshot("{\"id\":\"test\"}", null, emptyList(), emptyList(), emptyList(), emptyList())),
                "cursor", System.currentTimeMillis() + 120_000, System.currentTimeMillis() + 120_000)
        }
        store.close()
        val location = object : VisitLocation {
            override val requiresPermission = false
            override suspend fun fix(): JSONObject? = if (missingFix) null else JSONObject().put("latitude", 0).put("longitude", 0)
                // F-024: weak is still recordable; mock is now explicitly refused by the client spec.
                .put("accuracyMeters", 100).put("fixTime", System.currentTimeMillis())
                .put("provider", "gps").put("mockSignal", false)
        }
        rule.setContent { FieldApp(AppEnvironment("https://sunpride.cauldnclark.com"),
            dark = dark, debug = true, backend = Backend(), visitLocation = location) }
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("diagnostic-open").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("diagnostic-open").performScrollTo().performClick()
        rule.runOnUiThread {
            androidx.core.view.WindowCompat.getInsetsController(rule.activity.window,
                rule.activity.window.decorView).isAppearanceLightStatusBars = !dark
        }
        rule.waitUntil(10_000) { runCatching { rule.onNodeWithTag("diagnostic-checkin").assertIsEnabled() }.isSuccess }
        rule.waitForIdle()
        Thread.sleep(350)
        com.sunpride.field.captureCalmScreenshot("${if (dark) "dark" else "light"}-visit-before")
        rule.onNodeWithText("Planned · Not started").assertExists()
        rule.onNodeWithTag("unplanned-toggle").assertDoesNotExist()
        rule.onNodeWithTag("diagnostic-checkin").assertTextContains("Start").performClick()
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("diagnostic-operation").fetchSemanticsNodes().size == 1 }
        rule.onNodeWithTag("diagnostic-operation").assertTextContains("Waiting", substring = true)
        // F-024: weak/missing is recorded and flagged; mock refusal has its own OS-provider regression.
        rule.onNodeWithTag("location-review").performScrollTo().assertTextContains(
            if (missingFix) "Location unavailable · noted for the office" else "weak signal", substring = true)
        rule.onNodeWithTag("diagnostic-checkout").assertTextContains("End call").assertIsNotEnabled()
        rule.onNodeWithTag("diagnostic-outcome").performScrollTo().performClick()
        rule.waitUntil(10_000) { runCatching { rule.onNodeWithTag("diagnostic-checkout").assertIsEnabled() }.isSuccess }
        rule.onNodeWithTag("diagnostic-note").performTextInput("Stock checked")
        rule.onNodeWithTag("diagnostic-add-note").performClick()
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("diagnostic-operation").fetchSemanticsNodes().size == 2 }
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        rule.waitForIdle()
        Thread.sleep(350)
        com.sunpride.field.captureCalmScreenshot("${if (dark) "dark" else "light"}-visit-queued-top")
        rule.onNodeWithTag("visit-bottom-space").performScrollTo()
        rule.runOnUiThread {
            androidx.core.view.WindowCompat.getInsetsController(rule.activity.window,
                rule.activity.window.decorView).isAppearanceLightStatusBars = !dark
        }
        rule.waitForIdle()
        Thread.sleep(350)
        com.sunpride.field.captureCalmScreenshot("${if (dark) "dark" else "light"}-visit-queued")
        // End call is held while the queued note's encrypted re-read finishes; on a busy phone that outlasts
        // the screenshots, and a tap on a disabled button is dropped. Wait like the other call-sheet steps.
        rule.waitUntil(10_000) { runCatching { rule.onNodeWithTag("diagnostic-checkout").assertIsEnabled() }.isSuccess }
        rule.onNodeWithTag("diagnostic-checkout").performClick()
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("diagnostic-confirm-end").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("end-review-back").performClick() // Back keeps the call open and queues nothing
        rule.onNodeWithTag("end-review").assertDoesNotExist()
        rule.waitUntil(10_000) { runCatching { rule.onNodeWithTag("diagnostic-checkout").assertIsEnabled() }.isSuccess }
        rule.onNodeWithTag("diagnostic-checkout").performClick()
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("diagnostic-confirm-end").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("diagnostic-confirm-end").performClick()
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("diagnostic-operation").fetchSemanticsNodes().size == 3 }
        val reopened = scoped()
        try {
            val history = runBlocking { reopened.history() }
            assertEquals(3, history.size)
            for ((intent, _) in history.filter { it.first.kind != "visit.activity" }) {
                val payload = JSONObject(intent.serializedOperation).getJSONObject("payload")
                if (missingFix) org.junit.Assert.assertTrue(payload.isNull("location"))
                else assertEquals("gps", payload.getJSONObject("location").getString("provider"))
            }
        } finally { reopened.close() }
        rule.onNodeWithTag("call-time-spent").performScrollTo().assertTextContains("min", substring = true)
        // F-024: the End fix (weak or missing) is still shown as flagged for review.
        rule.onNodeWithTag("result-location-review").performScrollTo().assertTextContains(
            if (missingFix) "End location unavailable" else "weak signal", substring = true)
        rule.onNodeWithTag("result-sync").assertTextContains("Waiting to send", substring = true)
    }

    /** FLD-084: an unplanned visit at a store with a configured call flow (radius 100 m around a verified pin). */
    private inner class FlowBackend : Backend(emptyList(), listOf(VisitDisplay("Walk-in outlet", "Unplanned", "Reason required", "outlet-9"))) {
        val pin = JSONObject().put("id", "pin-1").put("latitude", 14.5995).put("longitude", 120.9842)
        val approvals = org.json.JSONArray()
        val requests = mutableListOf<Pair<String, String>>()
        val config get() = JSONObject()
            .put("definition", JSONObject().put("id", "def-1").put("version", 1).put("label", "Sample field selling")
                .put("channelProfile", "field_sales").put("steps", org.json.JSONArray()
                    .put(JSONObject().put("key", "check_in").put("adapter", "check_in").put("label", "Check in").put("required", true).put("condition", "always"))
                    .put(JSONObject().put("key", "check_out").put("adapter", "check_out").put("label", "Check out").put("required", true).put("condition", "always"))))
            .put("policy", JSONObject().put("id", "policy-1").put("radiusMeters", 100).put("maxAccuracyMeters", 50)
                .put("maxFixAgeMs", 60_000).put("minDwellMs", 0))
            .put("reasons", org.json.JSONArray()).put("pin", pin).put("geofenceApprovals", approvals)
        override fun callFlow(outletId: String): JSONObject? = config
        override fun requestGeofence(outletId: String, reason: String, kind: String) { requests += kind to reason }
        // The live backend runs this same shared engine in ConfiguredFieldCalls.prepare before the outbox insert.
        override fun queueConfiguredVisit(kind: String, clientVisitId: String?, checkInRequestId: String?, previousRequestId: String?,
            plannedVisitId: String?, outletId: String, intents: List<String>, unplannedReason: String?, note: String?,
            outcome: String?, reasonCode: String?, location: JSONObject?, options: JSONObject?) {
            val now = System.currentTimeMillis()
            if (kind == "visit.checkIn") {
                val approval = com.sunpride.callflow.CallFlowEngine.approval(config, "geofence_start", now)
                com.sunpride.callflow.CallFlowEngine.location(config, location, now, approval != null)
                approvalUsed = approval
            }
            queueVisit(kind, clientVisitId, checkInRequestId, previousRequestId, plannedVisitId, outletId, intents,
                unplannedReason, note, outcome, reasonCode, location)
        }
        var approvalUsed: String? = null
    }
    private fun flowLocation(backend: FlowBackend, offsetDegrees: () -> Double) = object : VisitLocation {
        override val requiresPermission = false
        override suspend fun fix(): JSONObject = JSONObject().put("latitude", backend.pin.getDouble("latitude") + offsetDegrees())
            .put("longitude", backend.pin.getDouble("longitude")).put("accuracyMeters", 5).put("fixTime", System.currentTimeMillis())
            .put("provider", "gps").put("mockSignal", false)
    }
    private fun openUnplanned(backend: FlowBackend, location: VisitLocation) {
        val store = scoped()
        runBlocking { store.swap(store.stage(ScopedSnapshot("{\"id\":\"test\"}", null, emptyList(), emptyList(), emptyList(),
            emptyList())), "cursor", System.currentTimeMillis() + 120_000, System.currentTimeMillis() + 120_000) }
        store.close()
        rule.setContent { FieldApp(AppEnvironment("https://sunpride.cauldnclark.com"),
            dark = false, debug = true, backend = backend, visitLocation = location) }
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("unplanned-open").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("unplanned-open").performScrollTo().performClick()
        rule.waitUntil(10_000) { rule.onAllNodesWithText("Sample field selling").fetchSemanticsNodes().isNotEmpty() }
    }
    /** FLD-084: the reason the agent types first is the unplanned Reason; with Sell, Start enables and starts inside the radius. */
    @Test fun unplannedConfiguredVisitStartsInsideRadius() {
        val backend = FlowBackend()
        openUnplanned(backend, flowLocation(backend) { 0.0 })
        // Wave 1: choosing Sell is enough; no planning explanation is asked.
        rule.onNodeWithTag("geofence-reason").assertDoesNotExist()
        rule.onNodeWithTag("geofence-request").assertDoesNotExist()
        rule.onNodeWithTag("unplanned-reason").assertDoesNotExist()
        rule.onNodeWithTag("intent-sell").performScrollTo().performClick()
        rule.waitUntil(10_000) { runCatching { rule.onNodeWithTag("diagnostic-checkin").assertIsEnabled() }.isSuccess }
        rule.onNodeWithTag("diagnostic-checkin").performClick()
        rule.waitUntil(10_000) { backend.visitStates().size == 1 ||
            rule.onAllNodesWithTag("queue-error").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("queue-error").assertDoesNotExist()
        val start = JSONObject(backend.visitStates().single().first.serializedOperation).getJSONObject("payload")
        assertEquals(JSONObject.NULL, start.opt("plannedVisitId"))
        org.junit.Assert.assertFalse(start.has("unplannedReason"))
        rule.waitUntil(10_000) { runCatching { rule.onNodeWithTag("diagnostic-title").assertTextContains("Unplanned · In progress") }.isSuccess }
    }
    /** FLD-084/FLD-086 F-106: outside the radius Start is refused, the agent asks the supervisor, and starts once approved. */
    @Test fun unplannedConfiguredVisitOutsideRadiusStartsAfterSupervisorApproval() {
        val backend = FlowBackend()
        openUnplanned(backend, flowLocation(backend) { 0.01 }) // about 1.1 km from the pin
        rule.onNodeWithTag("unplanned-reason").assertDoesNotExist()
        rule.onNodeWithTag("intent-sell").performScrollTo().performClick()
        rule.waitUntil(10_000) { runCatching { rule.onNodeWithTag("diagnostic-checkin").assertIsEnabled() }.isSuccess }
        rule.onNodeWithTag("diagnostic-checkin").performClick()
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("geofence-reason").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("queue-error").assertTextContains("Outside the store radius", substring = true)
        assertEquals(0, backend.visitStates().size) // nothing queued without approval
        rule.onNodeWithTag("geofence-request").performScrollTo().assertIsNotEnabled()
        // FLD-086: the field is reachable by its visible label.
        rule.onNodeWithContentDescription("Outside-radius exception reason").performScrollTo()
            .performTextInput("Store entrance closed for construction")
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        rule.waitUntil(10_000) { runCatching { rule.onNodeWithTag("geofence-request").assertIsEnabled() }.isSuccess }
        rule.onNodeWithTag("geofence-request").performScrollTo().performClick()
        rule.waitUntil(10_000) { backend.requests.isNotEmpty() }
        assertEquals("geofence_start" to "Store entrance closed for construction", backend.requests.single())
        // The supervisor approves on the web; the next sync brings the grant down with the store's call flow.
        val now = System.currentTimeMillis()
        backend.approvals.put(JSONObject().put("id", "grant-1").put("policyId", "policy-1").put("kind", "geofence_start")
            .put("approvedAt", now - 1_000).put("expiresAt", now + 3_600_000))
        rule.waitUntil(10_000) { runCatching { rule.onNodeWithTag("diagnostic-checkin").assertIsEnabled() }.isSuccess }
        rule.onNodeWithTag("diagnostic-checkin").performClick()
        rule.waitUntil(10_000) { backend.visitStates().size == 1 }
        assertEquals("grant-1", backend.approvalUsed)
        rule.waitUntil(10_000) { runCatching { rule.onNodeWithTag("diagnostic-title").assertTextContains("Unplanned · In progress") }.isSuccess }
        rule.onNodeWithTag("geofence-reason").assertDoesNotExist()
    }

}
