package com.sunpride.field.ui.diagnosticvisit

import com.sunpride.field.storage.StoreScope
import com.sunpride.field.sell.auth.NativeApi
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class NoPlanVisitTest {
    @Test fun visitStartsWithoutAPlanOrPlanningExplanation() {
        val row = VisitIntentFactory.create(StoreScope("sample-account","sample-phone","sample-area"),
            "visit.checkIn",null,null,null,null,"sample-store",listOf("sell"),null,null,null,null,null,at = 1_800_000_000_000)
        val payload = JSONObject(row.serializedOperation).getJSONObject("payload")
        assertTrue(payload.isNull("plannedVisitId"))
        assertFalse(payload.has("unplannedReason"))
        assertEquals("sample-store",payload.getString("outletId"))
        assertEquals("sell",payload.getJSONArray("intents").getString(0))
    }
    @Test fun anOptionalExplanationIsPreservedButNeverInvented() {
        val row = VisitIntentFactory.create(StoreScope("sample-account","sample-phone","sample-area"),
            "visit.checkIn",null,null,null,null,"sample-store",listOf("sell")," Buyer asked ",null,null,null,null)
        assertEquals("Buyer asked",JSONObject(row.serializedOperation).getJSONObject("payload").getString("unplannedReason"))
    }
    @Test fun phoneCanOpenItsOwnRouteDay() {
        assertTrue("/api/v1/van/day/open" in NativeApi.ALLOWED)
    }
}
