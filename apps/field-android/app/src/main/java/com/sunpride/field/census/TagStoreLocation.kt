package com.sunpride.field.census

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.LocationManager
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*
import androidx.compose.material3.Text
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat
import com.sunpride.field.ui.FieldBackend
import com.sunpride.field.ui.SecondaryButton
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
fun TagStoreLocation(backend: FieldBackend?, outletId: String? = null, captureId: String? = null) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val epoch = backend?.authorizationEpoch
    var status by remember(outletId, captureId, epoch) { mutableStateOf(StoreLocationTag.Status.MISSING) }
    var message by remember(outletId, captureId, epoch) { mutableStateOf<String?>(null) }
    var busy by remember(outletId, captureId, epoch) { mutableStateOf(false) }
    var refresh by remember(outletId, captureId, epoch) { mutableIntStateOf(0) }
    var gpsOff by remember(outletId, captureId, epoch) { mutableStateOf(false) }
    fun gpsEnabled() = runCatching {
        (context.getSystemService(Context.LOCATION_SERVICE) as LocationManager).isProviderEnabled(LocationManager.GPS_PROVIDER)
    }.getOrDefault(false)
    val lifecycle = androidx.lifecycle.compose.LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle, outletId, captureId, epoch) {
        val observer = androidx.lifecycle.LifecycleEventObserver { _, event ->
            if (event == androidx.lifecycle.Lifecycle.Event.ON_RESUME) { message = null; refresh++ }
        }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }
    // Read the encrypted attempt on reopen and return from settings; paused attempts need no polling.
    LaunchedEffect(backend, outletId, captureId, epoch, refresh) {
        do {
            gpsOff = !gpsEnabled()
            val saved = try { withContext(Dispatchers.IO) { backend?.storeLocationStatus(captureId, outletId) } }
                catch (e: CancellationException) { throw e }
                catch (_: Exception) { null }
            if (epoch != backend?.authorizationEpoch) break
            status = saved ?: StoreLocationTag.Status.MISSING
            if (status.retry) break
            delay(5_000)
        } while (true)
    }
    fun start() { if (!busy) scope.launch {
        gpsOff = !gpsEnabled()
        if (gpsOff) {
            message = "Turn on Location in phone settings, then tap Tag location now again while at this store. Your customer is still saved."
            return@launch
        }
        busy = true; message = null
        try {
            withContext(Dispatchers.IO) { requireNotNull(backend).tagStoreLocation(captureId, outletId) }
        } catch (e: CancellationException) { throw e }
        catch (e: StoreLocationStart.Failure) { status = when (e.reason) {
            StoreLocationStart.PERMISSION_OFF -> StoreLocationTag.Status.PERMISSION_OFF
            StoreLocationStart.LOCATION_OFF -> StoreLocationTag.Status.LOCATION_OFF
            StoreLocationStart.START_BLOCKED -> StoreLocationTag.Status.START_BLOCKED
            else -> StoreLocationTag.Status.PROVIDER_ERROR
        } }
        catch (_: Exception) { message = "Could not start tagging. Check precise location permission and today's access, then try again. Your customer is still saved." }
        finally { busy = false; refresh++ }
    } }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
        if (granted[Manifest.permission.ACCESS_FINE_LOCATION] == true) start()
        else { status = StoreLocationTag.Status.PERMISSION_OFF; message = null }
    }
    StoreLocationProgress(status, message, busy, {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) start()
        else permission.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
    })
    if (status == StoreLocationTag.Status.PERMISSION_OFF) {
        SecondaryButton("Open app settings", {
            runCatching { context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                android.net.Uri.parse("package:${context.packageName}"))) }
                .onFailure { message = "Open your phone settings, choose Sunpride, then allow precise location." }
        })
    }
    if (gpsOff || status == StoreLocationTag.Status.LOCATION_OFF) {
        SecondaryButton("Open location settings", {
            runCatching { context.startActivity(Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS)) }
                .onFailure { message = "Open your phone settings and turn on Location, then try tagging again." }
        })
    }
}

@Composable
internal fun StoreLocationProgress(status: StoreLocationTag.Status, message: String?, busy: Boolean, onTag: () -> Unit) {
    Text(message ?: status.message)
    SecondaryButton(if (busy) "Starting GPS…" else if (status.retry) "Tag location now" else "Check GPS again", onTag, enabled = !busy)
    Text(StoreLocationTag.TIP)
}
