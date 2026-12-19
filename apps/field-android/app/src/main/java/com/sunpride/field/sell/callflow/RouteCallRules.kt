package com.sunpride.field.sell.callflow

import com.sunpride.callflow.CallFlowEngine
import com.sunpride.callflow.CallFlowRefused
import org.json.JSONObject

/** Wave 1 routes record location without needing an office-approved store pin. */
object RouteCallRules {
    fun isRoute(config: JSONObject) = config.optJSONObject("definition")?.optString("channelProfile") == "route_sales"

    fun location(config: JSONObject, fix: JSONObject?, at: Long, approvedOutside: Boolean = false): Boolean {
        if (!isRoute(config)) return CallFlowEngine.location(config, fix, at, approvedOutside)
        CallFlowEngine.validate(config)
        if (fix != null && (fix.opt("mockSignal") != false || fix.optBoolean("integrityBlocked") ||
                fix.optString("provider") !in setOf("gps", "network", "fused"))) {
            throw CallFlowRefused("Use real location. Try outside.")
        }
        // False means no radius exception was used, not that distance was verified.
        return false
    }
}
