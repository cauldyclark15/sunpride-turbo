package com.sunpride.field.census

import org.json.JSONArray
import org.json.JSONObject
import java.util.Base64
import java.util.Locale

/** SP-0170 "Add customer" (the field app's new-store flow): the agent's part of the client's
 * customer sheet (SPEC rule 10), its dependent pickers and the census.capture payload carrying the
 * contract's `customer` object. Pure logic; CensusScreen renders it. */
object CustomerCapture {
    // SP-0182: same free-text policy as the web. Emails, list keys and identifiers keep their case.
    private val titleCaseFields = (CustomerMaster.FIELDS + CustomerMaster.NAME_FIELDS).filter {
        it.kind == CustomerMaster.Kind.TEXT && !it.key.endsWith("Code") && it.key != "clusterNo"
    }.map { it.key }.toSet()
    private val words = Regex("\\p{L}[\\p{L}\\p{M}]*(?:['’][\\p{L}\\p{M}]+)*")
    private val nameParts = Regex("(^|['’])([\\p{L}\\p{M}]+)")
    fun normalizeText(key: String, value: String): String {
        if (key !in titleCaseFields) return value
        return words.replace(value.lowercase(Locale.ROOT)) { word ->
            nameParts.replace(word.value) { match ->
                val separator = match.groupValues[1]; val part = match.groupValues[2]
                // Preserve possessive 's; capitalize O'Neil and D’Angelo.
                separator + if (separator.isNotEmpty() && part == "s") part
                    else part.take(1).uppercase(Locale.ROOT) + part.drop(1)
            }
        }
    }

    /** Offline setup from census-config `customerMaster` (reference lists, default Sales Organization,
     * the provinces of the agent's customers whose barangays the phone keeps). */
    data class Setup(val salesOrgCode: String, val provinceCodes: List<String>, val index: CustomerMaster.ReferenceIndex, val enrollmentFields: List<EnrollmentFields.Field> = emptyList()) {
        fun options(list: String, salesOrgCode: String? = null, channelCode: String? = null, group1Code: String? = null) =
            index.options(list, salesOrgCode, channelCode, group1Code)
    }
    fun setup(config: JSONObject?): Setup? {
        val cm = config?.optJSONObject("customerMaster") ?: return null
        val a = cm.optJSONArray("lists") ?: return null
        val rows = (0 until a.length()).mapNotNull { a.optJSONObject(it) }.mapNotNull { o ->
            val list = o.optString("list").takeIf { it.isNotEmpty() } ?: return@mapNotNull null
            val code = o.optString("code").takeIf { it.isNotEmpty() } ?: return@mapNotNull null
            CustomerMaster.RefRow(list, o.optString("salesOrgCode"), o.optString("channelCode"), o.optString("group1Code"),
                code, o.optString("name", code))
        }
        if (rows.isEmpty()) return null
        val provinces = cm.optJSONArray("provinceCodes")?.let { p -> (0 until p.length()).mapNotNull { p.opt(it) as? String } }.orEmpty()
        return Setup(cm.optString("salesOrgCode").ifEmpty { "1000" }, provinces, CustomerMaster.ReferenceIndex(rows), EnrollmentFields.parse(cm.optJSONObject("enrollmentForm")?.optJSONArray("fields")))
    }

    /** PSGC geography kept on the phone: every region/province/municipality/postal code (one pack)
     * plus barangays for the provinces fetched so far (the agent's area, and any picked while online). */
    class Geography(val regions: List<CustomerMaster.GeoRegion>, val provinces: List<CustomerMaster.GeoProvince>,
        val municipalities: List<CustomerMaster.GeoMunicipality>, private val postal: Map<String, List<String>>,
        val barangaysByProvince: Map<String, List<CustomerMaster.GeoBarangay>> = emptyMap(),
        private val postalAreas: Map<String, List<PostalOption>> = emptyMap()) {
        private val regionBy = regions.associateBy { it.code }
        private val provinceBy = provinces.associateBy { it.code }
        private val municipalityBy = municipalities.associateBy { it.code }
        fun region(code: String?) = code?.let { regionBy[it] }
        fun province(code: String?) = code?.let { provinceBy[it] }
        fun municipality(code: String?) = code?.let { municipalityBy[it] }
        fun provincesOf(regionCode: String?): List<CustomerMaster.GeoProvince> =
            if (regionCode.isNullOrEmpty()) emptyList() else provinces.filter { it.regionCode == regionCode }.sortedBy { it.name }
        fun municipalitiesOf(provinceCode: String?): List<CustomerMaster.GeoMunicipality> =
            if (provinceCode.isNullOrEmpty()) emptyList() else municipalities.filter { it.provinceCode == provinceCode }.sortedBy { it.name }
        /** Null when this province's barangays are not on the phone yet. */
        fun barangaysOf(municipalityCode: String?): List<CustomerMaster.GeoBarangay>? {
            val m = municipality(municipalityCode) ?: return emptyList()
            return barangaysByProvince[m.provinceCode]?.filter { it.municipalityCode == m.code }?.sortedBy { it.name }
        }
        fun hasBarangays(provinceCode: String?) = provinceCode != null && barangaysByProvince.containsKey(provinceCode)
        fun postalCodesOf(municipalityCode: String?): List<String> = municipalityCode?.let { postal[it] }.orEmpty()
        fun postalOptionsOf(municipalityCode: String?): List<PostalOption> = municipalityCode?.let { postalAreas[it] }
            ?: postalCodesOf(municipalityCode).map { PostalOption(it) }
        fun suggestedPostal(municipalityCode: String, barangayCode: String): String? =
            suggestPostalCode(postalOptionsOf(municipalityCode), barangay(municipalityCode, barangayCode)?.name)
        fun barangay(municipalityCode: String?, code: String?): CustomerMaster.GeoBarangay? =
            code?.let { c -> barangaysOf(municipalityCode)?.firstOrNull { it.code == c } }
        fun withBarangays(provinceCode: String, rows: List<CustomerMaster.GeoBarangay>) =
            Geography(regions, provinces, municipalities, postal, barangaysByProvince + (provinceCode to rows), postalAreas)
        fun resolve(f: Form): CustomerMaster.ResolvedGeography = CustomerMaster.ResolvedGeography(region(f.regionCode),
            province(f.provinceCode), municipality(f.municipalityCode), barangay(f.municipalityCode, f.barangayCode),
            postalCodesOf(f.municipalityCode))
        companion object {
            /** GET /api/v1/geography/pack. */
            fun parse(pack: JSONObject): Geography {
                fun rows(key: String) = pack.optJSONArray(key)?.let { a -> (0 until a.length()).mapNotNull { a.optJSONObject(it) } }.orEmpty()
                val postal = rows("postalCodes").groupBy { it.optString("municipalityCode") }
                    .mapValues { (_, values) -> values.map { PostalOption(it.optString("code"),
                        if (it.isNull("area")) null else it.optString("area")) } }
                val municipalities = rows("municipalities").map {
                    CustomerMaster.GeoMunicipality(it.getString("code"), it.getString("name"), it.getString("provinceCode")) }
                val provinceOf = municipalities.associate { it.code to it.provinceCode }
                val allBarangays = if (pack.optBoolean("barangaysComplete")) {
                    val grouped = barangays(pack).groupBy { provinceOf[it.municipalityCode] }
                    rows("provinces").associate { it.getString("code") to grouped[it.getString("code")].orEmpty() }
                } else emptyMap()
                return Geography(rows("regions").map { CustomerMaster.GeoRegion(it.getString("code"), it.getString("name")) },
                    rows("provinces").map { CustomerMaster.GeoProvince(it.getString("code"), it.getString("name"), it.getString("regionCode")) },
                    municipalities,
                    postal.mapValues { (_, v) -> v.map { it.code }.distinct() }, allBarangays, postalAreas = postal)
            }
            /** GET /api/v1/geography/pack/barangays?provinceCode=. */
            fun barangays(json: JSONObject): List<CustomerMaster.GeoBarangay> = json.optJSONArray("barangays")?.let { a ->
                (0 until a.length()).mapNotNull { a.optJSONObject(it) }.map {
                    CustomerMaster.GeoBarangay(it.getString("code"), it.getString("name"), it.getString("municipalityCode")) }
            }.orEmpty()
        }
    }

    /** What the agent typed and picked. Codes are "" until chosen. */
    data class Form(
        val registeredName: String = "", val tradeName: String = "", val customerName: String = "", val email: String = "",
        val firstName: String = "", val middleName: String = "", val lastName: String = "",
        val mobileNo: String = "", val telNo: String = "", val tin: String = "",
        val regionCode: String = "", val provinceCode: String = "", val municipalityCode: String = "", val barangayCode: String = "",
        val houseNo: String = "", val street1: String = "", val street2: String = "", val floor: String = "", val roomStallNo: String = "",
        val postalCode: String = "",
        val salesOrgCode: String = "", val distributionChannelCode: String = "", val customerGroup1Code: String = "",
        val customerGroup2Code: String = "", val customerGroupCode: String = "", val typeOfBusiness: String = "",
        val contactPerson: String = "",
        /** SP-0184: the remaining sheet fields, keyed by CustomerMaster (including conditional ADP). */
        val details: Map<String, String> = emptyMap(),
        val sameAsCustomer: Boolean = true, val shipToParty: String = "", val shipToAddress: String = "",
        val shipToMobileNo: String = "", val shipToEmail: String = "",
        /** SP-0196: the agent typed in (or cleared) Customer Address. Until then the field shows the address built from
         * the location pickers; afterwards it shows exactly what was typed and is never refilled or appended to. */
        val addressEdited: Boolean = false,
        val customFields: Map<String,String> = emptyMap(),
    ) {
        fun detail(key: String): String = details[key] ?: if (key == "countryCode") "PH" else ""
        fun withDetail(key: String, value: String) = copy(details = details + (key to value))
        private fun withoutAdp() = details.filterKeys { key -> CustomerMaster.CUSTOMER_FIELDS.none { it.key == key && it.adp } }
        // Dependent pickers: a new parent clears every child chosen under the old one.
        fun withRegion(code: String) = if (code == regionCode) this else copy(regionCode = code, provinceCode = "", municipalityCode = "", barangayCode = "", postalCode = "")
        fun withProvince(code: String) = if (code == provinceCode) this else copy(provinceCode = code, municipalityCode = "", barangayCode = "", postalCode = "")
        /** A municipality with one postal code fills it in. */
        fun withMunicipality(code: String, geography: Geography?) = if (code == municipalityCode) this else
            copy(municipalityCode = code, barangayCode = "", postalCode = geography?.postalCodesOf(code)?.singleOrNull().orEmpty())
        fun withBarangay(code: String, geography: Geography?) = if (code == barangayCode) this else
            copy(barangayCode = code, postalCode = if (code.isEmpty()) "" else geography?.suggestedPostal(municipalityCode, code).orEmpty())
        fun withSalesOrg(code: String) = if (code == salesOrgCode) this else copy(salesOrgCode = code, distributionChannelCode = "", customerGroup1Code = "", customerGroup2Code = "",
            details = withoutAdp() - setOf("salesOfficeCode", "deliveringPlantCode"))
        fun withChannel(code: String) = if (code == distributionChannelCode) this else copy(distributionChannelCode = code, customerGroup1Code = "", customerGroup2Code = "", details = withoutAdp())
        fun withGroup1(code: String) = if (code == customerGroup1Code) this else copy(customerGroup1Code = code, customerGroup2Code = "")
        /** The customer-object values (contract §1 keys), blank ones left out. */
        fun values(trim: Boolean = true): LinkedHashMap<String, String> = linkedMapOf(
            "registeredName" to registeredName, "tradeName" to tradeName, "customerName" to customerName, "email" to email,
            "firstName" to firstName, "middleName" to middleName, "lastName" to lastName,
            "mobileNo" to mobileNo, "telNo" to telNo, "tin" to tin, "regionCode" to regionCode, "provinceCode" to provinceCode,
            "municipalityCode" to municipalityCode, "barangayCode" to barangayCode, "houseNo" to houseNo, "street1" to street1,
            "street2" to street2, "floor" to floor, "roomStallNo" to roomStallNo, "postalCode" to postalCode,
            "salesOrgCode" to salesOrgCode, "distributionChannelCode" to distributionChannelCode,
            "customerGroup1Code" to customerGroup1Code, "customerGroup2Code" to customerGroup2Code,
            "customerGroupCode" to customerGroupCode, "typeOfBusiness" to typeOfBusiness,
        ).also { out ->
            out["countryCode"] = detail("countryCode")
            for (field in CustomerMaster.CUSTOMER_FIELDS) {
                // Dedicated controls are authoritative, even when deliberately cleared.
                // A duplicate in a restored draft's details must not shadow the visible answer.
                if (field.key !in out && field.key in details && (!field.adp || distributionChannelCode == CustomerMaster.ADP_CHANNEL))
                    out[field.key] = details.getValue(field.key)
            }
        }.mapValuesTo(linkedMapOf()) { if (trim) it.value.trim() else it.value }
            .filterValues { it.isNotEmpty() }.toMap(linkedMapOf())
    }

    /** SP-0176: the unsaved Add customer form kept on the phone (survives Back and an app restart) until it is
     * saved or discarded: every typed/picked value, the GPS fix and the storefront photo. */
    data class Draft(val form: Form, val fix: JSONObject?, val photo: ByteArray?) {
        /** A name alone is useful draft work too; only untouched default values do not count. */
        fun isEmpty() = form.customFields.values.all { it.isEmpty() } && fix == null && photo == null && form.contactPerson.isEmpty() && form.sameAsCustomer &&
            listOf(form.shipToParty, form.shipToAddress, form.shipToMobileNo, form.shipToEmail).all { it.isEmpty() } &&
            form.values(trim = false).all { (key, value) -> key == "salesOrgCode" || (key == "countryCode" && value == "PH") }
    }
    fun draftJson(d: Draft): String {
        // Drafts retain unfinished input verbatim; submission still uses normalized values().
        val values = JSONObject(); d.form.values(trim = false).forEach { (k, v) -> values.put(k, v) }
        if (d.form.contactPerson.isNotEmpty()) values.put("contactPerson", d.form.contactPerson)
        val o = JSONObject().put("version", 1).put("form", values)
            .put("details", JSONObject(d.form.details)).put("sameAsCustomer", d.form.sameAsCustomer)
            .put("shipToParty", d.form.shipToParty).put("shipToAddress", d.form.shipToAddress)
            .put("shipToMobileNo", d.form.shipToMobileNo).put("shipToEmail", d.form.shipToEmail)
            .put("addressEdited", d.form.addressEdited).put("customFields", JSONObject(d.form.customFields))
        d.fix?.let { o.put("fix", JSONObject(it.toString())) }
        d.photo?.let { o.put("photo", java.util.Base64.getEncoder().encodeToString(it)) }
        return o.toString()
    }
    fun parseDraft(text: String?): Draft? = runCatching {
        val o = JSONObject(text ?: return null); if (o.optInt("version") != 1) return null
        val v = o.getJSONObject("form"); fun g(k: String) = v.optString(k, "")
        val form = Form(customFields = EnrollmentFields.values(o.optJSONObject("customFields")), registeredName = g("registeredName"), tradeName = g("tradeName"), customerName = g("customerName"),
            firstName = g("firstName"), middleName = g("middleName"), lastName = g("lastName"),
            email = g("email"), mobileNo = g("mobileNo"), telNo = g("telNo"), tin = g("tin"), regionCode = g("regionCode"),
            provinceCode = g("provinceCode"), municipalityCode = g("municipalityCode"), barangayCode = g("barangayCode"),
            houseNo = g("houseNo"), street1 = g("street1"), street2 = g("street2"), floor = g("floor"), roomStallNo = g("roomStallNo"),
            postalCode = g("postalCode"), salesOrgCode = g("salesOrgCode"), distributionChannelCode = g("distributionChannelCode"),
            customerGroup1Code = g("customerGroup1Code"), customerGroup2Code = g("customerGroup2Code"),
            customerGroupCode = g("customerGroupCode"), typeOfBusiness = g("typeOfBusiness"), contactPerson = g("contactPerson"),
            details = o.optJSONObject("details")?.let { d -> CustomerMaster.CUSTOMER_FIELDS.filter { d.has(it.key) }
                .associate { it.key to d.optString(it.key, "") } }.orEmpty(),
            sameAsCustomer = o.optBoolean("sameAsCustomer", true), shipToParty = o.optString("shipToParty"),
            shipToAddress = o.optString("shipToAddress"), shipToMobileNo = o.optString("shipToMobileNo"), shipToEmail = o.optString("shipToEmail"))
            // Drafts kept before SP-0196 have no flag: a typed address counts as edited.
            .let { f -> f.copy(addressEdited = o.optBoolean("addressEdited", f.detail("customerAddress").isNotBlank())) }
        Draft(form, o.optJSONObject("fix"), o.optString("photo").takeIf { it.isNotEmpty() }?.let { java.util.Base64.getDecoder().decode(it) })
    }.getOrNull()

    /** Reopen a pre-draft-book customer without splitting or inventing its person's name.
     * Keep the nested ship-to and every additional sheet field in the existing draft format. */
    fun downloadedDraft(customer: JSONObject): Draft {
        val submitted = customer.optJSONObject("fieldSubmitted")
        val missing = customer.optJSONArray("fieldMissing")
        val deferred = (0 until (missing?.length() ?: 0)).map { missing!!.getJSONObject(it).optString("field") }.toSet()
        val values = JSONObject().apply {
            (CustomerMaster.CUSTOMER_FIELDS + CustomerMaster.NAME_FIELDS).forEach { field ->
                if (!customer.isNull(field.key)) put(field.key, customer.get(field.key))
                else if (field.key in deferred && submitted?.isNull(field.key) == false) put(field.key, submitted.get(field.key))
            }
        }
        val ship = customer.optJSONArray("shipTos")?.optJSONObject(0) ?: JSONObject()
        val submittedShip = submitted?.optJSONArray("shipTos")?.optJSONObject(0)
        fun shipValue(key: String): String = when {
            !ship.isNull(key) -> ship.getString(key)
            "shipTos[0].$key" in deferred && submittedShip?.isNull(key) == false -> submittedShip.getString(key)
            else -> ""
        }
        // Only the additional controls belong in details; duplicating a main control
        // there would silently replace later edits during values()/serialization.
        val mainControls = setOf("registeredName", "tradeName", "customerName", "firstName", "middleName", "lastName",
            "email", "mobileNo", "telNo", "tin", "regionCode", "provinceCode", "municipalityCode", "barangayCode",
            "houseNo", "street1", "street2", "floor", "roomStallNo", "postalCode", "salesOrgCode",
            "distributionChannelCode", "customerGroup1Code", "customerGroup2Code", "customerGroupCode", "typeOfBusiness")
        val details = JSONObject().apply { values.keys().forEach { key -> if (key !in mainControls) put(key, values.get(key)) } }
        val envelope = JSONObject().put("version", 1).put("form", values).put("details", details)
            .put("customFields", customer.optJSONObject("customFields") ?: JSONObject())
            .put("sameAsCustomer", ship.optBoolean("sameAsCustomer", true))
            .put("shipToParty", shipValue("shipToParty")).put("shipToAddress", shipValue("shipToAddress"))
            .put("shipToMobileNo", shipValue("mobileNo")).put("shipToEmail", shipValue("email"))
        values.put("contactPerson", shipValue("contactPerson"))
        return requireNotNull(parseDraft(envelope.toString()))
    }

    /** The agent's form starts with the Sales Organization of their assignment. */
    fun start(setup: Setup?, customerName: String = ""): Form = Form(customerName = customerName.take(200),
        salesOrgCode = setup?.salesOrgCode?.takeIf { code -> setup.options("sales_organization").any { it.code == code } }.orEmpty())

    const val REGISTERED_NAME_HELP = "Enter the store's registered business name, not the person's name. If you do not have it yet, use Save as draft and complete it later."
    const val REGISTERED_NAME_REQUIRED = "Registered Name is required. Enter the store's registered business name, or use Save as draft to finish later."
    const val CONTACT_PERSON_HELP = "Enter the delivery contact even when ship-to is the same as the customer. Tap Use customer name only if they are the same person, or type a different name. If unsure, use Save as draft."
    const val CONTACT_PERSON_REQUIRED = "Contact Person is required. Enter the delivery contact or tap Use customer name if they are the same person. You can also use Save as draft to finish later."
    const val CONTACT_PERSON_MAX = 150 // Also sent as ownerName in the capture envelope.
    const val CUSTOMER_MOBILE_REQUIRED = "Mobile No. is required in Customer General Information. Enter the customer's number, or use Save as draft to finish later."
    const val DELIVERY_MOBILE_REQUIRED = "Mobile No. is required in Delivery Arrangement. Enter the delivery contact's number, or use Save as draft to finish later."

    /** The sheet repeats Mobile No.; explain which answer is missing without changing its label. */
    fun mobileHelp(key: String, f: Form): String = when (key) {
        "mobileNo" -> "Customer's mobile number. A separate delivery number does not fill this field. " + CustomerMaster.MOBILE_HELP
        "shipToMobileNo" -> if (f.sameAsCustomer)
            "Copied from Mobile No. in Customer General Information. Enter or correct the customer's number there, or uncheck Ship-to is the same as the customer to enter a separate delivery number."
            else "Delivery contact's mobile number. Use the customer's number only if it also reaches the delivery contact. " + CustomerMaster.MOBILE_HELP
        else -> error("Unknown mobile field")
    }
    /** Offer a valid existing number only for an empty, independently editable answer.
     * Never infer that two contacts share a phone, overwrite typing, or revive a hidden ship-to value. */
    fun mobileCopySource(f: Form, key: String): String? {
        if (f.sameAsCustomer) return null
        val (target, source) = when (key) {
            "mobileNo" -> f.mobileNo to f.shipToMobileNo
            "shipToMobileNo" -> f.shipToMobileNo to f.mobileNo
            else -> return null
        }
        return source.takeIf { target.isBlank() && CustomerMaster.normalizePhMobile(it) != null }
    }
    fun useMobileCopy(f: Form, key: String): Form = mobileCopySource(f, key)?.let { source ->
        if (key == "mobileNo") f.copy(mobileNo = source) else f.copy(shipToMobileNo = source)
    } ?: f

    const val TAX_CLASSIFICATION_REQUIRED = "Tax Classification is required. Tap the circle or description for the customer's tax classification. If unsure, use Save as draft."

    fun taxClassificationHelp(s: Setup?): String = if (s?.options("tax_classification").isNullOrEmpty())
        "Tax classifications are not saved on this phone. Connect to the internet, reopen Add customer, then open your draft. You can Save as draft now."
        else "Tap the circle or description for the customer's tax classification. A selection is needed even if TIN is blank. If unsure, use Save as draft and confirm the classification before submitting."

    /** SP-0328: offer an explicit copy, never infer a contact from the ship-to checkbox or store name.
     * Preserve an existing contact and never truncate a longer customer name into a different identity. */
    fun contactPersonSuggestion(f: Form): String? = if (f.contactPerson.isNotBlank()) null else
        normalizeText("contactPerson", customerName(f)).takeIf { it.isNotBlank() && it.length <= CONTACT_PERSON_MAX }
    fun useCustomerNameAsContact(f: Form): Form = contactPersonSuggestion(f)?.let { f.copy(contactPerson = it) } ?: f

    /** Search can also contain an address or code: use it as a name only after the agent confirms.
     * Never replace an entered name or copy store-search text into the person's name. */
    fun useSearchedRegisteredName(f: Form, searched: String): Form =
        if (f.registeredName.isNotBlank()) f else f.copy(registeredName = searched.trim().take(200))

    /** Customer Address: normalize typed parts, preserving official geography labels. A cleared field still sends the
     * address built from the location pickers (the server needs one), but the field itself stays as the agent left it. */
    fun address(f: Form, g: Geography?): String = normalizeAddress(f, g, f.detail("customerAddress").trim()).ifEmpty { builtAddress(f, g) }
    /** The address built from the location pickers and street fields. */
    fun builtAddress(f: Form, g: Geography?): String =
        CustomerMaster.formatAddress(normalizeText("roomStallNo", f.roomStallNo), normalizeText("floor", f.floor),
            normalizeText("houseNo", f.houseNo), normalizeText("street1", f.street1), normalizeText("street2", f.street2),
            g?.barangay(f.municipalityCode, f.barangayCode)?.name, g?.municipality(f.municipalityCode)?.name,
            g?.province(f.provinceCode)?.name, f.postalCode).orEmpty()
    /** SP-0196: what the Customer Address field shows: the built suggestion until the agent edits it, then only
     * their own text (cleared stays cleared; typing never appends to a suggestion that is no longer shown). */
    fun addressField(f: Form, g: Geography?): String = if (f.addressEdited) f.detail("customerAddress") else builtAddress(f, g)
    fun withAddressTyped(f: Form, text: String): Form = f.withDetail("customerAddress", text).copy(addressEdited = true)
    /** Title-case typed address text like the web, then put the picked place names back in their official spelling
     * ("City Of Cebu" -> "City of Cebu"). */
    fun normalizeAddress(f: Form, g: Geography?, text: String): String {
        var out = normalizeText("customerAddress", text)
        val official = listOfNotNull(g?.barangay(f.municipalityCode, f.barangayCode)?.name, g?.municipality(f.municipalityCode)?.name,
            g?.province(f.provinceCode)?.name, g?.region(f.regionCode)?.name).filter { it.isNotBlank() }.sortedByDescending { it.length }
        for (name in official) out = out.replace(Regex(Regex.escape(name), RegexOption.IGNORE_CASE), Regex.escapeReplacement(name))
        return out
    }
    /** SP-0196: the store's name for lists and the outlet: Registered Name (the store), else Customer Name. */
    fun customerName(f: Form): String = CustomerMaster.fullName(f.values()).ifEmpty { f.customerName.trim() }
    fun storeName(f: Form): String = normalizeText("registeredName", f.registeredName.trim()).ifEmpty { normalizeText("customerName", customerName(f)) }
    /** The store name and owner of a saved Add customer payload (older saves sent the owner as `name`). */
    fun savedNames(p: JSONObject): Pair<String, String?> {
        val c = p.optJSONObject("customer")
        val registered = c?.optString("registeredName").orEmpty().trim()
        val owner = c?.optString("customerName").orEmpty().trim().takeIf { it.isNotEmpty() }
        val store = registered.ifEmpty { p.optString("name").trim() }.ifEmpty { owner.orEmpty() }
        return store to owner?.takeIf { !it.equals(store, ignoreCase = true) }
    }

    data class PostalOption(val code: String, val area: String? = null) {
        val label: String get() = if (area.isNullOrBlank()) code else "$code $area"
    }
    /** Same conservative area-name matching as @sunpride/customer-master/postal.js. */
    fun suggestPostalCode(options: List<PostalOption>, barangayName: String?): String? {
        fun key(name: String) = java.text.Normalizer.normalize(name, java.text.Normalizer.Form.NFD)
            .replace(Regex("\\p{M}"), "").lowercase(Locale.ROOT).trim()
            .replace(Regex("^(?:barangay|brgy)\\.?\\s+"), "").replace(Regex("[^a-z0-9]"), "")
        val valid = options.filter { Regex("^[0-9]{4}$").matches(it.code) }
        val codes = valid.map { it.code }.distinct()
        if (codes.size == 1) return codes.single()
        val wanted = key(barangayName.orEmpty()).takeIf { it.isNotEmpty() } ?: return null
        return valid.filter { o -> o.area.orEmpty().split(Regex("[/&+,;]")).any { key(it) == wanted } }
            .map { it.code }.distinct().singleOrNull()
    }
    data class Option(val code: String, val label: String)
    fun refOptions(rows: List<CustomerMaster.RefRow>) = rows.distinctBy { it.code }.map { Option(it.code, CustomerMaster.optionLabel(it)) }
    fun salesOrgs(s: Setup) = refOptions(s.options("sales_organization"))
    fun channels(s: Setup, f: Form) = if (f.salesOrgCode.isEmpty()) emptyList() else refOptions(s.options("distribution_channel", f.salesOrgCode))
    fun group1s(s: Setup, f: Form) = if (f.distributionChannelCode.isEmpty()) emptyList()
        else refOptions(s.options("customer_group_1", f.salesOrgCode, f.distributionChannelCode))
    fun group2s(s: Setup, f: Form) = if (f.customerGroup1Code.isEmpty()) emptyList()
        else refOptions(s.options("customer_group_2", f.salesOrgCode, f.distributionChannelCode, f.customerGroup1Code))
    fun customerGroups(s: Setup) = refOptions(s.options("customer_group"))
    fun typesOfBusiness(s: Setup) = refOptions(s.options("type_of_business"))
    /** SP-0310: older drafts may contain a typed code, description or displayed label.
     * Resolve only an unambiguous exact match under valid parents; never infer a parent,
     * accept a partial search or replace unknown text that the person still needs to correct. */
    fun resolveAssignment(f: Form, s: Setup?): Form {
        if (s == null) return f
        fun resolve(value: String, options: List<Option>): String {
            val matches = options.filter { option -> value.trim().equals(option.code, ignoreCase = true) ||
                value.trim().equals(option.label, ignoreCase = true) ||
                value.trim().equals(option.label.removeSuffix(" (${option.code})"), ignoreCase = true) }
                .map { it.code }.distinct()
            return matches.singleOrNull() ?: value
        }
        var out = f.copy(salesOrgCode = resolve(f.salesOrgCode, salesOrgs(s)))
        if (salesOrgs(s).none { it.code == out.salesOrgCode }) return out
        out = out.copy(distributionChannelCode = resolve(out.distributionChannelCode, channels(s, out)))
        if (channels(s, out).none { it.code == out.distributionChannelCode }) return out
        out = out.copy(customerGroup1Code = resolve(out.customerGroup1Code, group1s(s, out)))
        if (group1s(s, out).none { it.code == out.customerGroup1Code }) return out
        return out.copy(customerGroup2Code = resolve(out.customerGroup2Code, group2s(s, out)))
    }
    /** Older drafts may hold a place name instead of its code. Recover only exact, unique
     * official answers under their existing parents; never infer parents or use partial searches. */
    fun resolveGeography(f: Form, g: Geography?): Form {
        if (g == null) return f
        fun resolve(value: String, options: List<Pair<String, String>>): String {
            if (value.isBlank()) return value
            val text = value.trim()
            options.firstOrNull { it.first == text }?.let { return it.first }
            return options.filter { (code, name) -> text.equals(name, ignoreCase = true) ||
                text.equals("$name ($code)", ignoreCase = true) }
                .map { it.first }.distinct().singleOrNull() ?: value
        }
        var out = f.copy(regionCode = resolve(f.regionCode, g.regions.map { it.code to it.name }))
        if (g.region(out.regionCode) == null) return out
        out = out.copy(provinceCode = resolve(out.provinceCode, g.provincesOf(out.regionCode).map { it.code to it.name }))
        if (g.province(out.provinceCode)?.regionCode != out.regionCode) return out
        out = out.copy(municipalityCode = resolve(out.municipalityCode, g.municipalitiesOf(out.provinceCode).map { it.code to it.name }))
        if (g.municipality(out.municipalityCode)?.provinceCode != out.provinceCode) return out
        return out.copy(barangayCode = resolve(out.barangayCode, g.barangaysOf(out.municipalityCode).orEmpty().map { it.code to it.name }))
    }

    /** Sales Office and Delivering Plant share the Sales Organization parent, never the channel. */
    fun detailOptions(key: String, s: Setup?, f: Form): List<Option> {
        val field = CustomerMaster.field(key)
        val orgScoped = key in listOf("salesOfficeCode", "deliveringPlantCode")
        if (orgScoped && f.salesOrgCode.isBlank()) return emptyList()
        return refOptions(s?.options(field.list!!, if (orgScoped) f.salesOrgCode else null).orEmpty())
    }
    fun deliveringPlantHelp(s: Setup?, f: Form): String = when {
        f.salesOrgCode.isBlank() -> "Choose Sales Organization first to see its delivering plants."
        detailOptions("deliveringPlantCode", s, f).isEmpty() ->
            "The delivering plant list is not saved on this phone. Use Save as draft, then connect and refresh the customer lists before submitting."
        else -> "Choose the plant supplying this customer. Search by name or number, then tap its circle or name to select it. Search text alone does not select a plant. If unsure, use Save as draft; a plant is needed before Submit for approval."
    }
    /** Rule 6: whether Customer Grp 1 / Grp 2 apply to the chosen chain (null = choose the channel first). */
    fun applicability(s: Setup, f: Form) = CustomerMaster.applicability(s.index, f.salesOrgCode, f.distributionChannelCode,
        f.customerGroup1Code.ifEmpty { null })

    /** SP-0332: a missing Province needs an actionable choice, not a guessed code or a waived requirement. */
    fun provinceHelp(f: Form, g: Geography?): String = when {
        g == null -> "The location list is not saved on this phone yet. Connect to the internet and reopen Add customer, or use Save as draft to keep your entries."
        g.region(f.regionCode) == null -> "Choose Region first, then choose the customer's Province."
        g.provincesOf(f.regionCode).isEmpty() -> "The province list for this Region is not saved on this phone yet. Connect to the internet and reopen Add customer, or use Save as draft to finish later."
        f.provinceCode.isNotBlank() && g.provincesOf(f.regionCode).none { it.code == f.provinceCode } ->
            "The saved Province is not in the chosen Region's list. Tap Province and choose a listed place, or use Save as draft to check the address later."
        else -> "Tap the province's circle or name to select it. Search only filters the list; it does not select a province. Changing Region clears Province; use Save as draft if you need to check the address."
    }

    /** Re-evaluated when geography arrives, including a draft restored before its lists load. */
    fun barangayProvinceToDownload(f: Form, g: Geography?): String? =
        f.provinceCode.takeIf { g?.province(it) != null && !g.hasBarangays(it) }

    /** Derive the warning from the current lists and Province, never a previous download's outcome. */
    fun geographyNote(f: Form, g: Geography?, edit: Boolean = false): String? = when {
        g == null -> "Connect once to download the Region, Province and Municipality lists."
        barangayProvinceToDownload(f, g) != null -> if (edit)
            "The Barangay list for this province is not on the phone yet. Connect to download it, or type the place for the office to check."
            else "The Barangay list for this province is not on the phone yet. Connect and reopen Add customer to download it, or use Save as draft to finish later."
        else -> null
    }

    /** Older pickers allowed typed answers. Recover only a unique, exact official answer under
     * valid parents; never guess from partial searches, change a parent or overwrite a manual ZIP. */
    fun resolveBarangay(f: Form, g: Geography?): Form {
        if (g == null || g.region(f.regionCode) == null || g.province(f.provinceCode)?.regionCode != f.regionCode ||
            g.municipality(f.municipalityCode)?.provinceCode != f.provinceCode) return f
        val options = g.barangaysOf(f.municipalityCode) ?: return f
        if (options.any { it.code == f.barangayCode }) return f
        val answer = f.barangayCode.trim().takeIf { it.isNotEmpty() } ?: return f
        val code = options.filter { answer == it.code || answer.equals(it.name, ignoreCase = true) ||
            answer.equals("${it.name} (${it.code})", ignoreCase = true) }.map { it.code }.distinct().singleOrNull() ?: return f
        return f.copy(barangayCode = code)
    }
    fun barangayHelp(f: Form, g: Geography?): String = when {
        g == null -> "The location list is not saved on this phone yet. Connect to the internet and reopen Add customer, or use Save as draft to keep your entries."
        g.region(f.regionCode) == null -> "Choose Region, Province and Municipality first, then choose the customer's Barangay."
        g.province(f.provinceCode)?.regionCode != f.regionCode -> "Choose Province in the selected Region first, then choose Municipality and Barangay."
        g.municipality(f.municipalityCode)?.provinceCode != f.provinceCode -> "Choose Municipality in the selected Province first, then choose Barangay."
        g.barangaysOf(f.municipalityCode).isNullOrEmpty() ->
            "The Barangay list for this Municipality is not saved on this phone yet. Connect to the internet and reopen Add customer to download it, or use Save as draft to finish later."
        f.barangayCode.isNotBlank() && g.barangay(f.municipalityCode, f.barangayCode) == null ->
            "The saved Barangay is not in the chosen Municipality's list. Tap Barangay and choose a listed place, or use Save as draft to check the address later."
        else -> "Search by barangay name or code, then tap a result or Use to select it. Search text alone does not select a Barangay. Changing Municipality clears Barangay; use Save as draft if you need to check the address."
    }

    /** Older drafts could store a typed municipality name instead of its official code.
     * Recover only a unique full answer inside the explicitly selected Region and Province.
     * Never guess parents, partial names or missing code digits, or change dependent answers. */
    fun resolveMunicipality(f: Form, g: Geography?): Form {
        if (g == null || g.region(f.regionCode) == null ||
            g.province(f.provinceCode)?.regionCode != f.regionCode || f.municipalityCode.isBlank()) return f
        val answer = f.municipalityCode.trim()
        val matches = g.municipalitiesOf(f.provinceCode).filter {
            answer == it.code || answer.equals(it.name, ignoreCase = true) ||
                answer.equals(CustomerMaster.optionLabel(it.code, it.name), ignoreCase = true)
        }.map { it.code }.distinct()
        val code = matches.singleOrNull() ?: return f
        return if (code == f.municipalityCode) f else f.copy(municipalityCode = code)
    }

    fun municipalityHelp(f: Form, g: Geography?): String = when {
        g == null -> "The location list is not saved on this phone yet. Connect to the internet and reopen Add customer, or use Save as draft to keep your entries."
        g.region(f.regionCode) == null -> "Choose Region and Province first, then choose the customer's Municipality."
        g.province(f.provinceCode)?.regionCode != f.regionCode -> "Choose a Province in the selected Region first, then choose the customer's Municipality."
        g.municipalitiesOf(f.provinceCode).isEmpty() -> "The municipality list for this Province is not saved on this phone yet. Connect to the internet and reopen Add customer, or use Save as draft to finish later."
        f.municipalityCode.isNotBlank() && g.municipalitiesOf(f.provinceCode).none { it.code == f.municipalityCode } ->
            "The saved Municipality is not in the chosen Province's list. Tap Municipality and choose a listed place, or use Save as draft to check the address later."
        else -> "Search by municipality name or code, then tap a result or Use to select it. Search text alone does not select a place. Changing Province clears Municipality; use Save as draft if you need to check the address."
    }

    /** A required field Save found missing, in form order; [key] matches the contract key. */
    data class Missing(val key: String, val message: String)
    /** SP-0184: all required sheet fields before submission, including conditional ADP and ship-to.
     * Missing offline geography must be downloaded, not deferred to an Admin to complete. */
    fun missing(f: Form, s: Setup?, g: Geography?, hasFix: Boolean, hasPhoto: Boolean): List<Missing> = buildList {
        val f = resolveGeography(f, g)
        val values = f.values()
        for (key in CustomerMaster.FIELD_CAPTURE.flatMap { if (it == "customerName") listOf("firstName", "middleName", "lastName") else listOf(it) }) {
            if (!requiredForCompletion(key, s, f)) continue
            if (values[key].isNullOrBlank()) {
                val download = if (key == "barangayCode" && g?.barangaysOf(f.municipalityCode) == null)
                    " Connect once to download this province's barangays." else ""
                val message = when (key) {
                    "registeredName" -> REGISTERED_NAME_REQUIRED
                    "mobileNo" -> CUSTOMER_MOBILE_REQUIRED
                    "taxClassificationCode" -> if (s?.options("tax_classification").isNullOrEmpty())
                        "Tax Classification is required. ${taxClassificationHelp(s)}" else TAX_CLASSIFICATION_REQUIRED
                    else -> "${label(key)} is required.$download"
                }
                add(Missing(key, message))
            }
        }
        val ship = shipTo(f, g)
        for (field in CustomerMaster.SHIP_TO_FIELDS.filter { it.required }) {
            if (f.sameAsCustomer && field.key != "contactPerson") continue
            val key = if (field.key == "mobileNo") "shipToMobileNo" else field.key
            if ((ship[field.key] as? String).isNullOrBlank()) add(Missing(key,
                when (key) {
                    "contactPerson" -> CONTACT_PERSON_REQUIRED
                    "shipToMobileNo" -> DELIVERY_MOBILE_REQUIRED
                    else -> "${label(key)} is required."
                }))
        }
        // SP-0241: a storefront photo is always optional, including approval submission.
        EnrollmentFields.errors(s?.enrollmentFields.orEmpty(), f).forEach { (key,message) -> add(Missing(key,message)) }
    }
    /** Saving work and submitting a complete profile are separate actions. Lists, camera and
     * GPS are not prerequisites for saving; the office still checks completeness on approval. */
    fun saveMissing(f: Form): List<Missing> = buildList {
        if (f.registeredName.isBlank()) add(Missing("registeredName", REGISTERED_NAME_REQUIRED))
        if (customerName(f).isBlank()) add(Missing("firstName", "Enter the person's name."))
    }

    fun isComplete(f: Form, s: Setup?, g: Geography?, fix: JSONObject?): Boolean {
        val f = resolveGeography(f, g)
        if (s == null) return false
        val input = HashMap<String, Any?>(f.values()); input["customerName"] = customerName(f)
        input["latitude"] = fix?.optDouble("latitude"); input["longitude"] = fix?.optDouble("longitude")
        input["shipTos"] = listOf(shipTo(f,g))
        return CustomerMaster.validate(input, "complete", s.index, g?.resolve(f)).errors.isEmpty() &&
            EnrollmentFields.errors(s.enrollmentFields,f).isEmpty()
    }
    /** Only size/identity mistakes block an incomplete save. Supplied nonessential values
     * are preserved verbatim for later correction, not silently lost when lists are absent. */
    fun saveErrors(f: Form, s: Setup?, g: Geography?): List<CustomerMaster.Error> =
        draftErrors(f, s ?: Setup("", emptyList(), CustomerMaster.ReferenceIndex(emptyList())), g, null, null)
            .filter { it.code == "too_long" }

    fun label(key: String): String = when (key) {
        "contactPerson", "shipToParty", "shipToAddress" -> CustomerMaster.shipToField(key).label
        "shipToMobileNo" -> CustomerMaster.shipToField("mobileNo").label
        "shipToEmail" -> CustomerMaster.shipToField("email").label
        else -> CustomerMaster.field(key).label
    }
    private fun formField(key: String): CustomerMaster.Field = when (key) {
        "contactPerson", "shipToParty", "shipToAddress" -> CustomerMaster.shipToField(key)
        "shipToMobileNo" -> CustomerMaster.shipToField("mobileNo")
        "shipToEmail" -> CustomerMaster.shipToField("email")
        else -> CustomerMaster.field(key)
    }
    /** SP-0262: completion guidance, not a new Save/save-as-draft restriction.
     * GPS remains best effort (SP-0243); optional sheet fields keep no asterisk. */
    fun requiredForCompletion(key: String, s: Setup? = null, f: Form = Form()): Boolean {
        val field = formField(key)
        if (!field.required || key == "coordinates") return false
        if (field.adp) return f.distributionChannelCode == CustomerMaster.ADP_CHANNEL
        val app = s?.let { applicability(it, f) }
        return when (key) {
            "customerGroup1Code" -> app?.group1 != false
            "customerGroup2Code" -> app?.group1 != false && app?.group2 != false
            else -> true
        }
    }
    fun formLabel(key: String, s: Setup? = null, f: Form = Form()): String =
        label(key) + if (requiredForCompletion(key, s, f)) " *" else ""
    fun shipTo(f: Form, g: Geography?): Map<String, Any?> = linkedMapOf(
        "sameAsCustomer" to f.sameAsCustomer,
        "shipToParty" to normalizeText("shipToParty", if (f.sameAsCustomer) customerName(f) else f.shipToParty.trim()),
        "shipToAddress" to if (f.sameAsCustomer) address(f, g) else normalizeText("shipToAddress", f.shipToAddress.trim()),
        "contactPerson" to normalizeText("contactPerson", f.contactPerson.trim()),
        "mobileNo" to if (f.sameAsCustomer) f.mobileNo.trim() else f.shipToMobileNo.trim(),
        "email" to if (f.sameAsCustomer) f.email.trim() else f.shipToEmail.trim(),
    )

    /** The shared draft rules (formats, lists, dependencies), as the server checks them. */
    fun draftErrors(f: Form, s: Setup, g: Geography?, latitude: Double?, longitude: Double?): List<CustomerMaster.Error> {
        val f = resolveGeography(f, g)
        val input = HashMap<String, Any?>(f.values()); input["latitude"] = latitude; input["longitude"] = longitude
        input["customerName"] = customerName(f)
        input["shipTos"] = listOf(shipTo(f, g))
        return (CustomerMaster.nameErrors(input, required = false) + CustomerMaster.validate(input, "draft", s.index, g?.resolve(f)).errors).map { error ->
            val key = when (error.field) {
                "shipTos[0].mobileNo" -> if (f.sameAsCustomer) "mobileNo" else "shipToMobileNo"
                "shipTos[0].email" -> if (f.sameAsCustomer) "email" else "shipToEmail"
                else -> error.field.removePrefix("shipTos[0].")
            }
            error.copy(field = key)
        }.distinctBy { it.field }
    }

    /** The contract's `customer` object: the agent's fields with the Customer Address built from Street 1 and the location. */
    fun customer(f: Form, g: Geography?): JSONObject {
        val f = resolveGeography(f, g)
        val o = JSONObject()
        // Normalize at submission as well as blur: restored drafts and Save from a focused field are covered.
        // SP-0220: Customer Address is no longer a separate field; the server builds it from Street 1 and the location.
        f.values().forEach { (k, v) -> if (k != "customerAddress") o.put(k, normalizeText(k, v)) }
        for (field in CustomerMaster.NAME_FIELDS) o.put(field.key, normalizeText(field.key, f.values()[field.key].orEmpty()))
        o.put("customerName", normalizeText("customerName", customerName(f)))
        builtAddress(f, g).takeIf { it.isNotEmpty() }?.let { o.put("customerAddress", it) }
        o.put("shipTos", JSONArray().put(JSONObject(shipTo(f, g))))
        if (f.customFields.isNotEmpty()) o.put("customFields", JSONObject(f.customFields))
        return o
    }

    /** census.capture payload for a new customer (server: field enrolment + draft customer profile). */
    fun payload(captureId: String, f: Form, g: Geography?, deviceTime: Long, gpsFix: JSONObject?, photo: String?,
        acknowledged: List<String> = emptyList()): JSONObject {
        val f = resolveGeography(f, g)
        val customer = customer(f, g)
        // SP-0196: `name` is the store (Registered Name); the customer object keeps both names as entered.
        val name = customer.optString("registeredName").trim().ifEmpty { customer.optString("customerName").trim() }
        val p = JSONObject().put("captureId", captureId).put("name", name)
            .put("address", builtAddress(f, g).ifEmpty { name })
            .put("ownerName", normalizeText("contactPerson", f.contactPerson.trim())).put("ownerPhone", f.mobileNo.trim()).put("deviceTime", deviceTime)
            .put("locationSource", "gps").put("location", gpsFix?.takeIf { CustomerLocation.usable(it, deviceTime) } ?: JSONObject.NULL)
            .put("customer", customer)
        photo?.takeIf { it.isNotEmpty() }?.let { p.put("photoJpegBase64", it) }
        if (acknowledged.isNotEmpty()) p.put("acknowledgedDuplicateIds", JSONArray(acknowledged.distinct().take(10)))
        return p
    }

    private val uuid = Regex("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")
    /** Outbox check of a new-customer capture (no reference lists needed: formats only; the server checks lists). */
    fun validate(p: JSONObject) {
        require(uuid.matches(p.getString("captureId"))) { "Open Add customer again." }
        val c = p.getJSONObject("customer")
        val allowed = (CustomerMaster.CUSTOMER_FIELDS + CustomerMaster.NAME_FIELDS).map { it.key }.toSet() + setOf("shipTos", "customFields")
        c.keys().forEach { k -> require(k in allowed) { "Unknown customer field $k." } }
        require(p.getString("name").trim().length in 1..200) { "Registered Name is required." }
        require(p.getString("address").trim().length in 1..500) { "Fill in the customer location." }
        val incomplete = p.optBoolean("allowIncomplete")
        require(!p.optBoolean("submitForApproval") || !incomplete) { "Complete the required fields before submitting for approval." }
        require(p.optString("ownerName").trim().length <= CONTACT_PERSON_MAX && (incomplete || p.optString("ownerName").isNotBlank())) { "Contact Person is required." }
        if (incomplete) {
            require((c.opt("registeredName") as? String)?.trim()?.isNotEmpty() == true) { "Registered Name is required." }
            require((c.opt("customerName") as? String)?.trim()?.isNotEmpty() == true) { "Enter the person's name." }
        }
        val input = HashMap<String, Any?>(); c.keys().forEach { input[it] = if (c.isNull(it)) null else c.get(it) }
        c.optJSONArray("shipTos")?.let { a ->
            require(a.length() in 1..20) { "Add a ship-to." }
            input["shipTos"] = (0 until a.length()).map { i -> val ship = a.getJSONObject(i)
                val keys = CustomerMaster.SHIP_TO_FIELDS.map { it.key }.toSet() + "sameAsCustomer"
                require(ship.keys().asSequence().all { it in keys }) { "Unknown ship-to field." }
                ship.keys().asSequence().associateWith { if (ship.isNull(it)) null else ship.get(it) }
            }
        }
        c.optJSONObject("customFields")?.let { extra ->
            require(extra.length() <= 30) { "Too many additional fields." }
            extra.keys().forEach { key -> require(Regex("cf_[a-f0-9]{32}").matches(key) && extra.get(key) is String && extra.getString(key).length <= 140000) { "Check the additional information." } }
        }
        val location = p.optJSONObject("location")
        input["latitude"] = location?.getDouble("latitude"); input["longitude"] = location?.getDouble("longitude")
        val nameErrors = if (CustomerMaster.NAME_FIELDS.any { c.has(it.key) }) CustomerMaster.nameErrors(input, required = !incomplete) else emptyList()
        require(nameErrors.isEmpty()) { nameErrors.first().message }
        val errors = CustomerMaster.validate(input, if (incomplete) "draft" else "field", CustomerMaster.ReferenceIndex(emptyList()), null).errors
            // Reference lists are unavailable here; full submission and the office check them.
            .filter { if (incomplete) it.code == "too_long" else
                (it.field == "postalCode" || it.code !in setOf("invalid_option", "not_for_sales_org", "not_for_channel", "not_for_group1", "not_applicable", "choose_parent_first")) &&
                !(it.code == "required" && it.field in setOf("coordinates", "customerGroup1Code", "customerGroup2Code")) }
        require(errors.isEmpty()) { errors.first().message }
        require(p.optString("locationSource", "gps") == "gps")
        require(!p.has("location") || p.isNull("location") || CustomerLocation.usable(location, p.getLong("deviceTime"))) {
            "Try Use my location again, or save without a location."
        }
        CensusRules.validatePhoto(p)
    }
}
