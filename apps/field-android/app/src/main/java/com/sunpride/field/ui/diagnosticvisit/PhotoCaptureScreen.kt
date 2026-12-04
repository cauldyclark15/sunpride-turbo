package com.sunpride.field.ui.diagnosticvisit

import com.sunpride.field.ui.bottomSafe

import android.Manifest
import android.content.pm.PackageManager
import android.util.Size
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageCapture
import androidx.camera.core.ImageCaptureException
import androidx.camera.core.Preview
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import com.sunpride.field.ui.FieldController
import com.sunpride.field.ui.PrimaryBottomButton
import com.sunpride.field.ui.SectionCard
import com.sunpride.field.ui.SunprideTokens
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.io.ByteArrayOutputStream

/** Instrumentation-only seam: a fixed JPEG instead of the camera. Always null in production. */
internal object PhotoCameraSeam {
    @Volatile var fake: (() -> ByteArray)? = null
    /** Instrumentation-only: act as if the camera prompt was already answered "Don't allow". */
    @Volatile var denied: Boolean = false
}

/**
 * AND-016: choose the photo type, take the photo with CameraX, keep it. The JPEG is sealed on the
 * phone immediately; nothing here waits for a network, so taking photos never holds up the call.
 */
@Composable
fun PhotoCaptureScreen(controller: FieldController, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val fake = PhotoCameraSeam.fake
    var type by remember { mutableStateOf<String?>(null) }
    var keptPhoto by remember { mutableStateOf<ByteArray?>(null) }
    var keptAt by remember { mutableStateOf(0L) }
    val formScope = androidx.compose.runtime.rememberCoroutineScope()
    val draft = com.sunpride.field.ui.rememberFormDraft(controller, "photo:${controller.diagnostic?.outletId}") { o ->
        type = o.optString("type").takeIf { it.isNotBlank() }; keptAt = o.optLong("at")
        keptPhoto = o.optString("photo").takeIf { it.isNotBlank() }?.let { java.util.Base64.getDecoder().decode(it) }
    }
    var capture by remember { mutableStateOf<ImageCapture?>(null) }
    var taking by remember { mutableStateOf(false) }
    var cameraError by remember { mutableStateOf<String?>(null) }
    val denied = PhotoCameraSeam.denied
    val activity = context as? android.app.Activity
    var granted by remember { mutableStateOf(!denied && (fake != null || ContextCompat.checkSelfPermission(context,
        Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED)) }
    var asked by remember { mutableStateOf(denied) }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        granted = it; asked = true
        com.sunpride.field.telemetry.Telemetry.permission(context, android.Manifest.permission.CAMERA, it) // SP-0277
    }
    /** Saved under the type chosen when the shutter was pressed. */
    fun keep(chosen: String, bytes: ByteArray, at: Long) {
        keptPhoto = bytes; keptAt = at
        controller.savePhoto(chosen, bytes, at) { formScope.launch { runCatching { draft.clear() } } }
    }
    fun shoot() {
        val chosen = type ?: return
        if (taking || controller.busy) return
        fake?.let { keep(chosen, it(), System.currentTimeMillis()); return }
        val camera = capture ?: return
        taking = true; cameraError = null
        val out = ByteArrayOutputStream()
        val at = System.currentTimeMillis()
        // Written to memory, never to shared storage or the gallery; CameraX records EXIF orientation.
        camera.takePicture(ImageCapture.OutputFileOptions.Builder(out).build(), ContextCompat.getMainExecutor(context),
            object : ImageCapture.OnImageSavedCallback {
                override fun onImageSaved(output: ImageCapture.OutputFileResults) {
                    taking = false
                    keep(chosen, out.toByteArray(), at)
                }
                override fun onError(exception: ImageCaptureException) {
                    com.sunpride.field.telemetry.Telemetry.error("camera", "visit_photo_capture_failed", exception) // SP-0277
                    taking = false; cameraError = "Couldn't take the photo. Try again."
                }
            })
    }
    val photoDraftValue = remember(keptPhoto, type, keptAt) { Triple(type,keptAt,keptPhoto) }
    Column(modifier.fillMaxSize().bottomSafe().padding(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 12.dp)) {
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            SectionCard("Photo type") {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    controller.photoTypeChoices().forEach { option ->
                        ChoiceRow(option.label, type == option.code, { type = option.code },
                            Modifier.testTag("photo-type-${option.code}"), !controller.busy && !taking)
                    }
                }
            }
            // FLD-099: without the camera there is no preview box; the reason sits by the Allow camera button below,
            // where a centred line in a 3:4 box used to fall under the fold on a 360 dp phone.
            if (fake != null || granted) Box(Modifier.fillMaxWidth().aspectRatio(3f / 4f).clip(SunprideTokens.shapes.small)
                .testTag("photo-preview"), contentAlignment = Alignment.Center) {
                if (fake != null) Text("Test camera", color = MaterialTheme.colorScheme.onSurfaceVariant)
                else CameraPreview({ capture = it }, { cameraError = "Camera unavailable on this phone." }, Modifier.fillMaxSize())
            }
            Text("Photos stay on this phone, locked, until they upload. You can end the call before they do.",
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            androidx.compose.foundation.layout.Spacer(Modifier.height(16.dp))
        }
        androidx.compose.foundation.layout.Spacer(Modifier.height(12.dp))
        // FLD-147: why Take photo kept nothing (no fresh location, day closed…) sits by the button, never below the
        // 3:4 preview where a 360 dp phone cannot see it.
        (cameraError ?: controller.diagnosticError)?.let {
            Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.padding(bottom = 8.dp).testTag("photo-error"))
        }
        if (!granted && fake == null) Text(if (asked) "Camera access is off. Allow it in Settings to take visit photos."
            else "Allow camera access to take visit photos.", style = MaterialTheme.typography.bodyMedium,
            modifier = Modifier.padding(bottom = 8.dp).testTag("camera-permission"))
        com.sunpride.field.ui.FormDraftControls(draft, { JSONObject().put("type",photoDraftValue.first).put("at",photoDraftValue.second)
            .put("photo",photoDraftValue.third?.let { java.util.Base64.getEncoder().encodeToString(it) }) }, !taking && !controller.busy)
        if (keptPhoto != null) com.sunpride.field.ui.SecondaryButton("Remove kept photo", { keptPhoto = null }, enabled = !taking && !controller.busy)
        if (keptPhoto != null) com.sunpride.field.ui.SecondaryButton("Save kept photo", {
            type?.let { keep(it, keptPhoto!!, keptAt) }
        }, enabled = !taking && !controller.busy)
        PrimaryBottomButton(if (taking) "Taking photo…" else if (!granted) "Allow camera" else "Take photo", {
            if (granted) shoot()
            else if (asked && activity?.let { ActivityCompat.shouldShowRequestPermissionRationale(it, Manifest.permission.CAMERA) } == false)
                runCatching { context.startActivity(android.content.Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    android.net.Uri.fromParts("package", context.packageName, null))) }
            else permission.launch(Manifest.permission.CAMERA)
        }, Modifier.testTag("photo-take"),
            type != null && !taking && !controller.busy && (!granted || fake != null || capture != null))
    }
}

@Composable
internal fun CameraPreview(onReady: (ImageCapture) -> Unit, onFailed: () -> Unit, modifier: Modifier, front: Boolean = false) {
    val context = LocalContext.current
    val owner = androidx.lifecycle.compose.LocalLifecycleOwner.current
    val view = remember { PreviewView(context).apply {
        scaleType = PreviewView.ScaleType.FILL_CENTER
        implementationMode = PreviewView.ImplementationMode.COMPATIBLE
    } }
    DisposableEffect(owner,front) {
        val future = ProcessCameraProvider.getInstance(context)
        var provider: ProcessCameraProvider? = null
        future.addListener({
            try {
                val cameras = future.get().also { provider = it }
                val preview = Preview.Builder().build().also { it.setSurfaceProvider(view.surfaceProvider) }
                // About 2 MP JPEG at quality 85: legible shelves and price tags, well under the 10 MB limit.
                val still = ImageCapture.Builder()
                    .setCaptureMode(ImageCapture.CAPTURE_MODE_MINIMIZE_LATENCY)
                    .setJpegQuality(85)
                    .setResolutionSelector(ResolutionSelector.Builder().setResolutionStrategy(
                        ResolutionStrategy(Size(1600, 1200), ResolutionStrategy.FALLBACK_RULE_CLOSEST_LOWER_THEN_HIGHER)).build())
                    .build()
                cameras.unbindAll()
                cameras.bindToLifecycle(owner, if(front)CameraSelector.DEFAULT_FRONT_CAMERA else CameraSelector.DEFAULT_BACK_CAMERA, preview, still)
                onReady(still)
            } catch (e: kotlinx.coroutines.CancellationException) { throw e }
            catch (_: Exception) { onFailed() }
        }, ContextCompat.getMainExecutor(context))
        onDispose { provider?.unbindAll() }
    }
    AndroidView({ view }, modifier)
}
