import { optionalReason } from "../../core/reason.js";
import { dataKindFilter } from "./record-data.js";
import { validatePriceListAssignment } from "../orders/condition-authority.js";
// SP-0170 customer master: the one writer and reader of the client's customer record.
// Customer = store: the `outlets` row is the customer (code = Customer Code, name = Customer
// Name, address = Customer Address); every other field of Sunpride's sheet lives in
// customer_profiles + customer_ship_tos. The accounting `customers` row is kept 1:1 with the
// same code in the same transaction (SPEC rule 2), its outlet_customer_links link kept current.
// Store creation, pins and deactivation reuse the existing outlet writers (org/outlets.js).
import {
  FIELDS,
  CUSTOMER_NAME_FIELDS,
  formatCustomerName,
  hasCustomerNameParts,
  formatAddress,
  optionLabel,
  referenceIndex,
  shipToFromCustomer,
  validateCustomer,
  validateEnrollment,
  visitFrequencyLabel,
} from "@sunpride/customer-master";
import { requireCapability } from "../../core/capabilities.js";
import { checkEnrollment, readEnrollmentForm } from "./enrollment-form.js";
import { customerEditAccess, customerChanges } from "./customer-edit.js";
import { setCustomerFrequency } from "./customer-frequency.js";
import { compactName, searchWordPatterns } from "./duplicates.js";
import { ApiError } from "../../core/errors.js";
import {
  allocate,
  enrolmentCommand,
  outletCommand,
  pinCommand,
} from "../org/outlets.js";
import { access } from "../org/readers.js";
import { scopeFilterForActor } from "../org/scope.js";
import { get, replaceInterval, rule, uuid } from "../org/model.js";

/** Profile columns <-> API keys (customer fields kept on customer_profiles). */
export const PROFILE_COLUMNS = /** @type {const} */ ([
  ["firstName", "first_name"],
  ["middleName", "middle_name"],
  ["lastName", "last_name"],
  ["registeredName", "registered_name"],
  ["tradeName", "trade_name"],
  ["email", "email"],
  ["mobileNo", "mobile_no"],
  ["telNo", "tel_no"],
  ["tin", "tin"],
  ["taxClassificationCode", "tax_classification_code"],
  ["countryCode", "country_code"],
  ["regionCode", "region_code"],
  ["provinceCode", "province_code"],
  ["municipalityCode", "municipality_code"],
  ["barangayCode", "barangay_code"],
  ["houseNo", "house_no"],
  ["street1", "street1"],
  ["street2", "street2"],
  ["floor", "floor"],
  ["roomStallNo", "room_stall_no"],
  ["postalCode", "postal_code"],
  ["salesOrgCode", "sales_org_code"],
  ["salesOfficeCode", "sales_office_code"],
  ["distributionChannelCode", "distribution_channel_code"],
  ["customerGroup1Code", "customer_group1_code"],
  ["customerGroup2Code", "customer_group2_code"],
  ["customerGroupCode", "customer_group_code"],
  ["typeOfBusiness", "type_of_business"],
  ["salesPartnerCode", "sales_partner_code"],
  ["paymentTermsCode", "payment_terms_code"],
  ["creditLimit", "credit_limit"],
  ["pricingProcedureCode", "pricing_procedure_code"],
  ["priceListCode", "price_list_code"],
  ["deliveringPlantCode", "delivering_plant_code"],
  ["distributorCode", "distributor_code"],
  ["distributorName", "distributor_name"],
  ["distributorCustomerCode", "distributor_customer_code"],
  ["distributionMode", "distribution_mode"],
  ["subDistributorCode", "sub_distributor_code"],
  ["subDistributorName", "sub_distributor_name"],
  ["distributorSalesman", "distributor_salesman"],
  ["distributorSalesmanCode", "distributor_salesman_code"],
  ["truckServing", "truck_serving"],
  ["truckCode", "truck_code"],
  ["distributorHub", "distributor_hub"],
  ["clusterNo", "cluster_no"],
  ["clusterName", "cluster_name"],
]);
/** Every client field key a request may send (ship-to entries come as `shipTos`). */
const INPUT_KEYS = new Set([
  ...PROFILE_COLUMNS.map(([k]) => k),
  "customerName",
  "customerAddress",
  "latitude",
  "longitude",
  "shipTos",
  "visitFrequency",
  "customFields",
]);
/** List-backed keys and the name key returned beside them. */
const NAME_KEYS = /** @type {const} */ ([
  ["taxClassificationCode", "tax_classification", "taxClassificationName"],
  ["countryCode", "country", "countryName"],
  ["salesOrgCode", "sales_organization", "salesOrgName"],
  ["salesOfficeCode", "sales_office", "salesOfficeName"],
  [
    "distributionChannelCode",
    "distribution_channel",
    "distributionChannelName",
  ],
  ["customerGroup1Code", "customer_group_1", "customerGroup1Name"],
  ["customerGroup2Code", "customer_group_2", "customerGroup2Name"],
  ["customerGroupCode", "customer_group", "customerGroupName"],
  ["typeOfBusiness", "type_of_business", "typeOfBusinessName"],
  ["salesPartnerCode", "sales_partner", "salesPartnerName"],
  ["paymentTermsCode", "payment_terms", "paymentTermsName"],
  ["pricingProcedureCode", "pricing_procedure", "pricingProcedureName"],
  ["deliveringPlantCode", "delivering_plant", "deliveringPlantName"],
]);

/** @param {any} r */
const refDto = (r) => ({
  list: r.list,
  salesOrgCode: r.sales_org_code ?? r.salesOrgCode ?? "",
  channelCode: r.channel_code ?? r.channelCode ?? "",
  group1Code: r.group1_code ?? r.group1Code ?? "",
  code: r.code,
  name: r.name,
  label: optionLabel(r),
  active: r.active !== false,
});

/** Active reference rows plus the Sales Partner fallback (SPEC rule 7): while Sunpride's
 * "List of Agents" is empty, Sales Partner offers our active field/van sales employees.
 * SP-0252: Sales Partner is set by the server to the person who added the customer (any role),
 * so every person already used as a Sales Partner is on the list too: their name shows and
 * the value never blocks a save or an approval.
 * Hidden values are included only for an already-stored customer with the exact parent path.
 * `true` is reserved for name lookup, never a new-entry picker.
 * @param {any} db @param {any} [retained] */
export async function referenceRows(db, retained = null) {
  const rows = (
    await db`select * from customer_reference_values where (active or ${!!retained}) order by list, sales_org_code, channel_code, group1_code, sort_order`
  )
    .map(refDto)
    .filter(
      (/** @type {any} */ r) =>
        r.active ||
        retained === true ||
        (retained &&
          NAME_KEYS.some(
            ([key, list]) => list === r.list && retained[key] === r.code,
          ) &&
          (!r.salesOrgCode || r.salesOrgCode === retained.salesOrgCode) &&
          (!r.channelCode ||
            r.channelCode === retained.distributionChannelCode) &&
          (!r.group1Code || r.group1Code === retained.customerGroup1Code)),
    )
    .map((/** @type {any} */ r) => ({ ...r, active: true }));
  const partners = new Set(
    rows
      .filter((/** @type {any} */ r) => r.list === "sales_partner")
      .map((/** @type {any} */ r) => r.code),
  );
  if (!partners.size) {
    const people =
      await db`select coalesce(employee_code, id::text) as code, name from profiles where role='sales' and status='active' and deleted_at is null order by name limit 1000`;
    for (const p of people) {
      partners.add(p.code);
      rows.push(refDto({ list: "sales_partner", code: p.code, name: p.name }));
    }
  }
  const used =
    await db`select distinct on (coalesce(pr.employee_code, pr.id::text)) coalesce(pr.employee_code, pr.id::text) as code, pr.name
      from profiles pr where coalesce(pr.employee_code, pr.id::text) in (select sales_partner_code from customer_profiles where sales_partner_code is not null and deleted_at is null)
      order by coalesce(pr.employee_code, pr.id::text), (pr.deleted_at is null) desc`;
  for (const p of used)
    if (!partners.has(p.code)) {
      partners.add(p.code);
      rows.push(refDto({ list: "sales_partner", code: p.code, name: p.name }));
    }
  return rows;
}

/** A person as a Sales Partner entry ({code, name}), or null. @param {any} db @param {string|null|undefined} profileId */
async function partnerOf(db, profileId) {
  if (!profileId) return null;
  const [p] =
    await db`select coalesce(employee_code, id::text) as code, name from profiles where id=${profileId}`;
  return p ?? null;
}

/** SP-0252: the person shown as "Added by" (phone/van Add customer proposer, the agent of a
 * gathered store the office accepted, else the office user who created it) as a Sales Partner.
 * @param {any} db @param {string} outletId */
export async function addedByPartner(db, outletId) {
  const [r] = await db`select coalesce(
      (select e.proposed_by_profile_id from outlet_enrolments e where e.outlet_id=o.id and e.deleted_at is null and e.proposed_by_profile_id is not null order by e.proposed_at limit 1),
      (select cc.actor_profile_id from census_reviews rv join census_captures cc on cc.id=rv.capture_id where rv.outlet_id=o.id and rv.decision='accept' order by cc.captured_at limit 1),
      (select pr.id from profiles pr where o.created_by in (pr.user_id::text, pr.auth_subject) order by pr.id limit 1)
    ) as pid from outlets o where o.id=${outletId}`;
  return partnerOf(db, r?.pid);
}

/** SP-0252: on approval, a waiting customer with no Sales Partner gets the "Added by" person.
 * Never overwrites one already set. Returns true when it filled one. @param {any} db @param {string} outletId */
export async function fillSalesPartner(db, outletId) {
  const partner = await addedByPartner(db, outletId);
  if (!partner) return false;
  const rows =
    await db`update customer_profiles set sales_partner_code=${partner.code} where outlet_id=${outletId} and deleted_at is null and sales_partner_code is null returning outlet_id`;
  return rows.length > 0;
}

/** Make sure `p` is on the Sales Partner list used for validation and names. @param {any[]} lists @param {{code:string,name:string}|null} p */
function withPartner(lists, p) {
  if (
    p &&
    !lists.some(
      (/** @type {any} */ r) => r.list === "sales_partner" && r.code === p.code,
    )
  )
    lists.push(refDto({ list: "sales_partner", code: p.code, name: p.name }));
  return lists;
}

/** Customer uploads only: the uploader's code when they are on the Sales Partner list.
 * @param {any} c @param {any[]} lists @returns {Promise<string|null>} */
export async function defaultSalesPartner(c, lists) {
  const p = await partnerOf(c.db, c.actor?.profileId);
  if (!p) return null;
  return lists.some(
    (/** @type {any} */ r) => r.list === "sales_partner" && r.code === p.code,
  )
    ? p.code
    : null;
}

/** Resolve the chosen PSGC codes with their parents for validation and display.
 * @param {any} db @param {Record<string, any>} v */
export async function resolveGeography(db, v) {
  const one = async (/** @type {any} */ q) => (await q)[0] ?? null;
  const region = v.regionCode
    ? await one(db`select code,name from ph_regions where code=${v.regionCode}`)
    : null;
  const province = v.provinceCode
    ? await one(
        db`select code,name,region_code as "regionCode" from ph_provinces where code=${v.provinceCode}`,
      )
    : null;
  const municipality = v.municipalityCode
    ? await one(
        db`select code,name,province_code as "provinceCode",region_code as "regionCode" from ph_municipalities where code=${v.municipalityCode}`,
      )
    : null;
  const barangay = v.barangayCode
    ? await one(
        db`select code,name,municipality_code as "municipalityCode" from ph_barangays where code=${v.barangayCode}`,
      )
    : null;
  const postalCodes = v.municipalityCode
    ? (
        await db`select postal_code from ph_postal_codes where municipality_code=${v.municipalityCode} order by postal_code`
      ).map((/** @type {any} */ r) => r.postal_code)
    : [];
  return { region, province, municipality, barangay, postalCodes };
}

/** SP-0188: clear one failing value (`key` or `shipTos[i].key`) so a field save can be kept.
 * @param {Record<string, any>} merged @param {string} path */
function dropValue(merged, path) {
  const m = /^shipTos\[(\d+)\]\.(\w+)$/.exec(path);
  if (m) {
    const s = merged.shipTos?.[Number(m[1])];
    if (s && typeof s === "object") s[/** @type {string} */ (m[2])] = null;
    return;
  }
  if (path === "coordinates") {
    merged.latitude = null;
    merged.longitude = null;
    return;
  }
  if (path !== "customerName") merged[path] = null;
}

/** @param {any} v */
const asJsonValue = (v) =>
  v == null ? null : typeof v === "string" ? JSON.parse(v) : v;
/** @param {unknown} v */
const text = (v) => (typeof v === "string" ? v.trim() : "");

/** @param {Record<string, any>} errorsHolder @returns {never} */
function invalid(errorsHolder) {
  throw new ApiError(
    "validation_failed",
    422,
    errorsHolder.errors[0]?.message ?? "Check the customer details.",
    false,
    { details: { errors: errorsHolder.errors } },
  );
}

/** @param {any} db @param {string} outletId */
async function currentPin(db, outletId) {
  const [pin] =
    await db`select * from outlet_pins where outlet_id=${outletId} and deleted_at is null and status in ('verified','pending') and effective_from<=statement_timestamp() and (effective_to is null or effective_to>statement_timestamp())
      order by (status='verified' and effective_from<=now() and (effective_to is null or effective_to>now())) desc, proposed_at desc limit 1`;
  return pin ?? null;
}

/** Current office guidance, not an obsolete requirement saved by an older field app.
 * Preserve format errors and other missing fields, plus the stored capture evidence.
 * @param {any} raw */
function currentFieldMissing(raw) {
  const missing = asJsonValue(raw);
  if (!Array.isArray(missing)) return missing;
  const current = missing.filter(
    (m) =>
      !String(m.message ?? "").includes("is required") ||
      ["registeredName", "customerName", "firstName", "lastName"].includes(
        m.field,
      ),
  );
  return current.length ? current : null;
}

/** Read one customer in the API shape. @param {any} db @param {string} id */
export async function readCustomer(db, id) {
  const [customer] = await readCustomers(db, [id]);
  if (!customer) throw new ApiError("not_found", 404, "Customer not found.");
  return customer;
}

/** Bounded page projection: load shared lists and child rows once, not once per customer.
 * Callers must authorize each customer before returning these facts.
 * @param {any} db @param {string[]} ids */
export async function readCustomers(db, ids) {
  if (!ids.length) return [];
  if (ids.length > 100) rule("Choose up to 100 customers.");
  const records =
    await db`select o.*,p.*,o.created_at as outlet_created_at,o.updated_at as outlet_updated_at,
      p.outlet_id is not null as has_profile,
      (select data_kind from record_data_labels where record_type='outlets' and record_id=o.id) as data_kind,
      (select l.customer_id from outlet_customer_links l where l.outlet_id=o.id and l.deleted_at is null and l.effective_from<=now() and (l.effective_to is null or l.effective_to>now()) order by l.effective_from desc limit 1) as customer_id,
      (select a.territory_id from outlet_assignments a where a.outlet_id=o.id and a.deleted_at is null and a.effective_from<=now() and (a.effective_to is null or a.effective_to>now()) order by a.effective_from desc limit 1) as territory_id
      from outlets o left join customer_profiles p on p.outlet_id=o.id and p.deleted_at is null where o.id=any(${db.array(ids, "UUID")}) and o.deleted_at is null`;
  if (!records.length) return [];
  const index = referenceIndex(await referenceRows(db, true));
  const pins =
    await db`select distinct on (outlet_id) * from outlet_pins where outlet_id=any(${db.array(ids, "UUID")}) and deleted_at is null and status in ('verified','pending') and effective_from<=statement_timestamp() and (effective_to is null or effective_to>statement_timestamp())
    order by outlet_id,(status='verified' and effective_from<=now() and (effective_to is null or effective_to>now())) desc, proposed_at desc`;
  const lifecycles =
    await db`select id,customer_state from customer_lifecycle where id=any(${db.array(ids, "UUID")})`;
  const ships =
    await db`select * from customer_ship_tos where outlet_id=any(${db.array(ids, "UUID")}) and deleted_at is null order by outlet_id,ordinal`;
  const pending =
    await db`select distinct on (outlet_id) outlet_id,proposed_by_profile_id as profile_id
    from outlet_enrolments where outlet_id=any(${db.array(ids, "UUID")}) and status='pending' and deleted_at is null order by outlet_id,created_at desc`;
  const byId = new Map(records.map((/** @type {any} */ o) => [o.id, o]));
  return ids
    .filter((id) => byId.has(id))
    .map((id) => {
      const o = byId.get(id);
      /** @type {Record<string, any>} */ const out = {
        id: o.id,
        dataKind: o.data_kind ?? "unmarked",
        code: o.code,
        status: o.status,
        completeness: o.completeness ?? "draft",
        enrolmentStatus: o.enrolment_status ?? null,
        approvalRequested: o.approval_requested !== false,
        // SP-0188: retain the original field submission and current missing-field guidance.
        fieldMissing: currentFieldMissing(o.field_missing),
        fieldSubmitted: asJsonValue(o.field_submitted),
        customFields: asJsonValue(o.custom_fields) ?? {},
        customerName: o.name,
        customerAddress: o.address ?? null,
        addressCustom: o.address_custom ?? false,
        visitFrequencyDays: o.visit_frequency_days ?? null,
        visitFrequencyPerMonth: o.visit_frequency_per_month ?? null,
        visitFrequencyPeriod: o.visit_frequency_period ?? null,
        visitFrequencyCount: o.visit_frequency_count ?? null,
        visitFrequency: visitFrequencyLabel(
          o.visit_frequency_days,
          o.visit_frequency_per_month,
          o.visit_frequency_period,
          o.visit_frequency_count,
        ),
      };
      for (const [key, column] of PROFILE_COLUMNS)
        out[key] =
          column === "credit_limit"
            ? o.credit_limit == null
              ? null
              : Number(o.credit_limit)
            : (o[column] ?? null);
      out.countryCode = o.country_code ?? "PH";
      out.regionName = o.region_name ?? null;
      out.provinceName = o.province_name ?? null;
      out.municipalityName = o.municipality_name ?? null;
      out.barangayName = o.barangay_name ?? null;
      for (const [key, list, nameKey] of NAME_KEYS) {
        const opts = index.all(list).filter((r) => r.code === out[key]);
        out[nameKey] =
          opts.find(
            (r) =>
              (!r.salesOrgCode || r.salesOrgCode === out.salesOrgCode) &&
              (!r.channelCode ||
                r.channelCode === out.distributionChannelCode) &&
              (!r.group1Code || r.group1Code === out.customerGroup1Code),
          )?.name ?? null;
      }
      const pin = pins.find((/** @type {any} */ p) => p.outlet_id === id);
      out.latitude = pin ? Number(pin.latitude) : null;
      out.longitude = pin ? Number(pin.longitude) : null;
      out.pinStatus = pin?.status ?? null;
      out.customerState =
        lifecycles.find((/** @type {any} */ l) => l.id === id)
          ?.customer_state ?? o.status;
      out.shipTos = ships
        .filter((/** @type {any} */ s) => s.outlet_id === id)
        .map((/** @type {any} */ s) => ({
          id: s.id,
          ordinal: s.ordinal,
          sameAsCustomer: s.same_as_customer,
          shipToParty: s.ship_to_party,
          shipToAddress: s.ship_to_address,
          contactPerson: s.contact_person,
          mobileNo: s.mobile_no,
          email: s.email,
        }));
      out.custodianOrgUnitId = o.custodian_org_unit_id;
      out.territoryId = o.territory_id ?? null;
      out.accountingCustomerId = o.customer_id ?? null;
      out.legacyChannel = o.channel ?? null;
      out.proposedByProfileId =
        pending.find((/** @type {any} */ p) => p.outlet_id === id)
          ?.profile_id ?? null;
      out.createdAt = new Date(o.outlet_created_at).getTime();
      out.updatedAt = new Date(o.outlet_updated_at).getTime();
      return out;
    });
}

/** Accounting `customers` row 1:1 with the same code; link kept current (SPEC rule 2).
 * Never touches a customer shared by another store. @param {any} c @param {string} outletId */
export async function syncAccountingCustomer(c, outletId) {
  const [o] =
    await c.db`select o.*,p.credit_limit as profile_credit from outlets o left join customer_profiles p on p.outlet_id=o.id where o.id=${outletId}`;
  const [territory] =
    await c.db`select t.code from outlet_assignments a join territories t on t.id=a.territory_id where a.outlet_id=${outletId} and a.deleted_at is null order by (a.effective_to is null) desc, a.effective_from desc limit 1`;
  const [link] =
    await c.db`select l.*,cu.code as customer_code,(select count(*)::int from outlet_customer_links x where x.customer_id=l.customer_id and x.deleted_at is null and (x.effective_to is null or x.effective_to>now())) as sharers
      from outlet_customer_links l join customers cu on cu.id=l.customer_id where l.outlet_id=${outletId} and l.deleted_at is null and l.effective_from<=now() and (l.effective_to is null or l.effective_to>now()) order by l.effective_from desc limit 1`;
  // A field enrolment that is still provisional (or was rejected) gets no accounting customer:
  // its provisional code must never reach AR/SAP. Approval creates it with the final code.
  if (
    !link &&
    (o.enrolment_status === "provisional" || o.enrolment_status === "rejected")
  )
    return null;
  const values = {
    name: o.name,
    credit_limit: o.profile_credit ?? 0,
    active: o.status !== "inactive",
    channel: o.channel ?? "",
  };
  let customer = null;
  if (link && link.sharers === 1) {
    customer = await get(c.db, "customers", link.customer_id);
    if (customer.code !== o.code) {
      if (customer.external_id)
        rule(
          "This customer is already synced with SAP; its Customer Code cannot change here.",
          "code_locked",
        );
      const [taken] =
        await c.db`select id from customers where code=${o.code} and id<>${customer.id}`;
      if (taken)
        rule("Another customer already uses this Customer Code.", "code_taken");
    }
    [customer] =
      await c.db`update customers set code=${o.code},name=${values.name},credit_limit=${values.credit_limit},active=${values.active},channel=coalesce(nullif(channel,''),${values.channel})
        where id=${customer.id} returning *`;
    return customer;
  }
  [customer] = await c.db`select * from customers where code=${o.code}`;
  if (customer) {
    const [other] =
      await c.db`select 1 from outlet_customer_links where customer_id=${customer.id} and outlet_id<>${outletId} and deleted_at is null and (effective_to is null or effective_to>now())`;
    if (other)
      rule("Another customer already uses this Customer Code.", "code_taken");
    [customer] =
      await c.db`update customers set name=${values.name},credit_limit=${values.credit_limit},active=${values.active},deleted_at=null where id=${customer.id} returning *`;
  } else
    [customer] =
      await c.db`insert into customers(code,name,channel,territory,credit_limit,active) values(${o.code},${values.name},${values.channel},${territory?.code ?? "UNASSIGNED"},${values.credit_limit},${values.active}) returning *`;
  await replaceInterval(
    c.db,
    "outlet_customer_links",
    "outlet_id",
    outletId,
    Math.max(c.now, link ? new Date(link.effective_from).getTime() + 1 : c.now),
    {
      customer_id: customer.id,
      source: "customer_master",
      actor_subject: c.actor?.subject ?? "system:customer-master",
      reason: "Customer master keeps the accounting customer 1:1 (SP-0170)",
    },
  );
  await c.db`update visit_executions set customer_id=${customer.id} where outlet_id=${outletId} and customer_id is null`;
  await c.db`update field_collections set customer_id=${customer.id} where outlet_id=${outletId} and customer_id is null and status='pending_review'`;
  return customer;
}

/** Fill server-derived values: Country default, PSGC names, the one-line Customer Address and
 * the first ship-to when "same as customer" is ticked. @param {any} db @param {Record<string, any>} merged @param {Record<string, any>} input @param {Record<string, any>|null} existing */
export async function derive(db, merged, input, existing) {
  // Office full names and manually mapped parts are independent. Combining
  // explicitly supplied parts is only a fallback for a capture with no full name.
  if (!text(merged.customerName) && hasCustomerNameParts(merged))
    merged.customerName = formatCustomerName(merged);
  if (!merged.countryCode) merged.countryCode = "PH";
  const geo = await resolveGeography(db, merged);
  merged.regionName = geo.region?.name ?? null;
  merged.provinceName = geo.province?.name ?? null;
  merged.municipalityName = geo.municipality?.name ?? null;
  merged.barangayName = geo.barangay?.name ?? null;
  const generated = formatAddress(merged);
  const typed =
    typeof input.customerAddress === "string" && input.customerAddress.trim()
      ? input.customerAddress.trim()
      : null;
  if (typed) {
    merged.customerAddress = typed;
    merged.addressCustom = typed !== generated;
  } else if (
    !existing ||
    !existing.addressCustom ||
    input.customerAddress === "" ||
    // SP-0220: Customer Address is no longer a separate field. An older custom line is kept
    // for history until Street 1 or the location changes; then the built line replaces it.
    generated !== formatAddress(existing)
  ) {
    merged.customerAddress = generated ?? existing?.customerAddress ?? null;
    merged.addressCustom = false;
  }
  if (Array.isArray(merged.shipTos))
    merged.shipTos = merged.shipTos.map((/** @type {any} */ s) =>
      s?.sameAsCustomer
        ? {
            ...shipToFromCustomer(merged, s.contactPerson ?? null),
            contactPerson: s.contactPerson ?? null,
          }
        : s,
    );
  return geo;
}

/**
 * Create (no `outletId`) or update a customer. Ordinary office saves require every applicable
 * required field. Explicit office drafts and pending field edits keep unfinished details;
 * approval always checks full completeness. Field captures also retain the submitted values.
 * Stores full completeness separately. Returns the customer id.
 * @param {any} c @param {Record<string, any>} b @param {{outletId?:string, fieldCapture?:boolean, importedCode?:string, fromUpload?:boolean, saveAsDraft?:boolean, requestApproval?:boolean}} [opts]
 */
export async function saveCustomer(c, b, opts = {}) {
  const input = b.customer ?? b;
  if (!input || typeof input !== "object" || Array.isArray(input))
    rule("Enter the customer details.");
  const unknown = Object.keys(input).filter(
    (k) =>
      !INPUT_KEYS.has(k) &&
      ![
        "code",
        "custodianOrgUnitId",
        "territoryId",
        "reason",
        "contactPerson",
        "status",
      ].includes(k),
  );
  // SP-0188: a phone save is never refused for its content. Unknown keys (older or newer
  // app builds) are dropped from the record but kept in the agent's submitted copy.
  if (unknown.length && !opts.fieldCapture)
    throw new ApiError("invalid_request", 400, `Unknown field: ${unknown[0]}`);
  // Central writer gate also covers imports and callers outside the customer routes.
  if (opts.outletId && !opts.fieldCapture)
    await customerEditAccess(c, opts.outletId, true);
  const existing = opts.outletId
    ? await readCustomer(c.db, opts.outletId)
    : null;
  const pendingEdit =
    existing?.enrolmentStatus === "provisional" && !opts.fieldCapture;
  if (existing?.status === "inactive") rule("This customer is inactive.");
  // An explicit draft cannot make an approved customer incomplete.
  const officeDraft =
    opts.saveAsDraft === true && (!existing || existing.status === "prospect");
  const partialSave = pendingEdit || officeDraft;
  /** @type {Record<string, any>} */ const merged = { ...(existing ?? {}) };
  for (const key of INPUT_KEYS) if (key in input) merged[key] = input[key];
  const partsCapture =
    (opts.fieldCapture || (c.app ?? c.session?.app) === "field-android") &&
    CUSTOMER_NAME_FIELDS.some((f) => f.key in input);
  if (!partsCapture && existing && !officeDraft)
    for (const key of [
      "customerName",
      ...CUSTOMER_NAME_FIELDS.map((f) => f.key),
    ])
      if (
        (merged[key] == null ||
          (typeof merged[key] === "string" && !merged[key].trim())) &&
        text(existing[key])
      )
        merged[key] = existing[key];
  const requireNameParts =
    !officeDraft && (partsCapture || !text(merged.customerName));
  if (partsCapture) merged.customerName = formatCustomerName(merged);
  const [hadProfile] = opts.outletId
    ? await c.db`select 1 from customer_profiles where outlet_id=${opts.outletId} and deleted_at is null`
    : [];
  if (
    !hadProfile &&
    !(Array.isArray(input.shipTos) && input.shipTos.length) &&
    b.sameAsCustomer !== false
  )
    merged.shipTos = [
      {
        sameAsCustomer: true,
        contactPerson: input.contactPerson ?? b.contactPerson ?? null,
      },
    ];
  const enrollment = await readEnrollmentForm(c.db, existing);
  const custom = validateEnrollment(
    enrollment.fields,
    merged.customFields,
    merged,
  );
  // Pending profiles may be completed a few fields at a time. Validate provided values,
  // but do not make unrelated missing required answers block saving progress.
  const customErrors = partialSave
    ? custom.errors.filter((e) =>
        text(merged.customFields?.[e.field.split(".")[1] ?? ""]),
      )
    : custom.errors;
  if (customErrors.length && !opts.fieldCapture)
    invalid({ errors: customErrors });
  const customFields = custom.value;
  const geo = await derive(c.db, merged, input, existing);
  const lists = await referenceRows(c.db, existing);
  // Sales Partner (client sheet: "pre-determined based on who saved the customer profile").
  // SP-0252: the server sets it, nobody picks it: a new customer gets the person who added it
  // (the same person as "Added by"); later saves keep it. Whatever a phone or an older web
  // page sends is ignored. Customer uploads still carry the client's own List of Agents code.
  if (opts.fromUpload) {
    if (!hadProfile && !merged.salesPartnerCode)
      merged.salesPartnerCode = await defaultSalesPartner(c, lists);
  } else if (hadProfile)
    merged.salesPartnerCode = existing?.salesPartnerCode ?? null;
  else {
    const partner =
      (opts.outletId ? await addedByPartner(c.db, opts.outletId) : null) ??
      (await partnerOf(c.db, c.actor?.profileId));
    merged.salesPartnerCode = partner?.code ?? null;
    withPartner(lists, partner);
  }
  // Office saves retain Customer Name and all supplied optional name parts.
  let draft = validateCustomer(merged, {
    level: opts.fieldCapture ? "field" : partialSave ? "draft" : "complete",
    requireNameParts,
    lists,
    geography: geo,
  });
  if (officeDraft) {
    // A deliberately unfinished enrollment may even have no Customer Name yet.
    // Keep it blank, never substitute an invented customer name.
    draft.errors = draft.errors.filter(
      (e) => !(e.field === "customerName" && e.code === "required"),
    );
    draft.ok = draft.errors.length === 0;
  }
  /** SP-0188: what the field app left incomplete (null = nothing). @type {any[]|null} */
  let fieldMissing = null;
  /** @type {Record<string, any>|null} */ let fieldSubmitted = null;
  if ((!draft.ok || custom.errors.length) && opts.fieldCapture) {
    // Keep the salesman's save as a field draft: drop only values that fail a format or
    // list check, keep everything else, and mark it incomplete for the office to finish.
    fieldMissing = [...draft.errors, ...custom.errors].map((e) => ({
      field: e.field,
      label: e.label,
      message: e.message,
    }));
    fieldSubmitted = JSON.parse(JSON.stringify(input));
    for (let pass = 0; pass < 6; pass++) {
      const loose = validateCustomer(merged, {
        level: "draft",
        requireNameParts,
        lists,
        geography: await derive(c.db, merged, input, existing),
      });
      if (loose.ok) break;
      for (const e of loose.errors) dropValue(merged, e.field);
    }
    draft = validateCustomer(merged, {
      level: "draft",
      requireNameParts,
      lists,
      geography: await derive(c.db, merged, input, existing),
    });
    if (!draft.ok) {
      merged.customerName =
        text(merged.customerName).slice(0, 200) || "New customer (no name)";
      draft = validateCustomer(merged, {
        level: "draft",
        requireNameParts,
        lists,
        geography: await derive(c.db, merged, input, existing),
      });
    }
  } else if (pendingEdit || (!opts.fieldCapture && existing?.fieldMissing)) {
    // The office finishing a field customer clears the flag once the field level is met.
    const field = validateCustomer(merged, {
      level: "complete",
      requireNameParts,
      lists,
      geography: geo,
    });
    fieldMissing =
      field.ok && !custom.errors.length
        ? null
        : [...field.errors, ...custom.errors].map((e) => ({
            field: e.field,
            label: e.label,
            message: e.message,
          }));
  }
  if (!draft.ok) invalid(draft);
  // Only explicit office drafts may omit the name; ordinary and field saves keep their identity check.
  if (!officeDraft && !text(draft.value.customerName))
    invalid({
      errors: [
        {
          field: "customerName",
          label: "Customer Name",
          section: "Customer General Information",
          code: "required",
          message: "Customer Name is required.",
        },
      ],
    });
  const complete = validateCustomer(merged, {
    level: "complete",
    requireNameParts,
    lists,
    geography: geo,
  });
  const v = draft.value;
  const actor = c.actor;
  const reason =
    typeof b.reason === "string" && b.reason.trim()
      ? b.reason.trim()
      : existing
        ? "Customer details updated"
        : "Customer added";
  /** @type {string} */ let outletId = opts.outletId ?? "";
  // Price/flow key on outlets.channel: the SAP Distribution Channel code for new-shape customers
  // (SAP prices by sales org + distribution channel); migrated samples keep their old key.
  const priceKey =
    v.distributionChannelCode &&
    (!existing ||
      existing.distributionChannelCode !== v.distributionChannelCode ||
      !existing.legacyChannel)
      ? v.distributionChannelCode
      : (existing?.legacyChannel ?? v.distributionChannelCode ?? null);
  if (!opts.outletId) {
    const unit = uuid(b.custodianOrgUnitId ?? actor.orgUnitId, "Area");
    outletId = /** @type {string} */ (
      await outletCommand(
        c,
        "create",
        {
          name: v.customerName ?? "",
          // SP-0239: only imports may retain an existing external customer number.
          code: opts.importedCode || (await allocate(c, "customer")),
          custodianOrgUnitId: unit,
          status: "prospect",
          address: v.customerAddress ?? undefined,
          ...(priceKey ? { channel: priceKey } : {}),
          reason,
        },
        { enrollmentDraft: officeDraft },
      )
    );
  } else {
    const fields = /** @type {Record<string, any>} */ ({});
    if (v.customerName !== existing?.customerName)
      fields.name = v.customerName ?? "";
    if ((v.customerAddress ?? null) !== (existing?.customerAddress ?? null))
      fields.address = v.customerAddress;
    if (priceKey && priceKey !== existing?.legacyChannel)
      fields.channel = priceKey;
    // Existing numbers stay unchanged, even if an older form sends a code.
    if (Object.keys(fields).length) {
      const sets = Object.keys(fields);
      await c.db.unsafe(
        `update outlets set ${sets.map((k, i) => `${k}=$${i + 2}`).join(",")} where id=$1`,
        [outletId, ...sets.map((k) => fields[k])],
      );
    }
  }
  // Field capture never changes the office-owned visit requirement. Omission preserves it.
  if (!opts.fieldCapture && input.visitFrequency !== undefined)
    await setCustomerFrequency(c, [outletId], input.visitFrequency);
  const ready = complete.ok && !custom.errors.length && !fieldMissing?.length;
  const row = /** @type {Record<string, any>} */ ({
    outlet_id: outletId,
    custom_fields: customFields,
    completeness: ready ? "complete" : "draft",
    // Completeness can change during a pending correction; submission does not.
    approval_requested:
      (!!hadProfile && existing?.approvalRequested === true) ||
      (!officeDraft && opts.requestApproval !== false && ready),
    source: existing ? undefined : opts.fieldCapture ? "field" : "api",
    updated_by: actor?.subject ?? actor?.userId ?? "system:customer-master",
    region_name: merged.regionName,
    province_name: merged.provinceName,
    municipality_name: merged.municipalityName,
    barangay_name: merged.barangayName,
    address_custom: merged.addressCustom ?? false,
  });
  for (const [key, column] of PROFILE_COLUMNS) row[column] = v[key] ?? null;
  // Office-only assignment is not an enrollment requirement. Old queued captures preserve it.
  row.price_list_code = existing?.priceListCode ?? null;
  if (
    !opts.fieldCapture &&
    "priceListCode" in input &&
    input.priceListCode !== row.price_list_code
  )
    row.price_list_code = await validatePriceListAssignment(
      c,
      input.priceListCode,
    );
  // Denormalized names for readers (analytics view, mobile summaries).
  const names = referenceIndex(lists);
  /** @param {string} list @param {Record<string, string|null>} parent @param {string|null} code */
  const nameOf = (list, parent, code) =>
    code
      ? (names.options(list, parent).find((r) => r.code === code)?.name ?? null)
      : null;
  row.distribution_channel_name = nameOf(
    "distribution_channel",
    { salesOrgCode: v.salesOrgCode },
    v.distributionChannelCode,
  );
  row.customer_group1_name = nameOf(
    "customer_group_1",
    { salesOrgCode: v.salesOrgCode, channelCode: v.distributionChannelCode },
    v.customerGroup1Code,
  );
  row.customer_group2_name = nameOf(
    "customer_group_2",
    {
      salesOrgCode: v.salesOrgCode,
      channelCode: v.distributionChannelCode,
      group1Code: v.customerGroup1Code,
    },
    v.customerGroup2Code,
  );
  row.customer_group_name = nameOf("customer_group", {}, v.customerGroupCode);
  row.country_code = v.countryCode ?? "PH";
  if (opts.fieldCapture) {
    row.field_missing = fieldMissing ? JSON.stringify(fieldMissing) : null;
    // Keep the original submitted copy, including after later phone revisions.
    // Subsequent values are recorded in the immutable operation and change audit.
    if (!existing?.fieldSubmitted)
      row.field_submitted = fieldSubmitted
        ? JSON.stringify(fieldSubmitted)
        : null;
  } else if (pendingEdit || existing?.fieldMissing)
    row.field_missing = fieldMissing ? JSON.stringify(fieldMissing) : null;
  for (const k of Object.keys(row)) if (row[k] === undefined) delete row[k];
  const cols = Object.keys(row);
  await c.db.unsafe(
    `insert into customer_profiles(${cols.join(",")}) values(${cols.map((_, i) => `$${i + 1}`).join(",")})
     on conflict(outlet_id) do update set ${cols
       .filter((k) => k !== "outlet_id")
       .map((k) => `${k}=excluded.${k}`)
       .join(",")}, deleted_at=null`,
    cols.map((k) => row[k]),
  );
  // Analytics tiles are gated by the outlets fingerprint: a profile change must move it too.
  await c.db`update outlets set updated_at=now() where id=${outletId}`;
  if (
    Array.isArray(input.shipTos) ||
    !hadProfile ||
    v.customerName !== existing?.customerName
  ) {
    await c.db`update customer_ship_tos set deleted_at=now() where outlet_id=${outletId} and deleted_at is null`;
    for (const [i, s] of (v.shipTos ?? []).entries())
      await c.db`insert into customer_ship_tos(outlet_id,ordinal,ship_to_party,ship_to_address,contact_person,mobile_no,email,same_as_customer,updated_by)
        values(${outletId},${i},${s.shipToParty},${s.shipToAddress},${s.contactPerson},${s.mobileNo},${s.email},${s.sameAsCustomer === true},${row.updated_by})`;
  }
  // Geographical Coordinates: a changed position becomes a PENDING pin (two-person verify).
  if (v.latitude != null && v.longitude != null) {
    const pin = await currentPin(c.db, outletId);
    if (
      !pin ||
      Math.abs(Number(pin.latitude) - v.latitude) > 1e-7 ||
      Math.abs(Number(pin.longitude) - v.longitude) > 1e-7
    ) {
      const pinId = await pinCommand(
        c,
        "propose",
        {
          outletId,
          latitude: v.latitude,
          longitude: v.longitude,
          radiusMeters: 75,
          source: opts.fieldCapture ? "field_customer" : "customer_master",
          evidenceNote: "Geographical Coordinates from the customer record",
          reason,
        },
        {
          customerEdit:
            pendingEdit ||
            (!!existing &&
              opts.fieldCapture &&
              existing.enrolmentStatus === "provisional"),
        },
      );
      if (
        pendingEdit ||
        (opts.fieldCapture && existing?.enrolmentStatus === "provisional")
      )
        await c.db`update outlet_enrolments set pin_id=${pinId} where outlet_id=${outletId} and status='pending' and deleted_at is null`;
    }
  }
  // Unfinished office drafts do not create an accounting customer before completion.
  if (!opts.fieldCapture && !(officeDraft && row.completeness === "draft"))
    await syncAccountingCustomer(c, outletId);
  const changes = existing
    ? customerChanges(existing, await readCustomer(c.db, outletId))
    : [];
  if ((existing?.priceListCode ?? null) !== row.price_list_code)
    changes.push({
      field: "priceListCode",
      label: "Customer price list",
      before: existing?.priceListCode ?? null,
      after: row.price_list_code,
    });
  await c.db`insert into audit_logs(subject,action,entity_type,entity_id,details)
    values(${row.updated_by},${existing ? "customer.update" : "customer.create"},'outlets',${outletId},${JSON.stringify({ reason, completeness: row.completeness, changes })})`;
  return outletId;
}

/** Explicit phone submission checks the saved projection in the same transaction.
 * Any missing/invalid answer rolls back capture, evidence and draft closure together.
 * @param {any} c @param {string} outletId @param {{allowMissingLocation?:boolean}} [opts] */
export async function requestCustomerApproval(c, outletId, opts = {}) {
  const customer = await readCustomer(c.db, outletId);
  await checkEnrollment(c.db, customer);
  const missing = customer.fieldMissing?.filter(
    (/** @type {any} */ e) =>
      !(
        opts.allowMissingLocation &&
        e.field === "coordinates" &&
        e.message === "Geographical Coordinates is required."
      ),
  );
  if (missing?.length) invalid({ errors: missing });
  const result = validateCustomer(customer, {
    level: "complete",
    requireNameParts: false,
    lists: await referenceRows(c.db, customer),
    geography: await resolveGeography(c.db, customer),
  });
  // SP-0384: location is best effort; submission is independent of a pin.
  if (result.errors.length) invalid({ errors: result.errors });
  await c.db`update customer_profiles set approval_requested=true where outlet_id=${outletId}`;
}

/** Approval/activation: only a `complete` customer becomes active (SPEC rule 10). A pending
 * field enrolment is decided through the existing enrolment writer (two-person rule kept).
 * @param {any} c @param {string} outletId @param {{reason?:string}} b @param {{fillSalesPartner?:boolean}} [opts] */
export async function approveCustomer(c, outletId, b, opts = {}) {
  await requireCapability(c, "outlet.enrol.approve");
  await access(c, "outlets", outletId, "outlet.enrol.approve");
  let customer = await readCustomer(c.db, outletId);
  if (customer.status === "inactive") rule("This customer is inactive.");
  if (!customer.approvalRequested)
    rule("This customer is a draft. Submit it for approval first.");
  // SP-0252: a customer still waiting without a Sales Partner gets the person shown as
  // "Added by" when it is approved. A Sales Partner already set is never changed.
  if (
    opts.fillSalesPartner !== false &&
    !customer.salesPartnerCode &&
    (customer.status === "prospect" ||
      customer.enrolmentStatus === "provisional") &&
    (await fillSalesPartner(c.db, outletId))
  )
    customer = await readCustomer(c.db, outletId);
  await checkEnrollment(c.db, customer);
  const lists = await referenceRows(c.db, customer);
  const result = validateCustomer(customer, {
    level: "complete",
    requireNameParts: false,
    lists,
    geography: await resolveGeography(c.db, customer),
  });
  if (!result.ok) invalid(result);
  const reason =
    typeof b.reason === "string" && b.reason.trim()
      ? b.reason.trim()
      : "Customer approved";
  const [enrolment] =
    await c.db`select id from outlet_enrolments where outlet_id=${outletId} and status='pending' and deleted_at is null`;
  if (enrolment)
    await enrolmentCommand(c, "decide", {
      enrolmentId: enrolment.id,
      decision: "approved",
      reason,
    });
  // Retained provisional records may no longer have a pending enrolment row.
  // The approval must clear that marker as well, or the office still sees Waiting.
  await c.db`update outlets set status='active',
    enrolment_status=case when enrolment_status='provisional' then 'approved' else enrolment_status end
    where id=${outletId} and (status<>'active' or enrolment_status='provisional')`;
  await c.db`update customer_profiles set completeness='complete',field_missing=null,updated_by=${c.actor?.subject ?? "system"} where outlet_id=${outletId}`;
  // A decided field enrolment already created the accounting customer (final code) in the
  // enrolment writer; a second interval in the same transaction would overlap it.
  if (!enrolment) await syncAccountingCustomer(c, outletId);
  await c.db`insert into audit_logs(subject,action,entity_type,entity_id,details) values(${c.actor?.subject ?? "system"},'customer.approve','outlets',${outletId},${JSON.stringify({ reason })})`;
  return outletId;
}

/** Reject a field "Add customer" waiting for approval (the old New store approvals' Reject):
 * the pending enrolment is decided `rejected` through the existing enrolment writer (two-person
 * rule kept; the store becomes inactive, no accounting customer is created).
 * @param {any} c @param {string} outletId @param {{reason?:string}} b */
export async function rejectCustomer(c, outletId, b) {
  await requireCapability(c, "outlet.enrol.approve");
  await access(c, "outlets", outletId, "outlet.enrol.approve");
  const reason = optionalReason(b.reason, "Reason for rejecting");
  const [enrolment] =
    await c.db`select id from outlet_enrolments where outlet_id=${outletId} and status='pending' and deleted_at is null`;
  const customer = await readCustomer(c.db, outletId);
  if (customer.customerState !== "prospect")
    rule("Only a customer waiting for approval can be marked Not Approved.");
  if (enrolment) {
    await enrolmentCommand(c, "decide", {
      enrolmentId: enrolment.id,
      decision: "rejected",
      reason,
    });
  } else {
    await c.db`update outlets set status='inactive',enrolment_status='rejected' where id=${outletId}`;
    await syncAccountingCustomer(c, outletId);
  }
  await c.db`insert into audit_logs(subject,action,entity_type,entity_id,details) values(${c.actor?.subject ?? "system"},'customer.reject','outlets',${outletId},${JSON.stringify({ reason })})`;
  return outletId;
}

/** Deactivate the store and its accounting customer together. @param {any} c @param {string} outletId @param {{reason?:string}} b */
export async function deactivateCustomer(c, outletId, b) {
  const reason =
    typeof b.reason === "string" && b.reason.trim()
      ? b.reason.trim()
      : "Customer deactivated";
  await outletCommand(c, "deactivate", { outletId, reason });
  await syncAccountingCustomer(c, outletId);
  await c.db`insert into audit_logs(subject,action,entity_type,entity_id,details) values(${c.actor?.subject ?? "system"},'customer.deactivate','outlets',${outletId},${JSON.stringify({ reason })})`;
  return outletId;
}

/** Tolerant customer-code search key, the SQL side applies the same folding to the code.
 * @param {string} text */
export function compactCodeQuery(text) {
  return String(text ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .replace(/o/g, "0");
}

/** GET /api/v1/customers list, current-scope filtered. @param {any} c */
export async function listCustomers(c) {
  const actor = await requireCapability(c, "outlet.read");
  const { unitIds } = await scopeFilterForActor(c.db, actor);
  const q = c.url.searchParams;
  const text = (q.get("q") ?? "").trim().slice(0, 100);
  // EDGE-006/WEB-041: a code matches anywhere in it, ignoring case, spaces and dashes, letter O
  // read as zero ("smp c-OO69" finds SMP-C0069). Only [a-z0-9] survive, so it is LIKE-safe.
  const codeQ = compactCodeQuery(text);
  // SP-0175: names are tolerant too: case, spaces, hyphens and one typo per longer word
  // ("Aling Nina" finds "Aling Nena", "alingnena" and "sari sari 1" find "Sari-sari 1").
  const words = searchWordPatterns(text);
  const nameQ = compactName(text, true);
  const limit = Math.min(200, Math.max(1, Number(q.get("limit")) || 50));
  const after = q.get("cursor") ?? "";
  // Page-number lists (office web): `offset` skips rows in code order and the reply carries `total`.
  const offsetRaw = q.get("offset");
  const offset =
    offsetRaw === null ? null : Math.max(0, Math.floor(Number(offsetRaw)) || 0);
  /** @param {string} name */
  const param = (name) => {
    const v = q.get(name);
    return v && v.trim() ? v.trim() : null;
  };
  // SP-0178: "Prospect" = waiting for approval, the same stores as the New customers queue (a phone
  // "Add customer" store is active under a provisional code until approved); "Active" excludes them.
  const status = param("status");
  const dataKind = dataKindFilter(param("dataKind"));
  if (status && !["prospect", "active", "inactive"].includes(status))
    throw new ApiError("invalid_request", 400, "Unknown status.");
  const section = param("section");
  if (
    section &&
    !["approved", "prospects", "drafts", "not_approved"].includes(section)
  )
    throw new ApiError("invalid_request", 400, "Unknown customer section.");
  const completeness = param("completeness");
  // The office approval queue: prospects plus field enrolments still provisional (the phone's
  // "Add customer" store is active with a provisional code so the rep can visit it at once).
  const awaiting = ["true", "1"].includes(param("awaitingApproval") ?? "");
  // SP-0175 "Who added what": the agent who added the store (phone Add customer, a gathered
  // store the office approved, or the office user who created it) and the Manila day.
  const addedBy = param("addedBy");
  if (addedBy && !/^[0-9a-f-]{36}$/i.test(addedBy))
    throw new ApiError("invalid_request", 400, "Unknown person.");
  const addedOn = param("addedOn");
  if (addedOn && !/^\d{4}-\d{2}-\d{2}$/.test(addedOn))
    throw new ApiError("invalid_request", 400, "Choose a valid date.");
  const nationwide = unitIds === null;
  const rows =
    await c.db`with lifecycle as materialized (select * from customer_lifecycle) select x.*,count(*) over() as total_count from (select o.id,o.code,o.name,o.address,o.status,o.enrolment_status,lifecycle.customer_state,o.visit_frequency_days,o.visit_frequency_per_month,o.visit_frequency_period,o.visit_frequency_count,p.approval_requested,p.completeness,p.registered_name,p.field_missing,p.custom_fields,
      lifecycle.customer_state as list_status,
      coalesce((select data_kind from record_data_labels where record_type='outlets' and record_id=o.id),'unmarked') as data_kind,
      count(*) over() as n_all,count(*) filter (where lifecycle.customer_state='prospect') over() as n_prospect,
      count(*) filter (where lifecycle.customer_state='active') over() as n_active,count(*) filter (where lifecycle.customer_state='inactive') over() as n_inactive,count(*) filter (where coalesce(p.completeness,'draft')='draft') over() as n_draft,
      p.sales_org_code,p.distribution_channel_code,p.customer_group1_code,p.customer_group2_code,p.customer_group_code,
      p.sales_office_code,p.municipality_name,p.barangay_name,s.channel as distribution_channel_name,s.subchannel as customer_group1_name,
      s.customer_group2_name,s.customer_group_name,s.territory_id,s.territory_name
    from analytics_store_scope s join outlets o on o.id=s.id join lifecycle on lifecycle.id=o.id left join customer_profiles p on p.outlet_id=o.id and p.deleted_at is null
    where (${nationwide} or s.owner_unit_id::text=any(${c.db.array(unitIds ?? [], "TEXT")}))
      and (${!awaiting} or lifecycle.customer_state='prospect')
      and (${section}::text is null or
        (${section}='approved' and lifecycle.customer_state in ('active','inactive')) or
        (${section}='prospects' and lifecycle.customer_state='prospect') or
        (${section}='drafts' and lifecycle.customer_state='draft') or
        (${section}='not_approved' and lifecycle.customer_state='not_approved'))
      and (${completeness}::text is null or coalesce(p.completeness,'draft')=${completeness})
      and (${dataKind}::text is null or coalesce((select data_kind from record_data_labels where record_type='outlets' and record_id=o.id),'unmarked')=${dataKind})
      and (${addedBy}::uuid is null or exists(select 1 from outlet_enrolments e where e.outlet_id=o.id and e.deleted_at is null and e.proposed_by_profile_id=${addedBy}::uuid)
        or exists(select 1 from census_reviews r join census_captures cc on cc.id=r.capture_id where r.outlet_id=o.id and r.decision='accept' and cc.actor_profile_id=${addedBy}::uuid)
        or exists(select 1 from profiles pr where pr.id=${addedBy}::uuid and o.created_by in (pr.user_id::text,pr.auth_subject)))
      and (${addedOn}::date is null or (coalesce((select min(e.proposed_at) from outlet_enrolments e where e.outlet_id=o.id and e.deleted_at is null),
        (select min(cc.captured_at) from census_reviews r join census_captures cc on cc.id=r.capture_id where r.outlet_id=o.id and r.decision='accept'),
        o.created_at) at time zone 'Asia/Manila')::date=${addedOn}::date)
      and (${param("salesOrgCode")}::text is null or p.sales_org_code=${param("salesOrgCode")})
      and (${param("distributionChannelCode")}::text is null or p.distribution_channel_code=${param("distributionChannelCode")})
      and (${param("customerGroup1Code")}::text is null or p.customer_group1_code=${param("customerGroup1Code")})
      and (${param("customerGroupCode")}::text is null or p.customer_group_code=${param("customerGroupCode")})
      and (${param("salesOfficeCode")}::text is null or p.sales_office_code=${param("salesOfficeCode")})
      and (${param("customerGroup2Code")}::text is null or p.customer_group2_code=${param("customerGroup2Code")})
      and (${text === ""} or o.name ilike ${"%" + text.replace(/[%_\\]/g, "\\$&") + "%"} or (${codeQ !== ""} and translate(regexp_replace(lower(o.code),'[^a-z0-9]','','g'),'o','0') like ${"%" + codeQ + "%"}) or p.registered_name ilike ${"%" + text.replace(/[%_\\]/g, "\\$&") + "%"}
        or (${nameQ !== ""} and regexp_replace(lower(o.name),'[^a-z0-9]+','','g') like ${"%" + nameQ + "%"})
        or (${words.length > 0} and not exists (select 1 from unnest(${c.db.array(words.length ? words : [""], "TEXT")}::text[]) w(re)
          where regexp_replace(lower(o.name),'[^a-z0-9]+','','g') !~ w.re and regexp_replace(lower(coalesce(p.registered_name,'')),'[^a-z0-9]+','','g') !~ w.re)))
    ) x
    where (${status}::text is null or x.list_status=${status})
      and (${offset !== null} or x.code > ${after})
    order by x.code limit ${limit + 1} offset ${offset ?? 0}`;
  // WEB-040: chip counts for the current search/filters, whatever status is chosen.
  /** @type {Record<string,number>|null} */ let statusCounts = null;
  if (offset !== null) {
    const any =
      rows[0] ??
      (status || completeness || dataKind || offset > 0
        ? (
            await c.db`with lifecycle as materialized (select * from customer_lifecycle) select count(*) as n_all,count(*) filter (where lifecycle.customer_state='prospect') as n_prospect,count(*) filter (where lifecycle.customer_state='active') as n_active,count(*) filter (where lifecycle.customer_state='inactive') as n_inactive,count(*) filter (where coalesce(p.completeness,'draft')='draft') as n_draft from analytics_store_scope s join outlets o on o.id=s.id join lifecycle on lifecycle.id=o.id left join customer_profiles p on p.outlet_id=o.id and p.deleted_at is null
              where (${nationwide} or s.owner_unit_id::text=any(${c.db.array(unitIds ?? [], "TEXT")}))
                and (${!awaiting} or lifecycle.customer_state='prospect')
      and (${section}::text is null or
        (${section}='approved' and lifecycle.customer_state in ('active','inactive')) or
        (${section}='prospects' and lifecycle.customer_state='prospect') or
        (${section}='drafts' and lifecycle.customer_state='draft') or
        (${section}='not_approved' and lifecycle.customer_state='not_approved'))
                and (${completeness}::text is null or coalesce(p.completeness,'draft')=${completeness})
      and (${dataKind}::text is null or coalesce((select data_kind from record_data_labels where record_type='outlets' and record_id=o.id),'unmarked')=${dataKind})
                and (${addedBy}::uuid is null or exists(select 1 from outlet_enrolments e where e.outlet_id=o.id and e.deleted_at is null and e.proposed_by_profile_id=${addedBy}::uuid)
                  or exists(select 1 from census_reviews r join census_captures cc on cc.id=r.capture_id where r.outlet_id=o.id and r.decision='accept' and cc.actor_profile_id=${addedBy}::uuid)
                  or exists(select 1 from profiles pr where pr.id=${addedBy}::uuid and o.created_by in (pr.user_id::text,pr.auth_subject)))
                and (${addedOn}::date is null or (coalesce((select min(e.proposed_at) from outlet_enrolments e where e.outlet_id=o.id and e.deleted_at is null),
                  (select min(cc.captured_at) from census_reviews r join census_captures cc on cc.id=r.capture_id where r.outlet_id=o.id and r.decision='accept'),
                  o.created_at) at time zone 'Asia/Manila')::date=${addedOn}::date)
                and (${param("salesOrgCode")}::text is null or p.sales_org_code=${param("salesOrgCode")})
                and (${param("distributionChannelCode")}::text is null or p.distribution_channel_code=${param("distributionChannelCode")})
                and (${param("customerGroup1Code")}::text is null or p.customer_group1_code=${param("customerGroup1Code")})
                and (${param("customerGroupCode")}::text is null or p.customer_group_code=${param("customerGroupCode")})
                and (${param("salesOfficeCode")}::text is null or p.sales_office_code=${param("salesOfficeCode")})
                and (${param("customerGroup2Code")}::text is null or p.customer_group2_code=${param("customerGroup2Code")})
                and (${text === ""} or o.name ilike ${"%" + text.replace(/[%_\\]/g, "\\$&") + "%"} or (${codeQ !== ""} and translate(regexp_replace(lower(o.code),'[^a-z0-9]','','g'),'o','0') like ${"%" + codeQ + "%"}) or p.registered_name ilike ${"%" + text.replace(/[%_\\]/g, "\\$&") + "%"}
        or (${nameQ !== ""} and regexp_replace(lower(o.name),'[^a-z0-9]+','','g') like ${"%" + nameQ + "%"})
        or (${words.length > 0} and not exists (select 1 from unnest(${c.db.array(words.length ? words : [""], "TEXT")}::text[]) w(re)
          where regexp_replace(lower(o.name),'[^a-z0-9]+','','g') !~ w.re and regexp_replace(lower(coalesce(p.registered_name,'')),'[^a-z0-9]+','','g') !~ w.re)))`
          )[0]
        : null);
    statusCounts = {
      all: Number(any?.n_all ?? 0),
      prospect: Number(any?.n_prospect ?? 0),
      active: Number(any?.n_active ?? 0),
      inactive: Number(any?.n_inactive ?? 0),
      draft: Number(any?.n_draft ?? 0),
    };
  }
  const pageIds = rows.slice(0, limit).map((/** @type {any} */ r) => r.id);
  const addedRows = pageIds.length
    ? await c.db`select o.id,coalesce(en.pid,cap.pid,cr.id) as pid,coalesce(en_p.name,cap_p.name,cr.name) as name,coalesce(en.at,cap.at,o.created_at) as at
      from outlets o
      left join lateral(select e.proposed_by_profile_id pid,e.proposed_at at from outlet_enrolments e where e.outlet_id=o.id and e.deleted_at is null order by e.proposed_at limit 1) en on true
      left join profiles en_p on en_p.id=en.pid
      left join lateral(select cc.actor_profile_id pid,cc.captured_at at from census_reviews r join census_captures cc on cc.id=r.capture_id where r.outlet_id=o.id and r.decision='accept' order by cc.captured_at limit 1) cap on true
      left join profiles cap_p on cap_p.id=cap.pid
      left join lateral(select pr.id,pr.name from profiles pr where o.created_by in (pr.user_id::text,pr.auth_subject) order by pr.id limit 1) cr on true
      where o.id in ${c.db(pageIds)}`
    : [];
  const responsibilityRows = pageIds.length
    ? await c.db`select s.id,u.name as branch,
    (select string_agg(distinct pr.name, ', ' order by pr.name) from outlet_assignments a
      join profiles pr on pr.id in (
        select sp.profile_id from territory_salespeople sp where sp.territory_id=a.territory_id and sp.deleted_at is null and sp.effective_from<=now() and (sp.effective_to is null or sp.effective_to>now())
        union select rp.profile_id from route_salespeople rp where rp.route_id=a.route_id and rp.deleted_at is null and rp.effective_from<=now() and (rp.effective_to is null or rp.effective_to>now())
      ) and pr.deleted_at is null
      where a.outlet_id=s.id and a.deleted_at is null and a.effective_from<=now() and (a.effective_to is null or a.effective_to>now())) as responsible
    from analytics_store_scope s left join org_units u on u.id=s.owner_unit_id where s.id in ${c.db(pageIds)}`
    : [];
  const responsibility = new Map(
    responsibilityRows.map((/** @type {any} */ r) => [r.id, r]),
  );
  const addedById = new Map(addedRows.map((/** @type {any} */ r) => [r.id, r]));
  // The agents (and office people) who added stores in this scope, for the "Added by" filter.
  const adders =
    offset === null
      ? null
      : await c.db`select distinct pid as id,name from (
          select e.proposed_by_profile_id pid,pr.name from outlet_enrolments e join profiles pr on pr.id=e.proposed_by_profile_id join analytics_store_scope s on s.id=e.outlet_id
            where e.deleted_at is null and (${nationwide} or s.owner_unit_id::text=any(${c.db.array(unitIds ?? [], "TEXT")}))
          union
          select cc.actor_profile_id,pr.name from census_reviews r join census_captures cc on cc.id=r.capture_id join profiles pr on pr.id=cc.actor_profile_id join analytics_store_scope s on s.id=r.outlet_id
            where r.decision='accept' and (${nationwide} or s.owner_unit_id::text=any(${c.db.array(unitIds ?? [], "TEXT")}))
        ) a order by name limit 200`;
  return {
    ...(adders
      ? {
          adders: adders.map((/** @type {any} */ a) => ({
            id: a.id,
            name: a.name,
          })),
        }
      : {}),
    rows: rows.slice(0, limit).map((/** @type {any} */ r) => ({
      id: r.id,
      dataKind: r.data_kind,
      code: r.code,
      customerName: r.name,
      visitFrequencyDays: r.visit_frequency_days ?? null,
      visitFrequencyPerMonth: r.visit_frequency_per_month ?? null,
      visitFrequencyPeriod: r.visit_frequency_period ?? null,
      visitFrequencyCount: r.visit_frequency_count ?? null,
      visitFrequency: visitFrequencyLabel(
        r.visit_frequency_days,
        r.visit_frequency_per_month,
        r.visit_frequency_period,
        r.visit_frequency_count,
      ),
      addedById: addedById.get(r.id)?.pid ?? null,
      addedByName: addedById.get(r.id)?.name ?? null,
      branchName: responsibility.get(r.id)?.branch ?? null,
      responsibleNames: responsibility.get(r.id)?.responsible ?? null,
      addedAt: addedById.get(r.id)?.at
        ? new Date(addedById.get(r.id).at).getTime()
        : null,
      registeredName: r.registered_name ?? null,
      customerAddress: r.address ?? null,
      status: r.status,
      enrolmentStatus: r.enrolment_status ?? null,
      customerState: r.customer_state,
      approvalRequested: r.approval_requested !== false,
      completeness: r.completeness ?? "draft",
      fieldMissing: currentFieldMissing(r.field_missing),
      customFields: asJsonValue(r.custom_fields) ?? {},
      salesOrgCode: r.sales_org_code ?? null,
      salesOfficeCode: r.sales_office_code ?? null,
      distributionChannelCode: r.distribution_channel_code ?? null,
      distributionChannelName: r.distribution_channel_code
        ? r.distribution_channel_name
        : null,
      customerGroup1Code: r.customer_group1_code ?? null,
      customerGroup1Name: r.customer_group1_code
        ? r.customer_group1_name
        : null,
      customerGroup2Code: r.customer_group2_code ?? null,
      customerGroup2Name: r.customer_group2_name ?? null,
      customerGroupCode: r.customer_group_code ?? null,
      customerGroupName: r.customer_group_name ?? null,
      municipalityName: r.municipality_name ?? null,
      barangayName: r.barangay_name ?? null,
      territoryId: r.territory_id ?? null,
      territoryName: r.territory_name ?? null,
    })),
    nextCursor: rows.length > limit ? rows[limit - 1].code : null,
    ...(offset === null
      ? {}
      : { total: rows.length ? Number(rows[0].total_count) : 0, statusCounts }),
  };
}

/** The field list for web forms and upload templates. */
export function fieldList() {
  return FIELDS.map((f) => ({
    key: f.key,
    label: f.label,
    section: f.section,
    required: f.required,
    kind: f.kind,
    list: f.list ?? null,
    shipTo: f.shipTo === true,
    adp: f.adp === true,
    max: f.max ?? null,
  }));
}

/** Mobile bootstrap/sync summary per store (SP-0170, ADDITIVE): `channel` is the Distribution
 * Channel name (the old display key, now from the client's data) and `customerMaster` carries the
 * client's classification. Price keys (`channelKey`) are untouched.
 * @param {any} db @param {string[]} ids
 * @returns {Promise<Map<string, {channel:string|null, customerState:string, customerMaster:Record<string, string|null>}>>} */
export async function customerMasterSummaries(db, ids) {
  /** @type {Map<string, any>} */ const out = new Map();
  if (!ids.length) return out;
  const rows =
    await db`select s.id,s.channel,s.subchannel,lifecycle.customer_state,s.sales_org_code,s.distribution_channel_code,s.customer_group1_code,
      s.customer_group2_code,s.customer_group2_name,s.customer_group_code,s.customer_group_name,p.completeness,
      p.outlet_id profile_id,p.region_code,p.province_code,p.municipality_code,p.barangay_code,p.house_no,p.street1,p.street2,p.floor,p.room_stall_no,p.postal_code
      from analytics_store_scope s join customer_lifecycle lifecycle on lifecycle.id=s.id left join customer_profiles p on p.outlet_id=s.id and p.deleted_at is null
      where s.id in ${db(ids)}`;
  for (const r of rows)
    out.set(r.id, {
      customerState: r.customer_state,
      channel: r.distribution_channel_code ? r.channel : null,
      customerMaster: {
        salesOrgCode: r.sales_org_code ?? null,
        distributionChannelCode: r.distribution_channel_code ?? null,
        distributionChannelName: r.distribution_channel_code ? r.channel : null,
        customerGroup1Code: r.customer_group1_code ?? null,
        customerGroup1Name: r.customer_group1_code ? r.subchannel : null,
        customerGroup2Code: r.customer_group2_code ?? null,
        customerGroup2Name: r.customer_group2_name ?? null,
        customerGroupCode: r.customer_group_code ?? null,
        customerGroupName: r.customer_group_name ?? null,
        completeness: r.completeness ?? null,
      },
      // SP-0220: the structured address, so Edit customer opens with the same fields as Add customer.
      ...(r.profile_id
        ? {
            addressParts: {
              regionCode: r.region_code ?? null,
              provinceCode: r.province_code ?? null,
              municipalityCode: r.municipality_code ?? null,
              barangayCode: r.barangay_code ?? null,
              houseNo: r.house_no ?? null,
              street1: r.street1 ?? null,
              street2: r.street2 ?? null,
              floor: r.floor ?? null,
              roomStallNo: r.room_stall_no ?? null,
              postalCode: r.postal_code ?? null,
            },
          }
        : {}),
    });
  return out;
}
