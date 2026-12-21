package com.sunpride.field.ui

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Sample before allocating pixels, including tall portrait images. No full-resolution intermediate. */
internal fun previewSampleSize(width: Int, height: Int, maxSide: Int): Int {
    require(maxSide > 0)
    var sample = 1
    while (maxOf(width, height) / sample > maxSide && sample < (1 shl 29)) sample *= 2
    return sample
}

internal fun decodePhoto(bytes: ByteArray, maxSide: Int): Bitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
    return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply {
        inSampleSize = previewSampleSize(bounds.outWidth, bounds.outHeight, maxSide)
    })
}

internal fun decodePhotoFile(path: String, maxSide: Int): Bitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(path, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
    return BitmapFactory.decodeFile(path, BitmapFactory.Options().apply {
        inSampleSize = previewSampleSize(bounds.outWidth, bounds.outHeight, maxSide)
    })
}

/** One screen-sized decode per changed photo, off Main; disposal releases the screen's reference. */
@Composable
internal fun rememberPhotoPreview(bytes: ByteArray?): ImageBitmap? {
    val density = LocalDensity.current.density
    val side = (LocalConfiguration.current.screenWidthDp * density).toInt().coerceAtLeast(1)
    val image by produceState<ImageBitmap?>(null, bytes, side) {
        value = bytes?.let { withContext(Dispatchers.Default) { decodePhoto(it, side)?.asImageBitmap() } }
    }
    return image
}
