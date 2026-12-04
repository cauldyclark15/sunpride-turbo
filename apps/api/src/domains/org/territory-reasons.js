import {
  requireCapability,
  requireNationalScope,
} from "../../core/capabilities.js";
import { required, rule, uuid } from "./model.js";
import { logReferenceChange } from "../masters/reference-log.js";

/** @param {any} c */
export async function territoryReasons(c) {
  await requireCapability(c, "territory.manage");
  return {
    rows: await c.db`select id,name,version from territory_change_reasons order by sort_order,name,id`,
  };
}

/** Resolve public office selections inside the org-locked command transaction.
 * Keep the selected name in existing histories, never a live lookup that rewrites old reasons.
 * @param {any} c @param {any} value */
export async function selectedTerritoryReason(c, value) {
  const name = required(value, "Reason", 120);
  const [reason] =
    await c.db`select name from territory_change_reasons where name=${name}`;
  if (!reason)
    rule("Choose a reason from the list. Reload if the choices have changed.");
  return reason.name;
}

/** Only administrators maintain the shared list; no delete operation is exposed.
 * @param {any} c @param {any} b */
export async function saveTerritoryReason(c, b) {
  await requireNationalScope(c, ["admin"]);
  const name = required(b.name, "Reason name", 120);
  const [before] = b.id
    ? await c.db`select id,name,version from territory_change_reasons where id=${uuid(b.id)} for update`
    : [];
  if (b.id && !before) rule("Territory reason not found.");
  if (before && before.version !== b.baseVersion)
    rule("This reason changed. Reload before saving.");
  if (before?.name === name) return { id: before.id };
  const [duplicate] =
    await c.db`select id from territory_change_reasons where lower(name)=lower(${name}) and id<>${before?.id ?? "00000000-0000-0000-0000-000000000000"}`;
  if (duplicate) rule("A territory reason already has that name.");
  const [row] = before
    ? await c.db`update territory_change_reasons set name=${name},version=version+1,updated_by=${c.actor.userId},updated_at=now() where id=${before.id} returning id,name`
    : await c.db`insert into territory_change_reasons(name,sort_order,updated_by) values(${name},coalesce((select max(sort_order)+1 from territory_change_reasons),1),${c.actor.userId}) returning id,name`;
  await logReferenceChange(
    c,
    "territory_reason",
    row.id,
    row.name,
    before ? { name: before.name } : null,
    { name: row.name },
    before ? "Territory reason updated" : "Territory reason added",
  );
  return { id: row.id };
}
