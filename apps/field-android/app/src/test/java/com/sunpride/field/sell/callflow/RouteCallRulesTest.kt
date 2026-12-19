package com.sunpride.field.sell.callflow

import com.sunpride.callflow.CallFlowEngine
import com.sunpride.callflow.CallFlowRefused
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class RouteCallRulesTest {
    private fun config(profile: String = "route_sales") = JSONObject("""{
      "definition":{"id":"route-default","version":1,"channelProfile":"$profile","steps":[
        {"key":"start","adapter":"check_in","label":"Start visit","required":true,"condition":"always"},
        {"key":"end","adapter":"check_out","label":"Next store","required":true,"condition":"always"}]},
      "policy":{"radiusMeters":100,"maxAccuracyMeters":50,"maxFixAgeMs":60000,"minDwellMs":0},
      "reasons":[{"code":"closed","label":"Store closed"}]
    }""")

    @Test fun routeNeedsNeitherPinNorLocationPermission() {
        val cfg = config()
        assertFalse(RouteCallRules.location(cfg, null, 1000))
        CallFlowEngine.close(cfg, setOf("start"), false, 1000,
            JSONObject().put("deviceTime", 1000).put("zeroSaleReason", "closed"))
    }

    @Test fun genuineRouteEvidenceDoesNotNeedOfficeApproval() {
        val fix = JSONObject().put("mockSignal", false).put("provider", "gps")
            .put("latitude", 10.3).put("longitude", 123.9).put("accuracyMeters", 100).put("capturedAt", 1000)
        assertFalse(RouteCallRules.location(config(), fix, 1000))
    }

    @Test fun routeStillRefusesMockOrBlockedEvidence() {
        for (fix in listOf(JSONObject().put("mockSignal", true).put("provider", "gps"),
            JSONObject().put("mockSignal", false).put("provider", "gps").put("integrityBlocked", true))) {
            assertThrows(CallFlowRefused::class.java) { RouteCallRules.location(config(), fix, 1000) }
        }
    }

    @Test fun otherProfilesKeepTheirExistingPinRequirement() {
        assertThrows(CallFlowRefused::class.java) { RouteCallRules.location(config("van_selling"), null, 1000) }
    }
}
