import { requireCapability } from "../../core/capabilities.js";
import { installConditionUploadRoutes } from "./condition-upload.js";
import { recordChange } from "../../core/sync.js";
import { canonicalJson } from "../../core/util.js";
import { access } from "../org/readers.js";
import { audit, command, notify } from "./service.js";
import { baseQuantity, resolvePrice } from "./pricing.js";
import {
  PRICE_HIERARCHY,
  COMBINATION_LABELS,
  priceHierarchy,
} from "./price-hierarchy.js";
import {
  authorizeConditions,
  nationalPriceScope,
  officeConditions,
  validatePriceListAssignment,
} from "./condition-authority.js";
import {
  ORGANIZATION,
  MAX_CENTAVOS,
  choice,
  fail,
  instant,
  integer,
  text,
  uuid,
} from "./validation.js";

/** @param {any} r */
export const conditionView = (r) => ({
  id: r.id,
  vatBasis: r.vat_basis,
  salesOrgCode: r.sales_org_code,
  distributionChannelCode: r.distribution_channel_code,
  combination: r.combination,
  outletId: r.outlet_id,
  customerName: r.customer_name,
  customerCode: r.customer_code,
  priceListCode: r.price_list_code,
  plantCode: r.plant_code,
  productId: r.product_id,
  productCode: r.product_code,
  productName: r.product_name,
  uom: r.uom,
  unitPriceCentavos: Number(r.unit_price_minor),
  currency: r.currency,
  source: r.source,
  effectiveFrom: +new Date(r.effective_from),
  effectiveTo: r.effective_to ? +new Date(r.effective_to) : null,
});
/** Read-only office roles can inspect nationwide masters, never an area-scoped price dump. @param {any} c */
async function read(c) {
  await requireCapability(c, "report.read");
  await nationalPriceScope(c, [
    "admin",
    "operations",
    "manager",
    "approver",
    "analyst",
    "viewer",
  ]);
}
/** @param {any} c @param {string} action @param {any} row */
async function changed(c, action, row) {
  await audit(
    c,
    `price_condition.${action}`,
    row.id,
    canonicalJson(conditionView(row)),
    "price_condition",
  );
  await recordChange(c.db, {
    entity: "price_condition",
    entityId: row.id,
    scopeKey: "catalog",
  });
}
/** @param {any} c @param {any} b */
async function validate(c, b) {
  const combination = choice(
    b.combination,
    PRICE_HIERARCHY.order,
    "Price combination",
  );
  const vat = choice(b.vatBasis, ["inclusive", "exclusive"], "VAT basis");
  const org = text(b.salesOrgCode, "Sales organization", 20),
    channel = text(b.distributionChannelCode, "Distribution channel", 20);
  const plant = combination === "plant" ? text(b.plantCode, "Plant", 20) : null;
  for (const [list, code, parent] of [
    ["sales_organization", org, ""],
    ["distribution_channel", channel, org],
    ...(combination === "plant"
      ? [["delivering_plant", text(b.plantCode, "Plant", 20), org]]
      : []),
  ]) {
    const [ref] =
      await c.db`select 1 from customer_reference_values where list=${list} and code=${code} and sales_org_code=${parent} and active`;
    if (!ref)
      fail(
        `Choose an approved ${list.replaceAll("_", " ")} for this sales organization`,
      );
  }
  const outlet =
    combination === "customer" ? uuid(b.outletId, "Customer") : null;
  if (outlet) {
    const [o] =
      await c.db`select o.id from outlets o join customer_profiles p on p.outlet_id=o.id
      where o.id=${outlet} and o.organization_id=${ORGANIZATION} and o.deleted_at is null and p.deleted_at is null
      and p.sales_org_code=${org} and p.distribution_channel_code=${channel}`;
    if (!o)
      fail(
        "Customer must belong to this sales organization and distribution channel",
      );
  }
  const list =
    combination === "price_list"
      ? await validatePriceListAssignment(c, b.priceListCode)
      : null;
  if (combination === "price_list" && !list) fail("Choose a price list");
  if (
    (combination !== "customer" && b.outletId) ||
    (combination !== "price_list" && b.priceListCode) ||
    (combination !== "plant" && b.plantCode)
  )
    fail("Only fill the key belonging to this price combination");
  const [product] = b.productId
    ? await c.db`select * from products where id=${uuid(b.productId, "Material")} and active and deleted_at is null and (organization_id=${ORGANIZATION} or organization_id is null)`
    : await c.db`select * from products where code=${text(b.productCode, "Material code", 100)} and active and deleted_at is null and (organization_id=${ORGANIZATION} or organization_id is null)`;
  if (!product) fail("Choose an active material");
  const from = instant(b.effectiveFrom),
    to = b.effectiveTo == null ? null : instant(b.effectiveTo);
  if (to && to <= from) fail("End date must follow the start date");
  const uom = text(b.uom, "Selling unit", 32);
  await baseQuantity(c.db, product, uom, 1, +from);
  const price = integer(b.unitPriceCentavos, "Unit price", MAX_CENTAVOS);
  const source = choice(b.source ?? "office", ["office", "sample"], "Source");
  return {
    combination,
    vat,
    org,
    channel,
    outlet,
    list,
    plant,
    product: product.id,
    uom,
    price,
    source,
    from,
    to,
  };
}
/** Serialized, append-only price changes; old rows can only be shortened. @param {any} c @param {any} b */
async function save(c, b) {
  const v = await validate(c, b);
  if (b.replaceId) {
    const [old] =
      await c.db`select * from price_conditions where id=${uuid(b.replaceId)} and organization_id=${ORGANIZATION} and deleted_at is null for update`;
    if (!old) fail("Price condition not found");
    if (
      old.combination !== v.combination ||
      old.vat_basis !== v.vat ||
      old.sales_org_code !== v.org ||
      old.distribution_channel_code !== v.channel ||
      old.outlet_id !== v.outlet ||
      old.price_list_code !== v.list ||
      old.plant_code !== v.plant ||
      old.product_id !== v.product ||
      old.uom !== v.uom ||
      old.source !== v.source
    )
      fail(
        "A replacement must keep the same material, unit, VAT basis and price keys",
      );
    if (
      v.from <= new Date(old.effective_from) ||
      (old.effective_to && v.from >= new Date(old.effective_to))
    )
      fail("Replace within the old price period, after its start");
    if (old.effective_to && (!v.to || v.to > new Date(old.effective_to)))
      fail("Keep the replacement within the old end date");
    const [ended] =
      await c.db`update price_conditions set effective_to=${v.from},updated_by=${c.actor.subject} where id=${old.id} returning *`;
    await changed(c, "replaced", ended);
  }
  const overlap =
    await c.db`select id from price_conditions where organization_id=${ORGANIZATION} and vat_basis=${v.vat}
    and sales_org_code=${v.org} and distribution_channel_code=${v.channel} and combination=${v.combination}
    and outlet_id is not distinct from ${v.outlet}::uuid and price_list_code is not distinct from ${v.list} and plant_code is not distinct from ${v.plant}
    and product_id=${v.product} and uom=${v.uom} and deleted_at is null
    and effective_from<coalesce(${v.to},'infinity'::timestamptz) and (effective_to is null or effective_to>${v.from})`;
  if (overlap.length)
    fail(
      "This price key already covers that period; use Replace with a later start date",
    );
  const [row] =
    await c.db`insert into price_conditions(organization_id,vat_basis,sales_org_code,distribution_channel_code,combination,outlet_id,price_list_code,plant_code,product_id,uom,unit_price_minor,currency,source,effective_from,effective_to,created_by,updated_by)
    values(${ORGANIZATION},${v.vat},${v.org},${v.channel},${v.combination},${v.outlet},${v.list},${v.plant},${v.product},${v.uom},${v.price},'PHP',${v.source},${v.from},${v.to},${c.actor.subject},${c.actor.subject}) returning *`;
  await changed(c, "created", row);
  return conditionView(row);
}
/** @param {any} router */
export function installConditionRoutes(router) {
  installConditionUploadRoutes(router, save);
  router.get("/api/v1/pricing/conditions", async (/** @type {any} */ c) => {
    await read(c);
    const p = c.url.searchParams;
    const vat = p.get("vatBasis"),
      combination = p.get("combination"),
      org = p.get("salesOrgCode"),
      channel = p.get("distributionChannelCode"),
      product = p.get("productId");
    const at = p.get("at") ? instant(p.get("at")) : null,
      cursor = p.get("cursor") ? uuid(p.get("cursor")) : null;
    const rows =
      await c.db`select pc.*,p.code as product_code,p.name as product_name,o.name as customer_name,o.code as customer_code
      from price_conditions pc join products p on p.id=pc.product_id left join outlets o on o.id=pc.outlet_id
      where pc.organization_id=${ORGANIZATION} and pc.deleted_at is null
      and (${vat}::text is null or pc.vat_basis=${vat}) and (${combination}::text is null or pc.combination=${combination})
      and (${org}::text is null or pc.sales_org_code=${org}) and (${channel}::text is null or pc.distribution_channel_code=${channel})
      and (${product}::text is null or pc.product_id::text=${product}) and (${cursor}::uuid is null or pc.id>${cursor}::uuid)
      and (${at}::timestamptz is null or (pc.effective_from<=${at} and (pc.effective_to is null or pc.effective_to>${at}))) order by pc.id limit 101`;
    let canEdit = true;
    try {
      await authorizeConditions(c);
      officeConditions(c);
    } catch {
      canEdit = false;
    }
    return {
      rows: rows.slice(0, 100).map(conditionView),
      next: rows.length > 100 ? rows[99].id : null,
      config: PRICE_HIERARCHY,
      combinations: COMBINATION_LABELS,
      canEdit,
    };
  });
  router.get(
    "/api/v1/pricing/conditions/check",
    async (/** @type {any} */ c) => {
      await read(c);
      const p = c.url.searchParams,
        outletId = uuid(p.get("outletId"), "Customer");
      await access(c, "outlets", outletId, "outlet.read");
      const [o] =
        await c.db`select code,channel from outlets where id=${outletId} and organization_id=${ORGANIZATION} and deleted_at is null`;
      if (!o) fail("Customer not found");
      const [product] =
        await c.db`select * from products where id=${uuid(p.get("productId"), "Material")} and active and deleted_at is null and (organization_id=${ORGANIZATION} or organization_id is null)`;
      if (!product) fail("Material not found");
      const at = p.get("at") ? +instant(p.get("at")) : c.now;
      // Legacy stores can have a different accounting code; follow the dated link,
      // exactly as the order/Field callers do, never infer equivalence from outlet.code.
      const links =
        await c.db`select cu.code from outlet_customer_links l join customers cu on cu.id=l.customer_id
        where l.outlet_id=${outletId} and l.deleted_at is null and cu.deleted_at is null
        and l.effective_from<=${new Date(at)} and (l.effective_to is null or l.effective_to>${new Date(at)}) limit 2`;
      const q = {
        organizationId: ORGANIZATION,
        outletId,
        productId: product.id,
        uom: text(p.get("uom"), "Selling unit", 32),
        at,
        channelKey: o.channel,
        customerCode: links.length === 1 ? links[0].code : null,
      };
      await baseQuantity(c.db, product, q.uom, 1, q.at);
      return {
        ...(await priceHierarchy(c.db, q)),
        applied: await resolvePrice(c.db, q),
      };
    },
  );
  router.get(
    "/api/v1/pricing/conditions/options",
    async (/** @type {any} */ c) => {
      await read(c);
      const p = c.url.searchParams,
        kind = choice(p.get("kind"), ["customer", "product"], "Choice"),
        search = (p.get("q") ?? "").slice(0, 100),
        cursor = p.get("cursor") ?? "";
      const rows =
        kind === "customer"
          ? await c.db`select id,code,name from outlets where organization_id=${ORGANIZATION} and deleted_at is null and code>${cursor}
      and strpos(lower(code||' '||name),lower(${search}))>0 order by code limit 51`
          : await c.db`select id,code,name,uom,vat_exempt as "vatExempt" from products where (organization_id=${ORGANIZATION} or organization_id is null) and active and deleted_at is null and code>${cursor}
      and strpos(lower(code||' '||name),lower(${search}))>0 order by code limit 51`;
      return {
        rows: rows.slice(0, 50),
        next: rows.length > 50 ? rows[49].code : null,
      };
    },
  );
  router.get(
    "/api/v1/pricing/conditions/customer",
    async (/** @type {any} */ c) => {
      const id = uuid(c.url.searchParams.get("outletId"));
      await access(c, "outlets", id, "outlet.read");
      const [p] =
        await c.db`select price_list_code from customer_profiles where outlet_id=${id} and deleted_at is null`;
      let canEdit = true;
      try {
        await authorizeConditions(c);
        officeConditions(c);
      } catch {
        canEdit = false;
      }
      return { priceListCode: p?.price_list_code ?? null, canEdit };
    },
  );
  router.get(
    "/api/v1/pricing/conditions/vat-exempt",
    async (/** @type {any} */ c) => {
      await read(c);
      const cursor = c.url.searchParams.get("cursor") ?? "";
      const rows =
        await c.db`select id,code,name from products where (organization_id=${ORGANIZATION} or organization_id is null)
        and deleted_at is null and vat_exempt and code>${cursor} order by code limit 101`;
      let canEdit = true;
      try {
        await authorizeConditions(c);
      } catch {
        canEdit = false;
      }
      return {
        rows: rows.slice(0, 100),
        next: rows.length > 100 ? rows[99].code : null,
        canEdit,
      };
    },
  );
  // Tax master, not a price: the national price authority maintains it even when SAP owns prices.
  router.post(
    "/api/v1/pricing/conditions/vat-exempt",
    async (/** @type {any} */ c) => {
      const b = { ...c.body };
      b.idempotencyKey ??=
        c.req.headers.get("idempotency-key") ?? crypto.randomUUID();
      const result = await command(
        c,
        "condition.vat_exempt",
        b,
        authorizeConditions,
        async (cc) => {
          if (typeof b.vatExempt !== "boolean")
            fail("Choose whether the material is VAT exempt");
          await cc.db`select pg_advisory_xact_lock(hashtextextended('orders:pricing',0))`;
          const [old] =
            await cc.db`select id,vat_exempt from products where id=${uuid(b.productId, "Material")}
            and deleted_at is null and (organization_id=${ORGANIZATION} or organization_id is null) for update`;
          if (!old) fail("Choose a material");
          if (old.vat_exempt !== b.vatExempt) {
            await cc.db`update products set vat_exempt=${b.vatExempt},updated_at=now() where id=${old.id}`;
            await audit(
              cc,
              "product.vat_exempt",
              old.id,
              canonicalJson({ before: old.vat_exempt, after: b.vatExempt }),
              "product",
            );
            await recordChange(cc.db, {
              entity: "product",
              entityId: old.id,
              scopeKey: "catalog",
            });
          }
          return { ok: true, productId: old.id, vatExempt: b.vatExempt };
        },
      );
      await notify(c);
      return result;
    },
  );
  for (const action of ["create", "replace", "end", "import", "assign"])
    router.post(
      `/api/v1/pricing/conditions/${action}`,
      async (/** @type {any} */ c) => {
        const b = { ...c.body };
        b.idempotencyKey ??=
          c.req.headers.get("idempotency-key") ?? crypto.randomUUID();
        const result = await command(
          c,
          `condition.${action}`,
          b,
          authorizeConditions,
          async (cc) => {
            officeConditions(cc);
            await cc.db`select pg_advisory_xact_lock(hashtextextended('orders:pricing',0))`;
            if (action === "assign") {
              const id = uuid(b.outletId),
                code = await validatePriceListAssignment(cc, b.priceListCode);
              await access(cc, "outlets", id, "outlet.read");
              const [old] =
                await cc.db`select price_list_code from customer_profiles where outlet_id=${id} and deleted_at is null for update`;
              if (!old) fail("Complete the customer profile first");
              await cc.db`update customer_profiles set price_list_code=${code},updated_by=${cc.actor.subject} where outlet_id=${id}`;
              await audit(
                cc,
                "customer.price_list",
                id,
                canonicalJson({ before: old.price_list_code, after: code }),
                "outlet",
              );
              await recordChange(cc.db, {
                entity: "outlet",
                entityId: id,
                scopeKey: "catalog",
              });
              return { ok: true, priceListCode: code };
            }
            if (action === "end") {
              const id = uuid(b.id),
                to = instant(b.effectiveTo);
              const [old] =
                await cc.db`select * from price_conditions where id=${id} and organization_id=${ORGANIZATION} and deleted_at is null for update`;
              if (!old) fail("Price condition not found");
              if (
                to <= new Date(old.effective_from) ||
                (old.effective_to && to > new Date(old.effective_to))
              )
                fail("Only shorten the price period after its start");
              const [row] =
                await cc.db`update price_conditions set effective_to=${to},updated_by=${cc.actor.subject} where id=${id} returning *`;
              await changed(cc, "ended", row);
              return { ok: true, row: conditionView(row) };
            }
            if (action === "import") {
              if (
                !Array.isArray(b.rows) ||
                !b.rows.length ||
                b.rows.length > 100
              )
                fail("Import 1–100 conditions at a time");
              const rows = [];
              for (const row of b.rows) rows.push(await save(cc, row));
              return { ok: true, rows };
            }
            if (action === "replace" && !b.replaceId)
              fail("Choose the price to replace");
            if (action === "create" && b.replaceId)
              fail("Use Replace to retain price history");
            return { ok: true, row: await save(cc, b) };
          },
        );
        await notify(c);
        return result;
      },
    );
}
