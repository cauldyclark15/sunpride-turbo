package com.sunpride.field

import android.app.Application
import com.sunpride.field.telemetry.Telemetry

/** SP-0277: telemetry (and its crash capture) starts with the process, so workers and services are covered too. */
class FieldApplication : Application() {
    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        com.sunpride.field.sell.ui.LookImages.trim()
    }
    override fun onLowMemory() {
        super.onLowMemory()
        com.sunpride.field.sell.ui.LookImages.trim()
    }
    override fun onCreate() {
        super.onCreate()
        Telemetry.init(this, BuildConfig.SUNPRIDE_API_ORIGIN)
        // The app's normal bearer when signed in; telemetry is sent anonymously otherwise.
        Telemetry.token = { FieldPhoneSupport.backend(this).telemetryToken() }
    }
}
