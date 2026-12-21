package com.sunpride.field.sell.scanning

import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class ScanFeedbackStartupTest {
    @Test fun openingSellingDoesNotOpenAudioOrVibrationBeforeAScan() {
        val feedback = AndroidScanFeedback(InstrumentationRegistry.getInstrumentation().targetContext)
        val resources = feedback.javaClass.declaredFields.filter { Lazy::class.java.isAssignableFrom(it.type) }
        assertEquals(2, resources.size)
        resources.forEach { field ->
            field.isAccessible = true
            assertFalse((field.get(feedback) as Lazy<*>).isInitialized())
        }
    }
}
