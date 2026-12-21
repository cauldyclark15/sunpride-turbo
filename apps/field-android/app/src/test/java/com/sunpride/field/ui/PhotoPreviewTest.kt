package com.sunpride.field.ui

import org.junit.Assert.*
import org.junit.Test

class PhotoPreviewTest {
    @Test fun samplingBoundsBothPortraitAndLandscapeBeforeAllocation() {
        assertEquals(8, previewSampleSize(6000, 4000, 800))
        assertEquals(8, previewSampleSize(4000, 6000, 800))
        assertEquals(1, previewSampleSize(600, 400, 800))
        assertEquals(4, previewSampleSize(720, 4000, 1024))
        for (width in listOf(720, 2000, 4000, 6000)) for (height in listOf(720, 2000, 4000, 6000)) {
            val sample = previewSampleSize(width, height, 720)
            assertTrue(width / sample <= 720 && height / sample <= 720)
        }
    }
}
