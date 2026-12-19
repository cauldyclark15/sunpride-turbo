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

/** Real Compose screens on an isolated emulator, with explicitly synthetic records and no network.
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
        override fun censusConfig() = JSONObject()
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
        val backend = Backend(screen != "sign-in")
        rule.setContent {
            val scope = rememberCoroutineScope()
            val controller = remember { FieldController(backend, scope) }
            MaterialTheme(colorScheme = SunprideTokens.lightColors, typography = SunprideTokens.typography, shapes = SunprideTokens.shapes) {
                if (screen in setOf("sign-in", "today", "more", "account"))
                    FieldApp(AppEnvironment("http://127.0.0.1:5030"), false, backend = backend,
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
                        "customer-form", "customer-form-location", "customer-form-photo" -> CensusScreen(backend, noLocation, {}, m)
                        "customer-edit" -> CensusScreen(backend, noLocation, {}, m, editing = store)
                        "route" -> RouteScreen(data.copy(visits = listOf(VisitDisplay(store.name, "Planned", "Scheduled", store.outletId, "sample-visit", address = store.address))), noLocation, { true }, m)
                        "route-empty" -> RouteScreen(data, noLocation, { true }, m)
                        "send-offline" -> SyncDetails(SyncStatus(queued = 3, offline = true), {}, {}, modifier = m)
                        "send-error" -> SyncDetails(SyncStatus(notAccepted = listOf(SyncStatus.NotAccepted("sample", "census.capture", "out_of_scope", 1L))), {}, {}, modifier = m)
                        "update" -> { Column(m) { FieldUpdateBanner(FieldUpdates(null), incompatible = true) } }
                        "password" -> ChangePasswordScreen(false, null, false, { _, _, _ -> }, {}, m)
                        "enrollment" -> EnrollmentScreen(EnrollmentState.Unregistered, null, false, null, {}, {}, m)
                        "removed" -> EnrollmentScreen(EnrollmentState.Removed, null, false, null, {}, {}, m, unsent = 3)
                        "permissions" -> LocationConsentScreen({}, {}, m)
                        "battery" -> BatteryGuideScreen(BatteryGuideView("xiaomi", false, true), {}, {}, {}, m)
                        "work-day" -> Column(m) { WorkDayCard(com.sunpride.field.location.WorkDayView(available = true), false, {}, {}, {}) }
                        "attendance" -> com.sunpride.field.ui.workforce.WorkforceScreen(controller, noLocation, m)
                        "collections" -> CollectorScreen(controller, m)
                        "work-with" -> JointCallScreen(controller, m)
                    }
                }
            }
        }
        if (screen in setOf("today", "more", "account")) {
            rule.waitUntil(15_000) { rule.onAllNodesWithTag("today-title").fetchSemanticsNodes().isNotEmpty() }
            if (screen == "more") rule.onNodeWithTag("nav-more").performClick()
            if (screen == "account") {
                rule.onNodeWithTag("account-open").performClick()
                rule.waitUntil(10_000) { rule.onAllNodesWithText("Sample Ana Cruz").fetchSemanticsNodes().isNotEmpty() }
            }
        }
        if (screen.startsWith("customer-form")) {
            rule.waitUntil(10_000) { rule.onAllNodesWithTag("customer-firstName").fetchSemanticsNodes().isNotEmpty() }
            if (screen == "customer-form-location") rule.onNodeWithTag("census-gps").performScrollTo()
            if (screen == "customer-form-photo") rule.onNodeWithTag("census-camera").performScrollTo()
        }
        if (screen == "route") rule.onNodeWithTag("route-customer-toggle").performClick()
        rule.waitForIdle()
        Thread.sleep(500)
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
        @JvmStatic @Parameterized.Parameters(name = "{0}") fun screens() = listOf(
            "sign-in", "today", "today-empty", "customers", "customers-list", "customers-empty", "customer-detail",
            "customer-form", "customer-form-location", "customer-form-photo", "customer-edit", "route", "route-empty",
            "more", "account", "send-offline", "send-error", "update", "password", "enrollment", "removed", "permissions", "battery", "work-day",
            "attendance", "collections", "work-with")
    }
}
