// SP-0403: office-owned business choices. Workflow/fiscal enums are not editable.
import { requireNationalScope } from "../../core/capabilities.js";
import { required, rule, uuid } from "../org/model.js";
import { catalogCommand } from "../org/catalog.js";
import { createPosition } from "../org/positions.js";
import { logReferenceChange } from "./reference-log.js";

const CUSTOMER_LISTS = [
  { key: "sales_organization", name: "Sales organizations" },
  { key: "sales_office", name: "Sales offices", parents: ["salesOrgCode"] },
  {
    key: "distribution_channel",
    name: "Distribution channels",
    parents: ["salesOrgCode"],
  },
  {
    key: "customer_group_1",
    name: "Customer Grp 1",
    parents: ["salesOrgCode", "channelCode"],
  },
  {
    key: "customer_group_2",
    name: "Customer Grp 2",
    parents: ["salesOrgCode", "channelCode", "group1Code"],
  },
  { key: "customer_group", name: "Customer groups on customer forms" },
  { key: "type_of_business", name: "Types of business" },
  { key: "payment_terms", name: "Payment terms" },
  {
    key: "delivering_plant",
    name: "Delivering plants",
    parents: ["salesOrgCode"],
  },
];
export const SELECTION_LISTS = [
  { key: "unit", name: "Units of measure" },
  ...CUSTOMER_LISTS,
  { key: "position", name: "Job titles" },
  { key: "product_category", name: "Product categories" },
  { key: "inventory_reason", name: "Stock and cash reasons" },
  { key: "receipt_reprint", name: "Receipt reprint reasons" },
];
/** @param {any} value */
function listSpec(value) {
  const spec = SELECTION_LISTS.find((s) => s.key === value);
  if (!spec) rule("Choose a selection list.");
  return spec;
}
const VERSION = `to_char(updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
/** @param {any} c */
export async function selectionLists(c) {
  await requireNationalScope(c, ["admin"]);
  const spec = listSpec(c.url.searchParams.get("list") ?? "unit");
  const rows =
    spec.key === "inventory_reason"
      ? await c.db.unsafe(
          `select id,code,label as name,active,category,direction,${VERSION} as "updatedAt" from inventory_reason_codes where organization_id='sunpride' order by category,label,id`,
        )
      : spec.key === "receipt_reprint"
        ? await c.db.unsafe(
            `select id,code,name,active,${VERSION} as "updatedAt" from form_choice_values where list='receipt_reprint' order by name,id`,
          )
        : spec.key === "unit"
          ? await c.db.unsafe(
              `select id,code,name,active,dimension,decimal_places as "decimalPlaces",${VERSION} as "updatedAt" from units_of_measure where organization_id='sunpride' and deleted_at is null order by name,id`,
            )
          : spec.key === "position"
            ? await c.db.unsafe(
                `select id,code,label as name,active,category,${VERSION} as "updatedAt" from positions where organization_id='sunpride' order by label,id`,
              )
            : spec.key === "product_category"
              ? await c.db.unsafe(
                  `select id,code,name,active,${VERSION} as "updatedAt" from product_categories order by name,id`,
                )
              : await c.db.unsafe(
                  `select id,code,name,active,sales_org_code as "salesOrgCode",channel_code as "channelCode",group1_code as "group1Code",${VERSION} as "updatedAt" from customer_reference_values where list=$1 order by sales_org_code,channel_code,group1_code,sort_order,id`,
                  [spec.key],
                );
  return {
    lists: SELECTION_LISTS,
    rows,
    parents:
      await c.db`select list,code,name,sales_org_code as "salesOrgCode",channel_code as "channelCode" from customer_reference_values where list in ('sales_organization','distribution_channel','customer_group_1') and active order by sort_order,code`,
  };
}
/** @param {any} c @param {any} b */
export async function saveSelection(c, b) {
  await requireNationalScope(c, ["admin"]);
  const spec = listSpec(b.list);
  const name = required(
    b.name,
    "Name",
    spec.key === "unit" || spec.key === "product_category" ? 100 : 200,
  );
  if (b.active !== undefined && typeof b.active !== "boolean")
    rule("Choose whether this choice is shown.");
  let before = null;
  if (b.id) {
    uuid(b.id);
    const data = await selectionLists({
      ...c,
      url: new URL(`http://local/?list=${spec.key}`),
    });
    before = data.rows.find((/** @type {any} */ r) => r.id === b.id);
    if (!before) rule("Choice not found.");
    if (b.baseUpdatedAt !== before.updatedAt)
      rule("This choice changed. Open it again before saving.");
  }
  const active = b.active ?? before?.active ?? true;
  let id;
  if (spec.key === "inventory_reason") {
    if (before) {
      await c.db`update inventory_reason_codes set label=${required(name, "Name", 120)},active=${active},updated_at=clock_timestamp() where id=${before.id}`;
      id = before.id;
    } else {
      const usage = String(b.usage ?? "count_variance");
      const cashKinds = [
        "float",
        "drop",
        "pickup",
        "paid_out",
        "paid_in",
        "no_sale",
      ];
      const category = cashKinds.includes(usage) ? "cash" : usage;
      if (category === "cash" && !cashKinds.includes(usage))
        rule("Choose where this cash reason is used.");
      if (
        ![
          "damage",
          "shrink",
          "expiry",
          "found",
          "count_variance",
          "recall",
          "transit_short",
          "customer_return",
          "cash",
        ].includes(category)
      )
        rule("Choose where this reason is used.");
      const direction = [
        "float",
        "paid_in",
        "found",
        "customer_return",
      ].includes(usage)
        ? "in"
        : [
              "drop",
              "pickup",
              "paid_out",
              "damage",
              "shrink",
              "expiry",
              "recall",
              "transit_short",
            ].includes(usage)
          ? "out"
          : "both";
      const code = b.code || `REASON-${crypto.randomUUID().slice(0, 8)}`;
      if (
        typeof code !== "string" ||
        !/^[A-Za-z0-9][A-Za-z0-9_-]{1,39}$/.test(code)
      )
        rule("Use a code with letters, numbers or dashes.");
      if (
        (
          await c.db`select 1 from inventory_reason_codes where organization_id='sunpride' and code=${code}`
        ).length
      )
        rule("That reason already exists. Edit or show it instead.");
      const [row] =
        await c.db`insert into inventory_reason_codes(organization_id,code,label,category,direction,active,cash_kinds) values('sunpride',${code},${required(name, "Name", 120)},${category},${direction},${active},${category === "cash" ? c.db.array([usage], "TEXT") : null}) returning id`;
      id = row.id;
    }
  } else if (spec.key === "receipt_reprint") {
    if (before) {
      await c.db`update form_choice_values set name=${name},active=${active},updated_at=clock_timestamp() where id=${before.id}`;
      id = before.id;
    } else {
      const code = required(b.code || name, "Code", 200);
      if (
        (
          await c.db`select 1 from form_choice_values where list='receipt_reprint' and code=${code}`
        ).length
      )
        rule("That reason already exists. Edit or show it instead.");
      const [row] =
        await c.db`insert into form_choice_values(list,code,name,active) values('receipt_reprint',${code},${name},${active}) returning id`;
      id = row.id;
    }
  } else if (spec.key === "unit") {
    if (
      !before &&
      (
        await c.db`select 1 from units_of_measure where organization_id='sunpride' and (lower(name)=lower(${name}) or code=upper(${b.code || ""}))`
      ).length
    )
      rule("That unit already exists. Edit or show it instead.");
    id = await catalogCommand(c, "saveUom", {
      ...(before
        ? { uomId: before.id }
        : { code: b.code || `UOM_${crypto.randomUUID().slice(0, 8)}` }),
      name,
      active,
      dimension: before?.dimension ?? b.dimension ?? "count",
      decimalPlaces: before?.decimalPlaces ?? b.decimalPlaces ?? 0,
    });
    if (!before && !active)
      await c.db`update units_of_measure set active=false where id=${id}`;
  } else if (spec.key === "position") {
    if (before) {
      await c.db`update positions set label=${name},active=${active},updated_at=clock_timestamp() where id=${before.id}`;
      id = before.id;
    } else {
      id = await createPosition(c, {
        code: b.code || `POSITION_${crypto.randomUUID().slice(0, 8)}`,
        label: name,
        category: "support",
      });
      if (!active) await c.db`update positions set active=false where id=${id}`;
    }
  } else if (spec.key === "product_category") {
    if (before) {
      await c.db`update product_categories set name=${name},active=${active},updated_at=clock_timestamp() where id=${before.id}`;
      id = before.id;
    } else {
      const code = required(b.code || name, "Code", 100);
      if (
        (await c.db`select 1 from product_categories where code=${code}`).length
      )
        rule("That category already exists. Edit it instead.");
      const [row] =
        await c.db`insert into product_categories(code,name,active) values(${code},${name},${active}) returning id`;
      id = row.id;
    }
  } else {
    const parents = /** @type {Record<string,string>} */ ({});
    for (const key of ["salesOrgCode", "channelCode", "group1Code"])
      parents[key] = before?.[key] ?? b[key] ?? "";
    const requiredParents =
      CUSTOMER_LISTS.find((s) => s.key === spec.key)?.parents ?? [];
    for (const [key, list] of [
      ["salesOrgCode", "sales_organization"],
      ["channelCode", "distribution_channel"],
      ["group1Code", "customer_group_1"],
    ]) {
      if (!requiredParents.includes(key)) {
        parents[key] = "";
        continue;
      }
      required(parents[key], "Parent choice", 40);
      const [parent] =
        await c.db`select active from customer_reference_values where list=${list} and code=${parents[key]} and (${key === "salesOrgCode"} or sales_org_code=${parents.salesOrgCode}) and (${key !== "group1Code"} or channel_code=${parents.channelCode})`;
      if (
        !parent ||
        (!parent.active && (!before || (!before.active && active)))
      )
        rule("Choose a shown parent from the list.");
    }
    if (before) {
      await c.db`update customer_reference_values set name=${name},active=${active},updated_by=${c.actor.userId},updated_at=clock_timestamp() where id=${before.id}`;
      // Existing channel editor already treats renaming as a correction, not a re-key.
      if (spec.key === "distribution_channel")
        await c.db`update customer_profiles set distribution_channel_name=${name} where sales_org_code=${parents.salesOrgCode} and distribution_channel_code=${before.code} and deleted_at is null`;
      id = before.id;
    } else {
      const code = required(b.code || name, "Code", 40);
      const [duplicate] =
        await c.db`select id from customer_reference_values where list=${spec.key} and sales_org_code=${parents.salesOrgCode} and channel_code=${parents.channelCode} and group1_code=${parents.group1Code} and code=${code}`;
      if (duplicate) rule("That code already exists. Edit or show it instead.");
      const [row] =
        await c.db`insert into customer_reference_values(list,sales_org_code,channel_code,group1_code,code,name,active,sort_order,source,updated_by) values(${spec.key},${parents.salesOrgCode},${parents.channelCode},${parents.group1Code},${code},${name},${active},coalesce((select max(sort_order)+1 from customer_reference_values where list=${spec.key}),1),'office-setup',${c.actor.userId}) returning id`;
      id = row.id;
    }
  }
  const data = await selectionLists({
    ...c,
    url: new URL(`http://local/?list=${spec.key}`),
  });
  const after = data.rows.find((/** @type {any} */ r) => r.id === id);
  const snapshot = (/** @type {any} */ row) =>
    row ? { code: row.code, name: row.name, active: row.active } : null;
  await logReferenceChange(
    c,
    "selection",
    id,
    `${spec.name} · ${name}`,
    snapshot(before),
    snapshot(after),
    typeof b.reason === "string" && b.reason.trim()
      ? b.reason
      : "Selection list updated",
  );
  return { id };
}
