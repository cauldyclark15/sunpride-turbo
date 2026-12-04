package com.sunpride.van

import android.app.Application
import com.sunpride.van.telemetry.Telemetry

/** SP-0278: starts telemetry before anything else, so a crash during start-up is recorded too. */
class VanApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        Telemetry.init(this)
    }
}
