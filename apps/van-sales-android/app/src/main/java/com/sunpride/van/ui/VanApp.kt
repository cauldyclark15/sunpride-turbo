package com.sunpride.van.ui

import androidx.activity.compose.BackHandler
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.sunpride.van.R
import com.sunpride.van.auth.EnrollmentState
import com.sunpride.van.printing.*
import com.sunpride.van.scanning.LocalScannerInput
import com.sunpride.van.scanning.ScannerInput
import com.sunpride.van.telemetry.FormFields
import com.sunpride.van.telemetry.FormScope
import kotlinx.coroutines.delay

@Composable fun VanApp(controller: VanController, dark: Boolean = false, restore: Boolean = true, scannerInput: ScannerInput? = null) {
    LaunchedEffect(controller) { controller.run(restore) }
    // SP-0278: the screen on show (a route template, no ids) and the stopping point. Reporting never blocks drawing.
    val route = TelemetryRoutes.of(controller.page, controller.storeMode, controller.initialized, controller.session.signedIn,
        controller.mustChangePassword, when (controller.enrollment) {
            is EnrollmentState.Ready -> TelemetryRoutes.Phone.READY
            EnrollmentState.SignedOut -> TelemetryRoutes.Phone.CHECKING
            EnrollmentState.Removed -> TelemetryRoutes.Phone.REMOVED
            EnrollmentState.Unregistered -> TelemetryRoutes.Phone.REGISTER
        }, com.sunpride.van.chat.VanChat.open, controller.pickingForSale)
    LaunchedEffect(route) { com.sunpride.van.telemetry.Telemetry.screen(route) }
    LaunchedEffect(controller.initialized) { if (controller.initialized) com.sunpride.van.telemetry.Telemetry.firstScreenReady() }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    // IP-HH1: one scanner for the whole app (the Activity can pass its own so it also receives wedge key bursts).
    val appContext = LocalContext.current.applicationContext
    val scanner = scannerInput ?: remember(appContext) { ScannerInput(appContext) }
    // IP-HH2: wrong-PIN counts (supervisor, crew) survive closing the app.
    LaunchedEffect(controller,appContext) { controller.installLockout(com.sunpride.van.security.PinLockout(com.sunpride.van.security.PrefsLockoutStorage(appContext))) }
    DisposableEffect(scanner,lifecycle) {
        val observer = LifecycleEventObserver { _,event -> if (event == Lifecycle.Event.ON_START) scanner.start() else if (event == Lifecycle.Event.ON_STOP) scanner.stop() }
        lifecycle.addObserver(observer)
        if (lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) scanner.start()
        onDispose { lifecycle.removeObserver(observer); scanner.stop() }
    }
    // A suspended timer does not spin or block Compose. Checks stop on leaving this state.
    LaunchedEffect(controller,controller.enrollment,controller.mustChangePassword) {
        if (controller.enrollment == EnrollmentState.Unregistered && !controller.mustChangePassword) controller.checkAgain()
        while (!controller.mustChangePassword) {
            if (!(controller.enrollment == EnrollmentState.Unregistered || controller.enrollment == EnrollmentState.Removed ||
            controller.session.signedIn && controller.enrollment == EnrollmentState.SignedOut)) break
            delay(15_000)
            if (lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) controller.checkAgain()
        }
    }
    // Visible sign-in starts the service; leaving or destroying this composition does not stop it.
    LaunchedEffect(controller.session.signedIn) {
        if (!controller.fixtureMode) com.sunpride.van.VanPhoneSupport.start(appContext, controller.repository)
    }
    // SP-0137: permission or the location switch may have changed in Settings while the app was away.
    DisposableEffect(lifecycle,controller) {
        val observer = LifecycleEventObserver { _,event -> if (event == Lifecycle.Event.ON_RESUME) controller.refreshSharing() }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }
    CompositionLocalProvider(LocalScannerInput provides scanner) {
    MaterialTheme(colorScheme = if (dark) SunprideTokens.darkColors else SunprideTokens.lightColors,
        typography = SunprideTokens.typography, shapes = SunprideTokens.shapes) {
        BackHandler(controller.page != Page.HOME) { controller.back() }
        val chatTap = com.sunpride.van.chat.rememberVanChatLaunch()
        when {
            !controller.initialized -> ScreenFrame("Sunpride Van") { Text("Getting your day ready…") }
            // SP-0187: the office reset this password; nothing else (no Today, no selling, no sync) until a new one is set.
            controller.session.signedIn && controller.mustChangePassword -> FormScope("set_password") { SetNewPasswordScreen(controller) }
            // SP-0125: the printer test needs no account, so a new handheld can be checked before setup.
            controller.page == Page.PRINTER && (!controller.session.signedIn || controller.enrollment !is EnrollmentState.Ready) ->
                PrinterScreen(controller)
            !controller.session.signedIn -> FormScope("sign_in") { SignInScreen(controller) }
            controller.enrollment !is EnrollmentState.Ready -> EnrollmentScreen(controller)
            // SP-0146 v2 messaging: the shared chat module, opened from Home; Back inside it steps back, Back on its list returns Home.
            com.sunpride.van.chat.VanChat.open && !controller.storeMode -> com.sunpride.van.chat.VanMessages(chatTap)
            else -> AppShell(controller) { MainContent(controller) }
        }
        if(controller.officeUpdate && controller.session.signedIn) {
            AlertDialog(onDismissRequest=controller::dismissOfficeUpdate,
                title={Text("Please update the app")},text={Text("The office asked you to get the latest version. Your saved work stays on this phone.")},
                confirmButton={TextButton(onClick={controller.openOfficeUpdate()}) {Text("Download update")}},
                dismissButton={TextButton(onClick=controller::dismissOfficeUpdate) {Text("Later")}})
        }
        // IP-P0: asked after every print, on whichever screen the cashier is on.
        controller.printQuestionSaleId?.let { DidItPrintSheet(controller) }
    }
    }
}
/** The signed-in screens. In Store mode Home is the Till tab; the bottom bar around this is [AppShell]. */
@Composable private fun MainContent(controller: VanController) {
    // Land on Sell once a cashier session is open (at start-up and right after opening); Till is the home while it is closed.
    val sessionOpen = controller.storeMode && controller.storePos.shift != null
    var landed by remember { mutableStateOf(false) }
    LaunchedEffect(sessionOpen, controller.page) {
        if (!sessionOpen) landed = false
        else if (!landed) { landed = true; if (controller.page == Page.HOME) controller.open(Page.STORE_SALE) }
    }
    when {
        controller.storeMode && controller.page !in setOf(Page.ACCOUNT,Page.CHANGE_PASSWORD,Page.PRINTER,Page.SYNC,Page.STORE_OPEN,Page.STORE_CLOSE,Page.POS_MODE,Page.STORE_SALE,Page.STORE_READS,Page.STORE_RECEIPTS,Page.STORE_STOCK,Page.STORE_DEPOSIT,Page.STORE_CUSTOMERS,Page.MORE) -> StoreHomeScreen(controller)
        else -> when (controller.page) {
            Page.STORE_SALE -> if (controller.storePos.shift == null) StoreSellLocked(controller) else FormScope("store_sale") { StoreSaleScreen(controller) }
            Page.STORE_READS -> StoreReadsScreen(controller)
            Page.STORE_RECEIPTS -> StoreReceiptsScreen(controller)
            Page.STORE_STOCK -> FormScope("store_stock") { StoreStockScreen(controller) }
            Page.STORE_DEPOSIT -> FormScope("till_deposit") { StoreDepositScreen(controller) }
            Page.STORE_CUSTOMERS -> FormScope("store_customer") { StoreCustomersScreen(controller) }
            Page.STORE_OPEN -> FormScope("till_open") { OpenSessionScreen(controller) }
            Page.STORE_CLOSE -> FormScope("till_close") { CloseSessionScreen(controller) }
            Page.POS_MODE -> FormScope("pos_mode_switch") { PosModeScreen(controller) }
            Page.ACCOUNT -> AccountScreen(controller)
            Page.CHANGE_PASSWORD -> FormScope("change_password") { ChangePasswordScreen(controller) }
            Page.MORE -> MoreScreen(controller)
            Page.HOME -> HomeScreen(controller)
            Page.ROUTE_OPS -> FormScope("route_ops") { RouteOpsScreen(controller) }
            Page.ACCEPT_LOAD -> FormScope("load_accept") { AcceptLoadScreen(controller) }
            Page.LOAD -> FormScope("load_check") { CheckLoadScreen(controller) }
            Page.START -> FormScope("start_trip") { StartTripScreen(controller) }
            Page.STOCK -> TruckStockScreen(controller)
            Page.STOCK_COUNT -> FormScope("stock_count") { StockCountScreen(controller) }
            Page.CUSTOMERS -> CustomersScreen(controller)
            Page.WALK_IN -> FormScope("walk_in_customer") { WalkInScreen(controller) }
            Page.CUSTOMER -> CustomerDetailScreen(controller)
            Page.PRINTER -> PrinterScreen(controller)
            Page.CATALOGUE -> VanCatalogue(controller)
            Page.PRODUCTS -> if (controller.pickingForSale) FormFields("sale") { ProductSearchScreen(controller) } else ProductSearchScreen(controller)
            Page.SALE -> FormFields("sale") { SaleScreen(controller) }
            Page.CHECKOUT -> FormFields("sale") { CheckoutScreen(controller) }
            Page.SALE_DONE -> SaleDoneScreen(controller)
            Page.RETURN -> FormScope("return") { ReturnScreen(controller) }
            Page.RETURN_DONE -> ReturnDoneScreen(controller)
            Page.RECEIPTS -> ReceiptsScreen(controller)
            Page.CASH -> FormScope("cash_count") { CashCountScreen(controller) }
            Page.CLOSE_TRIP -> FormScope("close_trip") { CloseTripScreen(controller) }
            Page.SYNC -> SyncHealthScreen(controller)
            Page.LOCATION_CONSENT -> FormScope("location_consent") { LocationConsentScreen(controller) }
        }
    }
}
@Composable private fun SignInScreen(c: VanController) {
    var email by remember { mutableStateOf("") }
    // Never save the password to SavedState or a persistent draft.
    var password by remember { mutableStateOf("") }
    // SP-0125 password eye: hidden by default, never saved, hidden again when the app is left or the form is sent.
    var showPassword by remember { mutableStateOf(false) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _,event -> if (event == Lifecycle.Event.ON_STOP) showPassword = false }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }
    val context = LocalContext.current
    ScreenFrame("Sign in",action = if (c.busy) "Signing in…" else "Sign in",actionTag = "sign-in",
        enabled = !c.busy && !c.companySignInPending && (c.environment.isReady || c.fixtureMode) && email.isNotBlank() && password.isNotEmpty(),
        onAction = { val secret = password; password = ""; showPassword = false; c.signIn(email,secret) },message = c.message) {
        Image(painterResource(R.drawable.sunpride_logo),contentDescription = "Sunpride",
            modifier = Modifier.size(96.dp).clip(SunprideTokens.shapes.large).testTag("sign-in-logo"))
        Text("Sunpride Van",style = MaterialTheme.typography.headlineMedium)
        Text("Your trip, load and customers on this phone.")
        if (!c.environment.isReady && !c.fixtureMode) SectionCard("Setup needed") { Text("This phone is not connected to the office yet. Ask your supervisor to finish setup.",Modifier.testTag("configuration-warning")) }
        if (c.fixtureMode) Text("Practice data · not connected to the office",style = MaterialTheme.typography.bodyMedium)
        LabeledField("Email",email,{ email = it },"email",enabled = !c.busy,maxLength = 254)
        LabeledField("Password",password,{ password = it },"password",password = true,enabled = !c.busy,maxLength = 1024,
            revealed = showPassword,onToggleReveal = { showPassword = !showPassword })
        com.sunpride.integrity.CompanySignIn(c.environment.siteUrl,"van-android",c.environment.isReady && !c.busy,
            c::companyKey,c::signCompanyMessage,c::updateCompanyWaiting,{ c.companySignIn(it) })
        // SP-0187: self-service reset on the website; the link comes by email.
        TextButton({ openLink(context,com.sunpride.van.auth.AuthClient.forgotPasswordUrl(c.environment.siteUrl)) },
            Modifier.testTag("forgot-password"),enabled = c.environment.isReady) { Text("Forgot password?") }
        ListRow("Test printer & scanner","Check this handheld before signing in","sign-in-printer",onClick = { c.open(Page.PRINTER) })
        c.features.reportIssueUrl?.let { url -> ListRow("Report an issue","Tell the Sunpride team what went wrong","report-issue",onClick = { openLink(context,url) }) }
    }
}
@Composable private fun EnrollmentScreen(c: VanController) {
    val removed = c.enrollment == EnrollmentState.Removed
    // Signed in but the phone check never reached the office (offline): unknown, never "not registered".
    if (c.enrollment == EnrollmentState.SignedOut) {
        ScreenFrame("Checking phone",action = if (c.busy) "Checking…" else "Check again",actionTag = "check-again",
            onAction = c::checkAgain,enabled = !c.busy,message = c.message) {
            Text("Could not reach the office to check this phone. Your saved work is kept here.",modifier = Modifier.testTag("enrollment-offline"))
            Text("We will check again automatically.",style = MaterialTheme.typography.bodyMedium)
            ListRow("Test printer & scanner","Check this handheld while you wait","enrollment-printer",onClick = { c.open(Page.PRINTER) })
            SecondaryButton("Sign out",c::signOut,enabled = !c.busy)
        }
        return
    }
    ScreenFrame(if (removed) "Handheld not set up" else "Register phone",action = if (c.busy) "Checking…" else "Check again",
        actionTag = "check-again",onAction = c::checkAgain,enabled = !c.busy,message = c.message) {
        Text(if (removed) UserMessages.NOT_SET_UP + " Your saved work has not been deleted."
            else "This phone is not registered yet. Send this phone code to your supervisor.")
        if (removed) CallSupervisorButton(c,"removed-call")
        SectionCard("Phone code") { Text(c.fingerprint, style = MaterialTheme.typography.titleMedium, fontFamily = FontFamily.Monospace, modifier = Modifier.testTag("fingerprint")) }
        if (!removed) com.sunpride.integrity.ReplacementPairing(c::replacementCode)
        if (!removed && c.publicKey != null) {
            val context = LocalContext.current
            ListRow("Send phone code","Share the short phone code with your supervisor","share-phone-key",onClick = {
                context.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain")
                    .putExtra(Intent.EXTRA_TEXT,c.fingerprint),"Send phone code").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            })
        }
        Text("We will check again automatically.",style = MaterialTheme.typography.bodyMedium)
        ListRow("Test printer & scanner","Check this handheld while you wait","enrollment-printer",onClick = { c.open(Page.PRINTER) })
        SecondaryButton("Sign out",c::signOut,enabled = !c.busy)
    }
}
@Composable private fun PrinterScreen(c: VanController) {
    // VAN-017: the shared printer (also used for sale receipts); the Activity owns and closes it. The scanner is the app's one.
    val scanner = checkNotNull(LocalScannerInput.current)
    ScreenFrame("Printer & scanner",c::back,action = "Done",onAction = c::back,actionTag = "printer-done",scroll = false) {
        PrinterTestScreen(c.printer,scanner,Modifier.fillMaxSize(),lastPrint = c.lastPrint?.let { last ->
            java.time.Instant.ofEpochMilli(last.at).atZone(java.time.ZoneId.systemDefault()).format(java.time.format.DateTimeFormatter.ofPattern("h:mm a")) + " · " + last.text
        })
    }
}

/** Opens a web page (the beta issue form) in the browser; false when nothing can open it. */
internal fun openLink(context: Context, url: String): Boolean = try {
    context.startActivity(Intent(Intent.ACTION_VIEW, url.toUri()).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    true
} catch (_: ActivityNotFoundException) { false }
