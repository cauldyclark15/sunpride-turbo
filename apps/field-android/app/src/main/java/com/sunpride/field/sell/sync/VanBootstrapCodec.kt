package com.sunpride.field.sell.sync

import com.sunpride.field.sell.data.*
import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate

object VanBootstrapCodec {
    internal fun objects(a: JSONArray): List<JSONObject> = (0 until a.length()).map { a.getJSONObject(it) }
    internal fun strings(a: JSONArray): List<String> = (0 until a.length()).map { a.getString(it) }
    internal fun nullable(o: JSONObject, key: String): String? = if (o.isNull(key)) null else o.getString(key)
    private fun base(o: JSONObject, key: String): Long = o.getString(key).toLong()
    fun policy(o: JSONObject) = VanPolicy(o.getBoolean("allowNegativeStock"), o.getBoolean("loadDiscrepancyRequiresApproval"),
        o.getBoolean("walkInAllowed"), strings(o.getJSONArray("loadDiscrepancyReasons")), strings(o.getJSONArray("damageReasons")),
        o.optJSONArray("paymentMethods")?.let(::paymentMethods) ?: PaymentMethod.CASH_ONLY,
        o.optJSONObject("damagePolicy")?.let { DamagePolicy(strings(it.getJSONArray("photoRequiredReasons")),it.getInt("approvalFromUnits"),it.getInt("photoMaxBytes")) },
        o.optJSONArray("voidReasons")?.let(::strings) ?: emptyList(),
        o.optJSONObject("voidApproval")?.let { VoidApproval(it.getBoolean("required"),base(it,"thresholdMinor"),nullable(it,"key")) },
        o.optJSONObject("cashReconciliation")?.let { CashReconciliationPolicy(it.getBoolean("approvalRequired"),base(it,"toleranceMinor"),
            strings(it.getJSONArray("reasons")),nullable(it,"key")) },
        o.optJSONObject("stockReconciliation")?.let { StockReconciliationPolicy(it.getBoolean("approvalRequired"),
            strings(it.getJSONArray("reasons")),nullable(it,"key")) },
        o.optJSONObject("tripClose")?.let { TripClosePolicy(it.getBoolean("requireCashCount"),it.getBoolean("requireStockCount"),
            it.getBoolean("requireUploadsSent"),it.getBoolean("exceptionsNeedReview")) },o.optInt("operationsVersion",0),o.optJSONObject("fiscal")?.toString(),o.optJSONObject("schemes")?.toString(),
        handheld = o.optJSONObject("handheld")?.let(::handheld),
        vanDay = com.sunpride.field.sell.vanday.VanDayCodec.decode(o.optJSONObject("vanDay")),splitTender = o.optBoolean("splitTender",false),
        refunds = com.sunpride.field.sell.pos.RefundPolicy.decode(o.optJSONObject("refunds")),
        // VAN-034: a van-only handheld (no POS mode) has no storePos; its limit rides policy.privilegeCap.
        privilegeCap = com.sunpride.field.sell.selling.PrivilegeCapInfo.decode(o.optJSONObject("storePos")?.optJSONObject("privilegeCap") ?: o.optJSONObject("privilegeCap")),
        privilegeDiscount = com.sunpride.field.sell.selling.PrivilegeSwitch.decode(o.optJSONObject("privilegeDiscount")),
        pickupDecisions = com.sunpride.field.sell.pos.PickupDecision.decode(o.optJSONArray("pickupDecisions")),
        routeStoreJson = o.optJSONObject("routeStore")?.toString())
    /** Optional display text: trimmed, bounded, no control characters; anything else is simply not shown. */
    fun handheld(h: JSONObject): HandheldInfo = HandheldInfo(clean(h,"vehicleCode",40),clean(h,"plateNumber",40),clean(h,"supervisorName",80),clean(h,"supervisorPhone",30),
        // VAN-014: a server that names the load approver is followed even when it names nobody; an older one only knows the supervisor.
        if (h.has("loadApproverName")) clean(h,"loadApproverName",80) else clean(h,"supervisorName",80))
    private fun clean(o: JSONObject, key: String, max: Int): String? = if (o.isNull(key)) null else o.optString(key,"").trim().takeIf { it.isNotEmpty() && it.length <= max && it.none(Char::isISOControl) }

    /** VAN-012: optional; a policy cached before it (or an older server) allows cash only. */
    fun paymentMethods(a: JSONArray): List<PaymentMethod> {
        val methods = objects(a).map { PaymentMethod(it.getString("code"), it.getString("label"), PaymentKind.of(it.getString("kind")),
            it.getBoolean("referenceRequired"), nullable(it,"referenceLabel")) }
        require(methods.isNotEmpty() && methods.size <= 12 && methods.map { it.code }.distinct().size == methods.size)
        require(methods.all { Regex("^[a-z][a-z0-9_]{0,31}$").matches(it.code) && it.label.isNotBlank() && it.label.length <= 40 })
        // Cash gives change and credit charges the account: neither carries a reference.
        require(methods.none { it.kind != PaymentKind.OTHER && it.referenceRequired })
        return methods
    }
    fun trip(o: JSONObject): Trip = Trip(o.getString("tripId"), o.getString("tripNumber"), o.getString("status"), o.getString("serviceDate"),
        o.optJSONObject("vehicle")?.let { Vehicle(it.getString("vehicleId"), it.getString("vehicleCode"), it.getString("plateNumber"), nullable(it,"name")) },
        o.optJSONObject("route")?.let { Route(it.getString("routeId"), it.getString("code"), it.getString("name")) },
        nullable(o,"driverName"), nullable(o,"helperName"), o.getString("truckLocationId"), nullable(o,"routeSessionId"),
        if (o.isNull("startedAt")) null else o.getLong("startedAt"),
        openingFloatCentavos = if (o.isNull(com.sunpride.field.sell.pos.OpeningFloat.FIELD)) null else o.getLong(com.sunpride.field.sell.pos.OpeningFloat.FIELD).also { require(it in 0..com.sunpride.field.sell.pos.OpeningFloat.MAX_CENTAVOS) })
    fun line(o: JSONObject): LoadLine = LoadLine(o.getInt("lineNumber"), o.getString("productId"), o.getString("productCode"),
        o.getString("productName"), o.getString("uomCode"), base(o,"quantityScale"), nullable(o,"lotNumber"), base(o,"expectedBase"),
        if (o.isNull("actualBase")) null else base(o,"actualBase"), nullable(o,"discrepancyReason"))
    fun product(o: JSONObject): Product {
        val barcodes = strings(o.getJSONArray("barcodes"))
        // Optional (VAN-009); a cache written before it simply has no unit per barcode.
        val units = o.optJSONArray("barcodeUnits")?.let(::objects)?.map {
            BarcodeUnit(it.getString("barcode"), it.getString("uomCode"), if (it.isNull("baseQuantity")) null else base(it,"baseQuantity"))
        } ?: emptyList()
        require(units.all { it.barcode in barcodes && (it.baseQuantity == null || it.baseQuantity > 0) })
        require(units.map { it.barcode }.distinct().size == units.size)
        return Product(o.getString("productId"), o.getString("code"), o.getString("name"), o.getString("uomCode"),
            base(o,"quantityScale"), barcodes, units,
            o.optJSONObject("catalogue")?.let(com.sunpride.catalogue.CatalogueDetails::decode),
            if (o.isNull("category") || !o.has("category")) null else o.optString("category").trim().take(60).takeIf { it.isNotEmpty() })
    }
    fun customer(o: JSONObject): Customer {
        val mode = when {
            !o.has("priceListId") -> CustomerPriceListMode.LEGACY
            o.isNull("priceListId") -> CustomerPriceListMode.NONE
            else -> CustomerPriceListMode.GOVERNED
        }
        return Customer(o.getString("outletId"), o.getString("code"), o.getString("name"), nullable(o,"address"),
            if (o.isNull("sequence")) null else o.getInt("sequence"), o.getString("source"),
            credit = o.optJSONObject("credit")?.let { CustomerCredit(it.getInt("termsDays").also { d -> require(d in 1..180) }, base(it,"availableMinor")) },
            priceListId = if (mode == CustomerPriceListMode.GOVERNED) o.getString("priceListId") else null,
            priceListMode = mode)
    }
    fun promotionUnit(o: JSONObject) = PromotionUnit(o.getString("productId"),o.getString("uomCode"),o.getInt("quantity").also { require(it > 0) })
    /** The office stores `exclusive`/`stack` (promotions.stacking check, pricing-routes); the scheme wire uses
     * `stackable`. The engine reads anything but `exclusive` as stackable. Refusing `stack` failed the whole bootstrap. */
    val STACKING = setOf("exclusive", "stack", "stackable")
    fun promotion(o: JSONObject): Promotion {
        val from = o.getLong("effectiveFrom")
        val to = if (o.isNull("effectiveTo")) null else o.getLong("effectiveTo")
        require(to == null || to > from)
        val r = o.getJSONObject("rule")
        val rule = when (r.getString("kind")) {
            "buy_x_get_y" -> PromotionRule.BuyXGetY(promotionUnit(r.getJSONObject("buy")),promotionUnit(r.getJSONObject("free")))
            "percent_off" -> PromotionRule.PercentOff(promotionUnit(r.getJSONObject("item")),r.getInt("percentOffBasisPoints").also { require(it in 1..10_000) })
            "bundle" -> {
                val components = objects(r.getJSONArray("components")).map(::promotionUnit)
                require(components.size >= 2 && components.map { it.productId }.distinct().size == components.size)
                PromotionRule.Bundle(components,r.getString("bundlePriceMinor").toLong().also { require(it >= 0) })
            }
            else -> throw IllegalArgumentException("Unknown promotion")
        }
        val version=if(o.has("engineVersion"))o.getInt("engineVersion") else 0;require(version in 0..1)
        val stacking=if(o.has("stacking"))o.getString("stacking") else "exclusive";require(stacking in STACKING)
        fun list(key:String):List<String>?=o.optJSONArray(key)?.let{a->require(a.length()<=600);(0 until a.length()).map{a.getString(it)}}
        val outlets=list("outletIds");if(version==1)require(!outlets.isNullOrEmpty()&&outlets.distinct().size==outlets.size)
        return Promotion(o.getString("promotionId"),o.getString("code"),o.getString("name"),
            nullable(o,"priceListId"),from,to,rule,version,if(o.has("precedence"))o.getInt("precedence") else 100,
            stacking,nullable(o,"exclusionGroup"),list("excludes")?:emptyList(),outlets)
    }
    fun promotionJson(p: Promotion): JSONObject {
        val rule = when (val r = p.rule) {
            is PromotionRule.BuyXGetY -> JSONObject().put("kind","buy_x_get_y").put("buy",unitJson(r.buy)).put("free",unitJson(r.free))
            is PromotionRule.PercentOff -> JSONObject().put("kind","percent_off").put("item",unitJson(r.item)).put("percentOffBasisPoints",r.percentOffBasisPoints)
            is PromotionRule.Bundle -> JSONObject().put("kind","bundle").put("components",JSONArray(r.components.map(::unitJson))).put("bundlePriceMinor",r.bundlePriceMinor.toString())
        }
        return JSONObject().put("promotionId",p.promotionId).put("code",p.code).put("name",p.name)
            .put("priceListId",p.priceListId ?: JSONObject.NULL).put("effectiveFrom",p.effectiveFrom)
            .put("effectiveTo",p.effectiveTo ?: JSONObject.NULL).put("rule",rule)
            .put("engineVersion",p.engineVersion).put("precedence",p.precedence).put("stacking",p.stacking)
            .put("exclusionGroup",p.exclusionGroup?:JSONObject.NULL).put("excludes",JSONArray(p.excludes)).put("outletIds",p.outletIds?.let{JSONArray(it)}?:JSONObject.NULL)
    }
    private fun unitJson(u: PromotionUnit) = JSONObject().put("productId",u.productId).put("uomCode",u.uomCode).put("quantity",u.quantity)
    fun damageRecords(a: JSONArray): List<DamageRecord> = objects(a).map {
        DamageRecord(it.getString("damageId"),it.getString("clientRequestId"),it.getString("productId"),
            it.getString("uomCode"),base(it,"quantityScale"),base(it,"quantityBase"),
            it.getString("reason"),it.getString("status"),it.getLong("recordedAt"),nullable(it,"decisionNote"))
    }
    /** NF-R5V-5: the machine code for a bundle whose unit has no payment methods turned on. */
    const val NO_PAYMENT_METHODS = "no_payment_methods"
    fun decode(text: String): VanBootstrap {
        // NF-R5V-5: an empty office tender list is a setup gap, not a broken response. Name it so the phone
        // says "ask the office to set up payments" instead of the generic "paused until the office confirms".
        val methods = runCatching { JSONObject(text).optJSONObject("policy")?.optJSONArray("paymentMethods") }.getOrNull()
        if (methods != null && methods.length() == 0) throw VanSyncFailure(NO_PAYMENT_METHODS, false)
        return decodeChecked(text)
    }
    private fun decodeChecked(text: String): VanBootstrap = try {
        val o = JSONObject(text)
        o.remove("_v2")
        // Versioned v2 extension; the frozen v1 validator continues to validate its original fields.
        val routeOps = o.optJSONObject("vanOps")
        o.remove("vanOps")
        val operationsVersion = o.getJSONObject("policy").optInt("operationsVersion",0)
        o.getJSONObject("policy").remove("operationsVersion")
        require(operationsVersion in 0..1 && (operationsVersion == 0 || routeOps?.getInt("version") == 1))
        // F-019 F-616: validate negotiated extensions without changing frozen v1.
        val legacy = JSONObject(o.toString())
        objects(legacy.getJSONArray("products")).forEach { it.remove("catalogue"); it.remove("category") }
        // SP-0341: customer master/lifecycle/address details are v2 additions, not frozen-v1 keys.
        // Strip only the validation copy; retain the full customer in the cached snapshot.
        objects(legacy.getJSONArray("customers")).forEach {
            it.remove("channel"); it.remove("customerMaster"); it.remove("customerState"); it.remove("addressParts")
        }
        legacy.getJSONObject("policy").remove("fiscal")
        legacy.optJSONArray("promotions")?.let(::objects)?.forEach{p->listOf("engineVersion","precedence","stacking","exclusionGroup","excludes","outletIds").forEach(p::remove)}
        legacy.getJSONObject("policy").remove("schemes")
        legacy.getJSONObject("policy").remove("storePos")
        legacy.getJSONObject("policy").remove("handheld")
        legacy.getJSONObject("policy").remove("vanDay")
        legacy.getJSONObject("policy").remove("splitTender")
        legacy.getJSONObject("policy").remove("refunds")
        legacy.getJSONObject("policy").remove("privilegeCap")
        // SP-0169: the office's Senior/PWD switch is a negotiated v2 addition (params.privilegeSwitch).
        legacy.getJSONObject("policy").remove("privilegeDiscount")
        // r6van3: the office's pickup decisions on held returns are a negotiated v2 addition (params.pickupDecisions).
        legacy.getJSONObject("policy").remove("pickupDecisions")
        legacy.getJSONObject("policy").remove("routeStore")
        // VAN-081: retain tripFacts in the cached policy, but never validate it as a frozen v1 key.
        legacy.getJSONObject("policy").remove("tripFacts")
        // IP-P0: the trip float and the recount facts are negotiated v2 additions to the frozen trip and load.
        legacy.optJSONObject("trip")?.remove(com.sunpride.field.sell.pos.OpeningFloat.FIELD)
        // NF-5: the trip's office-held cash per sale is a v2 handheld addition too (read by CashReconciliationStore).
        legacy.optJSONObject("trip")?.remove(com.sunpride.field.sell.pos.ServerTripCash.FIELD)
        // r6van4: truck stock the office will not let leave for a sale is a v2 handheld addition (read by HeldStock).
        legacy.optJSONObject("trip")?.remove(com.sunpride.field.sell.pos.HeldStock.FIELD)
        legacy.optJSONObject("load")?.let { it.remove("confirmRequestId"); it.remove("rejectionNote") }
        // SP-0192: store mode (policy.storePos) is not part of the Field app; its block is only stripped, never used.
        VanWireSchema.validate(legacy)
        if (o.getJSONObject("policy").has("fiscal")) {
            com.sunpride.field.sell.fiscal.FiscalNumbers.ranges(o.getJSONObject("policy"))
        }
        if (o.getString("type") != "van.bootstrap.response") throw VanWireFailure()
        val day = o.getString("serviceDate"); LocalDate.parse(day)
        val t = o.optJSONObject("trip")?.let(::trip)
        val l = o.optJSONObject("load")?.let { Load(it.getString("loadId"), it.getString("status"), objects(it.getJSONArray("lines")).map(::line),
            confirmRequestId = nullable(it,"confirmRequestId"), rejectionNote = nullable(it,"rejectionNote")) }
        val ps = objects(o.getJSONArray("products")).map(::product)
        val cs = objects(o.getJSONArray("customers")).map(::customer)
        o.getJSONObject("policy").optJSONObject("schemes")?.let { s ->
            require(s.getInt("engineVersion") == 1)
            val contexts = objects(s.getJSONArray("outlets"))
            require(contexts.size <= 600 && contexts.map { it.getString("outletId") }.toSet() == cs.map { it.outletId }.toSet())
            require(contexts.map { it.getString("outletId") }.distinct().size == contexts.size)
            require(contexts.all { it.getInt("engineVersion") == 1 && it.getJSONArray("promotions").length() <= 500 })
        }
        val stocks = objects(o.getJSONArray("truckStock")).map { TruckStock(it.getString("productId"),base(it,"availableBase"),base(it,"damagedBase")) }
        val prices = o.optJSONArray("priceLines")?.let(::objects)?.map {
            val minor = it.getString("unitPriceMinor").toLong()
            val from = it.getLong("effectiveFrom")
            val to = if (it.isNull("effectiveTo")) null else it.getLong("effectiveTo")
            require(minor >= 0 && (to == null || to > from))
            PriceLine(it.getString("priceListId"),it.getString("productId"),it.getString("uomCode"),minor,
                it.getString("currency"),from,to,nullable(it,"priceListCode"))
        } ?: emptyList()
        val productIds = ps.map { it.productId }.toSet()
        require(prices.all { it.productId in productIds })
        require(prices.map { it.priceListId to it.productId }.distinct().size == prices.size)
        val promotions = o.optJSONArray("promotions")?.let(::objects)?.map(::promotion) ?: emptyList()
        require(promotions.map { it.promotionId }.distinct().size == promotions.size)
        require(promotions.map { it.code }.distinct().size == promotions.size)
        require(promotions.map{it.engineVersion}.distinct().size<=1&&promotions.all{p->p.outletIds?.all{id->cs.any{it.outletId==id}}!=false})
        fun units(p: Promotion): List<PromotionUnit> = when (val r = p.rule) {
            is PromotionRule.BuyXGetY -> listOf(r.buy,r.free)
            is PromotionRule.PercentOff -> listOf(r.item)
            is PromotionRule.Bundle -> r.components
        }
        require(promotions.flatMap { units(it) }.all { it.productId in productIds && it.quantity > 0 })
        // Promotions are validated by the wire schema and by the domain constraints above before storage/evaluation.
        require(t == null && l == null || t != null && t.serviceDate == day)
        require(ps.all { it.quantityScale > 0 } && l?.lines?.all { it.quantityScale > 0 } != false)
        require(ps.map { it.productId }.distinct().size == ps.size && cs.map { it.outletId }.distinct().size == cs.size)
        require(stocks.map { it.productId }.distinct().size == stocks.size)
        require(l == null || l.lines.map { it.lineNumber }.distinct().size == l.lines.size)
        VanBootstrap(o.getLong("serverTime"), day, o.getJSONObject("seller").let { Seller(it.getString("profileId"),it.getString("name")) },
            policy(o.getJSONObject("policy").put("operationsVersion",operationsVersion)),t,l,stocks,ps,cs,prices,o.optJSONArray("damageRecords")?.let(::damageRecords) ?: emptyList(),promotions,routeOps?.toString())
    } catch (_: Exception) { throw VanWireFailure() }
    fun bootstrapRequest(deviceId: String): ByteArray = JSONObject().put("type","van.bootstrap.request").put("contractVersion",1).put("deviceId",deviceId).toString().toByteArray(Charsets.UTF_8)
    /** Validation copy only: v2 additions do not belong to the frozen v1 schema.
     * Never enqueue or transmit this copy; the original operation retains its exact fields. */
    internal fun v1ValidationOperation(op: String): String = JSONObject(op).also { o ->
        o.optJSONObject("payload")?.apply {
            remove(com.sunpride.field.sell.pos.OpeningFloat.FIELD)
            remove("stockIn")
        }
    }.toString()
    /** Concatenate persisted operation JSON verbatim, never parse/re-serialize queued bytes. */
    fun pushRequest(deviceId: String, operations: List<String>): ByteArray {
        require(operations.size in 1..20)
        operations.forEach { val op = JSONObject(it); require(op.getString("kind") in setOf("trip.start","load.confirm","truck.damage")) }
        return ("{\"type\":\"van.push.request\",\"contractVersion\":1,\"deviceId\":" + JSONObject.quote(deviceId) + ",\"operations\":[" + operations.joinToString(",") + "]}").toByteArray(Charsets.UTF_8)
    }
    fun pushResults(text: String): List<PushResult> = try {
        val o = JSONObject(text); VanWireSchema.validate(o); require(o.getString("type") == "van.push.response")
        objects(o.getJSONArray("results")).map { r -> PushResult(r.getString("kind"),r.getString("clientRequestId"),r.getString("status"),
            r.optJSONObject("ack")?.let { PushAck(it.getString("entityId"),nullable(it,"movementId"),it.getLong("serverTime")) },
            if (r.has("code")) r.getString("code") else null) }
    } catch (_: Exception) { throw VanWireFailure() }
}
