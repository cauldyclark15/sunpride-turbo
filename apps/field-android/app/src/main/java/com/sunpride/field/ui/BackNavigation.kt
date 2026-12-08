package com.sunpride.field.ui

/**
 * SP-0141: what the phone's Back key does on each screen. It mirrors the on-screen ‹ exactly
 * (photo/form/order → call sheet → visit → customer → customers → Today); only Today, sign-in,
 * the unlock prompt and the waiting-for-admin screen let Back leave the app.
 */
sealed interface BackStep {
    data object ClosePhoto : BackStep
    data object CloseActivityForm : BackStep
    data object CloseOrderReview : BackStep
    data object CloseOrder : BackStep
    data object CloseCallSheet : BackStep
    data object CloseVisit : BackStep
    data class ToPage(val page: String) : BackStep
    /** Leave the app (the system's own Back). */
    data object Exit : BackStep
}

/** The screen state Back depends on; matches the order in which FieldApp picks the visible screen. */
data class BackState(
    val locked: Boolean = false,
    val signedIn: Boolean = true,
    val ready: Boolean = true,
    val page: String = "home",
    /** The page a drill-down page (Account, Sync, a tool) was opened from; Back returns there. */
    val origin: String = "home",
    val visitOpen: Boolean = false,
    val visitsEnabled: Boolean = true,
    val photoCaptureOpen: Boolean = false,
    val activityFormOpen: Boolean = false,
    val orderOpen: Boolean = false,
    val orderReview: Boolean = false,
    val callSheetOpen: Boolean = false,
)

object BackNavigation {
    fun step(s: BackState): BackStep = when {
        s.locked || !s.signedIn -> BackStep.Exit
        s.page == "account" || s.page == "sync" -> BackStep.ToPage(s.origin)
        s.page == "support" || s.page == "change-password" -> BackStep.ToPage("account")
        s.ready && s.page == "more" -> BackStep.ToPage("home")
        s.ready && (s.page == "location-consent" || s.page == "location-battery" || s.page == "workforce" || s.page == "jointcall" || s.page == "collections" || s.page == "remit" || s.page == "truckstock") -> BackStep.ToPage(s.origin)
        s.visitOpen && s.visitsEnabled && s.ready -> when {
            s.photoCaptureOpen -> BackStep.ClosePhoto
            s.activityFormOpen -> BackStep.CloseActivityForm
            s.orderOpen && s.orderReview -> BackStep.CloseOrderReview
            s.orderOpen -> BackStep.CloseOrder
            s.callSheetOpen -> BackStep.CloseCallSheet
            else -> BackStep.CloseVisit
        }
        s.ready && s.page == "customer" -> BackStep.ToPage("customer-list")
        s.ready && s.page == "customer-list" -> BackStep.ToPage("customers")
        s.ready && (s.page == "route" || s.page == "customers") -> BackStep.ToPage("home")
        s.ready && (s.page == "team" || s.page == "customer-profiles" || s.page == "census" || s.page == "catalogue" || s.page == "incentives") -> BackStep.ToPage(s.origin)
        else -> BackStep.Exit
    }
}
