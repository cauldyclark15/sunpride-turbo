import { requireCapability } from "../../core/capabilities.js";
import { invalid } from "../../core/errors.js";
import { publisher } from "./field-updates.js";

/** SP-0273: the Change Logs page. Any signed-in website user reads; the release job (system token) or a super_admin publishes. */
const PRODUCTS = ["website", "field_app"];
const KINDS = ["new", "improved", "fixed"];

/** @param {any} row */
function view(row) {
  return {
    id: row.id,
    product: row.product,
    version: row.version,
    title: row.title,
    summary: row.summary,
    items: row.items,
    published_at: new Date(row.published_at).toISOString(),
  };
}

/** Optional single-line text: absent or null becomes null. @param {unknown} v @param {number} max @param {string} what */
function optionalText(v, max, what) {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string" || v.length > max || /[\x00-\x08\x0b-\x1f]/.test(v))
    throw invalid(`${what} must be text of at most ${max} characters`);
  return v.trim() || null;
}

/** @param {any} b */
export function parseChangeLog(b) {
  if (!b || typeof b !== "object" || Array.isArray(b))
    throw invalid("Send the change log entry as JSON");
  if (!PRODUCTS.includes(b.product))
    throw invalid("product must be website or field_app");
  if (
    typeof b.title !== "string" ||
    !b.title.trim() ||
    b.title.length > 200 ||
    /[\x00-\x1f]/.test(b.title)
  )
    throw invalid("title is required (200 characters at most)");
  const published =
    typeof b.published_at === "string" ? new Date(b.published_at) : null;
  if (!published || Number.isNaN(published.getTime()))
    throw invalid("published_at must be a date and time");
  if (!Array.isArray(b.items) || b.items.length > 100)
    throw invalid("items must be a list of at most 100 entries");
  const items = b.items.map((/** @type {any} */ i) => {
    if (!i || typeof i !== "object" || !KINDS.includes(i.kind))
      throw invalid("Each item kind must be new, improved or fixed");
    if (typeof i.text !== "string" || !i.text.trim() || i.text.length > 1000)
      throw invalid("Each item needs text (1000 characters at most)");
    return { kind: i.kind, text: i.text.trim() };
  });
  return {
    product: b.product,
    version: optionalText(b.version, 100, "version"),
    title: b.title.trim(),
    summary: optionalText(b.summary, 500, "summary"),
    items,
    publishedAt: published,
  };
}

/** @param {any} router */
export function installChangeLogs(router) {
  router.get("/api/v1/change-logs", async (/** @type {any} */ c) => {
    await requireCapability(c, "changelog.read");
    const product = c.url.searchParams.get("product");
    if (product !== null && !PRODUCTS.includes(product))
      throw invalid("product must be website or field_app");
    const rows = product
      ? await c.db`select * from change_log_entries where product=${product} order by published_at desc, created_at desc, id`
      : await c.db`select * from change_log_entries order by published_at desc, created_at desc, id`;
    return { entries: rows.map(view) };
  });
  // Release automation calls this with the system agent token (SP_APP_RELEASE_TOKEN); a super_admin may too.
  router.post("/api/v1/change-logs", async (/** @type {any} */ c) => {
    publisher(c);
    const e = parseChangeLog(c.body);
    const [row] = await c.db`insert into change_log_entries
      (product,version,title,summary,items,published_at)
      values (${e.product},${e.version},${e.title},${e.summary},${JSON.stringify(e.items)}::text::jsonb,${e.publishedAt})
      on conflict (product,title) do update set version=excluded.version, summary=excluded.summary,
        items=excluded.items, published_at=excluded.published_at, updated_at=now()
      returning *`;
    return view(row);
  });
}
