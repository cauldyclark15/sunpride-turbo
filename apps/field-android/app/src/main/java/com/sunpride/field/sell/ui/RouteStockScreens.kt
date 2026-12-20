package com.sunpride.field.sell.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import com.sunpride.field.sell.sync.VanBootstrapCodec

@Composable fun CheckLoadScreen(c: VanController) {
    val sheet = c.routeDay?.optJSONObject("stockIn")
    if (sheet == null) { LegacyCheckLoadScreen(c); return }
    val lines = VanBootstrapCodec.objects(sheet.getJSONArray("lines"))
    val counts = remember(c.trip?.tripId) { mutableStateMapOf<String,String>() }
    lines.forEach { l -> counts.putIfAbsent(l.getString("productId"),VanRules.quantity(l.getString("expectedBase").toLong(),l.getString("quantityScale").toLong())) }
    val parsed = lines.associate { l -> l.getString("productId") to VanRules.parseQuantity(counts[l.getString("productId")] ?: "",l.getString("quantityScale").toLong()) }
    val confirmed = sheet.getBoolean("confirmed")
    ScreenFrame("Loaded stock",c::back,action=if(confirmed) "Start day" else "Confirm",actionTag="confirm-route-stock",enabled=!c.busy && parsed.values.all {it!=null},
        onAction={if(confirmed)c.open(Page.START) else c.confirmRouteStock(parsed.mapValues {checkNotNull(it.value)})},message=c.message) {
        Text("Check what is on your van.")
        lines.forEach { l ->
            val id=l.getString("productId")
            SectionCard(l.getString("name")) {
                Text("Loaded · ${VanRules.quantity(l.getString("expectedBase").toLong(),l.getString("quantityScale").toLong())} ${l.getString("uomCode")}")
                LabeledField("Actual",counts[id] ?: "",{counts[id]=it},"route-loaded-$id",numeric=true,enabled=!confirmed && !c.busy,maxLength=24)
            }
        }
    }
}

/** The independent checker's signed result is downloaded, then confirmed by the salesman. */
@Composable fun RouteAuditCard(c: VanController) {
    val audit=c.routeDay?.optJSONObject("audit") ?: return
    SectionCard("Stock check") {
        Text(audit.optString("checker"),style=MaterialTheme.typography.bodySmall)
        VanBootstrapCodec.objects(audit.getJSONArray("lines")).forEach { l ->
            val scale=l.getString("quantityScale").toLong()
            Text(l.getString("name"),style=MaterialTheme.typography.titleMedium)
            Text("Expected ${VanRules.quantity(l.getString("expectedBase").toLong(),scale)} · Counted ${VanRules.quantity(l.getString("countedBase").toLong(),scale)}")
            Text("Difference ${VanRules.quantity(l.getString("differenceBase").toLong(),scale)} ${l.getString("uom")}",Modifier.testTag("route-audit-${l.getString("productId")}"))
        }
        if(audit.optBoolean("confirmed")) Text("Count confirmed",Modifier.testTag("route-audit-confirmed"))
        else PrimaryBottomButton("Confirm count",c::confirmRouteAudit,!c.busy,"confirm-route-audit")
    }
}
