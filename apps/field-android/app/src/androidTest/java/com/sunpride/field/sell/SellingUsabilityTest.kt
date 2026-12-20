package com.sunpride.field.sell

import android.content.Context
import android.content.ContextWrapper
import android.content.SharedPreferences
import android.database.DatabaseErrorHandler
import android.database.sqlite.SQLiteDatabase
import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.runtime.*
import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import com.sunpride.field.device.*
import com.sunpride.field.sell.auth.SellAccess
import com.sunpride.field.sell.data.*
import com.sunpride.field.sell.storage.SavedSale
import com.sunpride.field.sell.ui.*
import org.junit.After
import org.junit.Rule
import org.junit.Test
import java.io.File
import java.security.KeyPairGenerator
import java.security.spec.ECGenParameterSpec

/** USB rendering/control proof using the explicit practice company. No live collection claim. */
class SellingUsabilityTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private var repository: VanRepository? = null
    private var controller: VanController? = null
    private var scanner: com.sunpride.field.sell.scanning.ScannerInput? = null
    private val phase get() = InstrumentationRegistry.getArguments().getString("usabilityPhase") ?: "after"
    private val context get() = InstrumentationRegistry.getInstrumentation().targetContext
    private fun mount(collection: Boolean) {
        val prefix = "sp385-practice-${java.util.UUID.randomUUID()}"
        val app = object : ContextWrapper(context) {
            override fun getApplicationContext(): Context = this
            override fun getSharedPreferences(name: String, mode: Int): SharedPreferences = context.getSharedPreferences("$prefix-$name", mode)
            override fun getDatabasePath(name: String): File = if (File(name).isAbsolute) File(name) else context.getDatabasePath("$prefix-$name")
            override fun databaseList() = context.databaseList().filter { it.startsWith("$prefix-") }.map { it.removePrefix("$prefix-") }.toTypedArray()
            override fun openOrCreateDatabase(name: String, mode: Int, factory: SQLiteDatabase.CursorFactory?): SQLiteDatabase =
                context.openOrCreateDatabase(getDatabasePath(name).absolutePath, mode, factory)
            override fun openOrCreateDatabase(name: String, mode: Int, factory: SQLiteDatabase.CursorFactory?, handler: DatabaseErrorHandler?): SQLiteDatabase =
                context.openOrCreateDatabase(getDatabasePath(name).absolutePath, mode, factory, handler)
            override fun getFilesDir() = File(context.filesDir, prefix).apply { mkdirs() }
            override fun getNoBackupFilesDir() = File(context.noBackupFilesDir, prefix).apply { mkdirs() }
        }
        val pair = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()
        val key = JcaDeviceSigner(pair.private, pair.public, KeyProtection.SOFTWARE)
        val access = object : SellAccess {
            override val siteUrl = "https://practice.invalid"
            override val ready = true
            override val isSignedIn = true
            override fun sessionKey() = prefix
            override fun accessToken(refresh: Boolean): String = error("Practice only")
            override fun invalidateAccessToken() {}
            override fun deviceId() = "stub-van-device"
            override fun signer(): DeviceSigner = key
            override fun deviceKeyId(): String? = null
        }
        val repo = VanRepository.forWorker(app, access, true).also { repository = it }
        val c = VanController(repo, AppEnvironment(access.siteUrl), fixtureMode = true, printer = com.sunpride.field.sell.printing.NoPrinter()).also { controller = it }
        val input = com.sunpride.field.sell.scanning.ScannerInput(app).also { scanner = it }
        val receipt = SaleReceipt("sample-invoice", "SAMPLE invoice", "Sample Ana Store", emptyList(), "PHP", 20000, 0, 0,
            System.currentTimeMillis(), paymentKind = PaymentKind.CREDIT, paymentMethod = "credit", paymentLabel = "On account", paymentStatus = "on_account")
        rule.setContent {
            MaterialTheme(colorScheme = SunprideTokens.lightColors, typography = SunprideTokens.typography) {
                LaunchedEffect(c) { c.run(true) }
                if (collection) {
                    if (c.initialized) CollectionDialog(c, SavedSale(receipt, emptyList())) {}
                } else CompositionLocalProvider(com.sunpride.field.sell.scanning.LocalScannerInput provides input) { CheckLoadScreen(c) }
            }
        }
        rule.waitUntil(30_000) { c.initialized && !c.busy && c.policy != null && c.load != null }
        rule.waitForIdle()
    }
    private fun shot(name: String) {
        androidx.test.espresso.Espresso.closeSoftKeyboard(); rule.waitForIdle(); Thread.sleep(350)
        val bitmap = checkNotNull(InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot())
        val dir = File(context.filesDir, "sp385-$phase").apply { mkdirs() }
        File(dir, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }; bitmap.recycle()
    }
    @After fun close() { repository?.close(); scanner?.close() }
    @Test fun loadCanBeCountedAndConfirmed() {
        mount(false); rule.onNodeWithTag("confirm-load").assertIsDisplayed().assertIsEnabled(); shot("confirm-load")
        rule.onNodeWithTag("confirm-load").performClick()
        rule.waitUntil(20_000) { controller!!.load?.confirmPending == true && !controller!!.busy }
        shot("confirm-load-saved")
    }
    @Test fun collectionMethodUsesTheWholeRowAndHasAPlainSaveAction() {
        mount(true); shot("collect-payment")
        if (phase == "after") {
            val other = controller!!.paymentMethods.first { it.kind != PaymentKind.CASH && it.kind != PaymentKind.CREDIT }
            rule.onNodeWithTag("collection-method-${other.code}").performScrollTo().assertHeightIsAtLeast(androidx.compose.ui.unit.Dp(56f)).performClick()
            rule.onNodeWithTag("collection-method-${other.code}").assertIsSelected()
            if (other.referenceRequired) rule.onNodeWithTag("collection-reference").assertExists()
            rule.onNodeWithTag("save-collection").assertIsDisplayed().assertTextContains("Save payment")
            shot("collect-selected")
        }
    }
}
