package com.sunpride.field

import android.content.res.Configuration
import android.os.Bundle
import androidx.activity.compose.setContent
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.fragment.app.FragmentActivity
import com.sunpride.field.auth.AndroidBiometricCrypto
import com.sunpride.field.auth.SessionVaults
import com.sunpride.field.ui.BiometricGate
import com.sunpride.field.ui.DeviceKeyInfo
import com.sunpride.field.ui.FieldApp
import com.sunpride.field.ui.applySystemBars
import java.io.File

// FragmentActivity (a ComponentActivity) because BiometricPrompt needs one (SP-0128).
class MainActivity : FragmentActivity() {
    // SP-0124: visits, orders, call sheet and photos are product features in every build (beta included);
    // only DEV debug builds add the developer tools. See docs/BETA_FEATURES.md.
    private val features = FieldFeatures.forBuild(BuildConfig.FLAVOR, BuildConfig.DEBUG,
        perf = BuildConfig.BUILD_TYPE == "perf")

    private var stockRequest by androidx.compose.runtime.mutableStateOf<String?>(null)
    override fun onNewIntent(intent: android.content.Intent) {
        super.onNewIntent(intent); setIntent(intent)
        stockRequest=intent.getStringExtra(com.sunpride.field.ui.truckstock.StockRequestNotifications.OPEN)
    }
    override fun onCreate(savedInstanceState: Bundle?) {
        FieldPhoneSupport.warmLocalStore(applicationContext)
        // SP-0126: the manifest launches on the red logo splash theme; swap to the app theme before the
        // first frame so the splash ends when content draws.
        setTheme(R.style.Theme_SunprideField)
        super.onCreate(savedInstanceState)
        com.sunpride.field.diagnostics.CrashBreadcrumbs.install(applicationContext)
        val environment = AppEnvironment(BuildConfig.SUNPRIDE_API_ORIGIN)
        val dark = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
        applySystemBars(dark)
        val app = applicationContext
        val vault = SessionVaults.app(app)
        // SP-0128: the prompt object is created here so it is bound to this activity instance.
        val biometrics = BiometricGate(vault, AndroidBiometricCrypto(this), BiometricGate.OfferMemory.Prefs(app))
        val backend = FieldPhoneSupport.backend(app)
        val batteryGuide = com.sunpride.field.location.AndroidBatteryGuide(app) // SP-0140
        stockRequest=intent.getStringExtra(com.sunpride.field.ui.truckstock.StockRequestNotifications.OPEN)
        setContent {
            FieldApp(environment, dark = dark, backend = backend, features = features,
                onKeyLoaded = { exportPublicKeyForDev(it) }, biometrics = biometrics,
                batteryGuide = batteryGuide, initialDrafts = intent.getBooleanExtra(com.sunpride.field.census.CustomerDraftReminders.OPEN, false),
                initialStockRequest = stockRequest,
                customerDraftSession = androidx.lifecycle.ViewModelProvider(this)[com.sunpride.field.census.CustomerDraftSession::class.java])
        }
    }

    override fun onStart() {
        super.onStart()
        com.sunpride.field.telemetry.Telemetry.onForeground() // SP-0277: sessions, restarts and stopping points
    }

    override fun onStop() {
        super.onStop()
        com.sunpride.field.telemetry.Telemetry.onBackground()
    }

    override fun onResume() {
        super.onResume()
        FieldPhoneSupport.start(applicationContext)
    }

    // SP-0192 (Sell area only): the built-in printer's "Paper is not ready" alert takes the focus; the printer asks after a job.
    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (com.sunpride.field.sell.SellHost.active != null)
            com.sunpride.field.sell.printing.PrinterAlertWatch.focusChanged(hasFocus, android.os.SystemClock.elapsedRealtime())
    }
    /** SP-0192: keyboard-wedge scans are taken here only while a Sell area exists and its selling grid is on screen. */
    @android.annotation.SuppressLint("RestrictedApi")
    override fun dispatchKeyEvent(event: android.view.KeyEvent): Boolean =
        com.sunpride.field.sell.SellHost.active?.scanner?.onKeyEvent(event) == true || super.dispatchKeyEvent(event)

    /**
     * DEV debug builds only: write the PUBLIC key (never private material or tokens) to
     * `/sdcard/Android/data/com.sunpride.field.dev/files/device-public-key.txt` for `adb pull`.
     */
    private fun exportPublicKeyForDev(key: DeviceKeyInfo) {
        if (FieldFeature.DEVELOPER_TOOLS !in features) return
        val dir = getExternalFilesDir(null) ?: return
        File(dir, PUBLIC_KEY_FILE).writeText(key.publicKey + "\n")
    }

    companion object { const val PUBLIC_KEY_FILE = "device-public-key.txt" }
}
