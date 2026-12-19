package com.sunpride.field

import android.graphics.Bitmap
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.unit.dp
import androidx.test.platform.app.InstrumentationRegistry
import com.sunpride.field.auth.EnrollmentState
import com.sunpride.field.census.CensusScreen
import com.sunpride.field.device.DeviceSigner
import com.sunpride.field.device.KeystoreDeviceKey
import com.sunpride.field.location.BatteryGuideView
import com.sunpride.field.ui.*
import com.sunpride.field.ui.customers.*
import com.sunpride.field.ui.diagnosticvisit.VisitLocation
import com.sunpride.field.ui.location.*
import com.sunpride.field.ui.route.RouteScreen
import com.sunpride.field.ui.syncstatus.*
import org.json.JSONObject
import org.junit.*
import org.junit.runner.RunWith
import org.junit.runners.Parameterized
import java.io.File

/** Real Compose screens on a locked USB phone, with synthetic records and no network.
 * Run identically before/after with -e copyPhase before|after. Never a live-account proof. */
@RunWith(Parameterized::class)
class ShortCopyScreensTest(private val screen: String) {
    @get:Rule val rule = createAndroidComposeRule<androidx.activity.ComponentActivity>()
    private val alias = "sp381-copy-screen"
    private val phase get() = InstrumentationRegistry.getArguments().getString("copyPhase") ?: "after"
    private val noLocation = object : VisitLocation {
        override val requiresPermission = false
        override suspend fun fix(): JSONObject? = null
    }
    private val store = CustomerRecord("sample-store", "Sample Nena Store", "SAMPLE-01", address = "12 Sample Street, Cebu")
    private val data = TodayData(customers = listOf(store), stale = false)
    private inner class Backend(private val signed: Boolean) : FieldBackend {
        override val isSignedIn get() = signed
        override fun loadSigner(): DeviceSigner = KeystoreDeviceKey.loadOrCreate(rule.activity, alias)
        override fun signIn(email: String, password: String) = Unit
        override fun signOut() = Unit
        override fun refreshEnrollment(signer: DeviceSigner) = EnrollmentState.Ready("sample-phone")
        override fun today(deviceId: String, signer: DeviceSigner, sync: Boolean) = data
        override fun accountProfile() = AccountProfile("Sample Ana Cruz", "sample@example.test", "sales")
        override fun censusConfig() = JSONObject().put("customerMaster", JSONObject().put("salesOrgCode", "1000")
            .put("provinceCodes", org.json.JSONArray()).put("lists", org.json.JSONArray()
                .put(JSONObject().put("list", "sales_organization").put("code", "1000").put("name", "Sample company"))
                .put(JSONObject().put("list", "tax_classification").put("code", "1").put("name", "Taxable"))))
        override fun customerGeography(provinces: List<String>) = com.sunpride.field.census.CustomerCapture.Geography.parse(JSONObject()
            .put("regions", org.json.JSONArray().put(JSONObject().put("code", "0700000000").put("name", "Central Visayas")))
            .put("provinces", org.json.JSONArray()).put("municipalities", org.json.JSONArray()).put("postalCodes", org.json.JSONArray()))
        override fun customerDraft(): String? = null
        override fun checkpointCustomerDraft(json: String?) = Unit
    }
    fun betaFeatures(): FieldFeatures {
        // One test APK can render the saved pre-change app and the new app.
        val factory = FieldFeatures.Companion::class.java.declaredMethods.single { it.name == "forBuild" }
        return (if (factory.parameterCount == 4)
            factory.invoke(FieldFeatures.Companion, "beta", false, "https://example.test", false)
            else factory.invoke(FieldFeatures.Companion, "beta", false, false)) as FieldFeatures
    }

    @After fun cleanup() { KeystoreDeviceKey.delete(alias) }

    @Test fun captureAndCheck() {
        val backend = Backend(!screen.startsWith("sign-in"))
        rule.setContent {
            val scope = rememberCoroutineScope()
            val controller = remember { FieldController(backend, scope) }
            MaterialTheme(colorScheme = SunprideTokens.lightColors, typography = SunprideTokens.typography, shapes = SunprideTokens.shapes) {
                if (screen.startsWith("sign-in") || screen.startsWith("today") && screen != "today-empty" || screen.startsWith("more") || screen.startsWith("account"))
                    FieldApp(AppEnvironment("http://127.0.0.1:5020"), false, backend = backend,
                        features = betaFeatures(), visitLocation = noLocation)
                else Scaffold(topBar = { FieldHeader(when {
                    screen.startsWith("customer-form") -> "Add customer"
                    screen == "customer-edit" -> "Edit customer"
                    screen.startsWith("customers") -> "Customers"
                    screen.startsWith("route") -> "Route"
                    screen.startsWith("send") -> if (phase == "before") "Sync" else "Send work"
                    else -> "Sunpride Field"
                }) }) { padding ->
                    val m = Modifier.padding(padding).consumeWindowInsets(padding)
                    when (screen) {
                        "today-empty" -> TodayScreen(TodayData(), false, {}, {}, m)
                        "customers" -> CustomerFoldersScreen(CustomerFolders.build(listOf(store), emptyList(), com.sunpride.field.census.CustomerDrafts()), {}, m, {})
                        "customers-list" -> CustomerFolderListScreen(CustomerFolders.build(listOf(store), emptyList(), com.sunpride.field.census.CustomerDrafts()), CustomerFolder.APPROVED, {}, m, onAdd = {})
                        "customers-empty" -> CustomerFolderListScreen(emptyList(), CustomerFolder.APPROVED, {}, m, onAdd = {})
                        "customer-detail" -> CustomerDetailScreen(store, data, { true }, { true }, m, onEdit = {})
                        "customer-form", "customer-form-location", "customer-form-photo", "customer-form-assignment", "customer-form-payment", "customer-form-delivery", "customer-form-picker", "customer-form-errors", "customer-form-invalid" -> CensusScreen(backend, noLocation, {}, m)
                        "customer-edit" -> CensusScreen(backend, noLocation, {}, m, editing = store)
                        "route" -> RouteScreen(data.copy(visits = listOf(VisitDisplay(store.name, "Planned", "Scheduled", store.outletId, "sample-visit", address = store.address))), noLocation, { true }, m)
                        "route-empty" -> RouteScreen(data, noLocation, { true }, m)
                        "send-offline" -> SyncDetails(SyncStatus(queued = 3, offline = true), {}, {}, modifier = m)
                        "send-ok" -> SyncDetails(SyncStatus(lastSuccess = 1_797_717_600_000L), {}, {}, modifier = m)
                        "send-busy" -> SyncDetails(SyncStatus(queued = 3), {}, {}, busy = true, modifier = m)
                        "send-error" -> SyncDetails(SyncStatus(notAccepted = listOf(SyncStatus.NotAccepted("sample", "census.capture", "out_of_scope", 1_797_717_600_000L))), {}, {}, modifier = m)
                        "support" -> SupportDetails(SyncStatus(queued = 3), {}, m)
                        "update" -> { Column(m) { FieldUpdateBanner(FieldUpdates(null), incompatible = true) } }
                        "password" -> ChangePasswordScreen(false, null, false, { _, _, _ -> }, {}, m)
                        "enrollment" -> EnrollmentScreen(EnrollmentState.Unregistered, null, false, null, {}, {}, m)
                        "removed" -> EnrollmentScreen(EnrollmentState.Removed, null, false, null, {}, {}, m, unsent = 3)
                        "permissions", "permissions-bottom" -> LocationConsentScreen({}, {}, m)
                        "battery" -> BatteryGuideScreen(BatteryGuideView("xiaomi", false, true), {}, {}, {}, m)
                        "work-day" -> Column(m) { WorkDayCard(com.sunpride.field.location.WorkDayView(available = true), false, {}, {}, {}) }
                        "attendance" -> com.sunpride.field.ui.workforce.WorkforceScreen(controller, noLocation, m)
                        "collections" -> CollectorScreen(controller, m)
                        "work-with" -> JointCallScreen(controller, m)
                        "remit", "remit-bottom" -> RemitCashScreen(controller, m)
                        "earnings" -> com.sunpride.field.ui.incentives.EarnedStatementsScreen(backend, {}, m)
                        "team" -> com.sunpride.field.ui.team.TeamScreen(com.sunpride.field.ui.team.TeamView(
                            com.sunpride.field.ui.team.TeamSummary("2026-12-20", 1_797_717_600_000L, Long.MAX_VALUE, true, false, emptyList(), 0, 0, emptyList())),
                            true, false, 1_797_717_600_000L, {}, {}, m)
                    }
                }
            }
        }
        if (screen.startsWith("sign-in")) {
            rule.waitUntil(15_000) { rule.onAllNodesWithTag("sign-in").fetchSemanticsNodes().isNotEmpty() }
            rule.onNodeWithTag("sign-in").assertIsDisplayed()
        }
        if (screen in setOf("today", "today-bottom", "more", "more-bottom", "account", "account-bottom")) {
            rule.waitUntil(15_000) { rule.onAllNodesWithTag("today-title").fetchSemanticsNodes().isNotEmpty() }
            if (screen.startsWith("more")) rule.onNodeWithTag("nav-more").performClick()
            if (screen.startsWith("account")) {
                rule.onNodeWithTag("account-open").performClick()
                rule.waitUntil(10_000) { rule.onAllNodesWithText("Sample Ana Cruz").fetchSemanticsNodes().isNotEmpty() }
            }
            if (screen == "today-bottom") rule.onNodeWithTag("today-sales").performScrollTo()
            if (screen == "more-bottom") rule.onNodeWithTag("more-sign-out").performScrollTo()
            if (screen == "account-bottom") rule.onNodeWithTag("device-info").performScrollTo()
        }
        if (screen.startsWith("customer-form")) {
            rule.waitUntil(10_000) { rule.onAllNodesWithTag("customer-firstName").fetchSemanticsNodes().isNotEmpty() }
            if (screen == "customer-form-location") rule.onNodeWithTag("census-gps").performScrollTo()
            if (screen == "customer-form-photo") rule.onNodeWithTag("census-camera").performScrollTo()
            if (screen == "customer-form-assignment") rule.onNodeWithTag("customer-salesOfficeCode").performScrollTo()
            if (screen == "customer-form-payment") rule.onNodeWithTag("customer-paymentTermsCode").performScrollTo()
            if (screen == "customer-form-delivery") rule.onNodeWithTag("customer-contactPerson").performScrollTo()
            if (screen == "customer-form-picker") rule.onNodeWithTag("customer-regionCode").performScrollTo().performClick()
            if (screen == "customer-form-errors") rule.onNodeWithTag("census-save").performClick()
            if (screen == "customer-form-invalid") {
                rule.onNodeWithTag("customer-tin").performScrollTo().performTextInput("12-3")
                rule.onNodeWithTag("census-save").performClick()
                rule.waitUntil(10_000) { rule.onAllNodesWithTag("customer-missing-tin").fetchSemanticsNodes().isNotEmpty() }
                rule.onNodeWithTag("customer-missing-tin").performScrollTo()
            }
        }
        if (screen == "permissions-bottom") {
            rule.onNodeWithText(if (phase == "before") "Your choice" else "View / correct").performScrollTo()
            rule.onNode(hasScrollAction()).performTouchInput { swipeUp() }
        }
        if (screen == "remit-bottom") rule.onNodeWithTag("remit-save").performScrollTo()
        if (screen == "route") rule.onNodeWithTag("route-customer-toggle").performClick()
        rule.waitForIdle()
        Thread.sleep(1_200)
        InstrumentationRegistry.getInstrumentation().waitForIdleSync()
        if (phase == "after") {
            rule.onAllNodesWithText("Report an issue", substring = true, ignoreCase = true).assertCountEquals(0)
            val forbidden = Regex("\\b(sync|outbox|queue|projection|version|envelope|idempotency)\\b", RegexOption.IGNORE_CASE)
            val visible = rule.onAllNodes(isRoot()).fetchSemanticsNodes().flatMap { root ->
                fun texts(n: androidx.compose.ui.semantics.SemanticsNode): List<String> =
                    n.config.getOrElse(SemanticsProperties.Text) { emptyList() }.map { it.text } + n.children.flatMap(::texts)
                texts(root)
            }
            Assert.assertTrue("Technical copy on $screen: $visible", visible.none { forbidden.containsMatchIn(it) })
        }
        val ui = InstrumentationRegistry.getInstrumentation().uiAutomation
        val bitmap = checkNotNull(ui.takeScreenshot()) { "Screenshot unavailable: $screen" }
        val dir = File(InstrumentationRegistry.getInstrumentation().targetContext.filesDir, "sp381-$phase").apply { mkdirs() }
        File(dir, "$screen.png").outputStream().use { Assert.assertTrue(bitmap.compress(Bitmap.CompressFormat.PNG, 100, it)) }
        bitmap.recycle()
        // Semantics make the exact before/after screen text auditable independently of OCR.
        val roots = rule.onAllNodes(isRoot(), useUnmergedTree = true)
        File(dir, "$screen.txt").writeText(roots.fetchSemanticsNodes().indices.joinToString("\n\n") { roots[it].printToString() })
    }
    companion object {
        @JvmStatic @Parameterized.Parameters(name = "{0}") fun screens(): List<String> {
            val all = listOf(
                "sign-in", "today", "today-bottom", "today-empty", "customers", "customers-list", "customers-empty", "customer-detail",
                "customer-form", "customer-form-location", "customer-form-photo", "customer-edit", "route", "route-empty",
                "more", "more-bottom", "account", "account-bottom", "send-offline", "send-error", "update", "password", "enrollment", "removed", "permissions", "battery", "work-day",
                "attendance", "collections", "work-with", "support", "send-ok", "send-busy", "permissions-bottom", "remit", "remit-bottom", "earnings", "team",
                "customer-form-assignment", "customer-form-payment", "customer-form-delivery", "customer-form-picker", "customer-form-errors", "customer-form-invalid")
            val only = InstrumentationRegistry.getArguments().getString("copyOnly")?.split(',')?.toSet()
            return if (only == null) all else all.filter { it in only }
        }
    }
}
