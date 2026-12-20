import { afterAll, beforeAll, expect, test } from "bun:test";
import { startHarness } from "./harness.js";
import { install as installInventory } from "../src/domains/inventory/index.js";
import { install as installVan } from "../src/domains/van/index.js";
import { install as installDecide } from "../src/domains/decide/index.js";
import { install as installTruckweek } from "../src/domains/truckweek/index.js";
import { ensureRoot, identityHooks } from "../src/domains/org/identity.js";
import { sha256Hex } from "../src/core/util.js";

/** @type {Awaited<ReturnType<typeof startHarness>>} */ let h;
/** @type {Array<{userId:string,profileId:string,cookie:string}>} */ const people =
  [];
/** @type {string} */ let unit;
/** @type {string} */ let location;
/** @type {string} */ let piece;
/** @type {string[]} */ let statements = [];
const tracedHandles = new WeakSet();

/** Observe the real handler and its transaction queries without changing their results.
 * @param {any} db @returns {any} */
function traced(db) {
  // Nested domain calls reuse the same handle; count each query only once.
  if (tracedHandles.has(db)) return db;
  const handle = new Proxy(db, {
    apply(target, self, args) {
      const [parts] = args;
      if (Array.isArray(parts) && Object.hasOwn(parts, "raw"))
        statements.push(parts.join("?").replace(/\s+/g, " ").trim());
      return Reflect.apply(target, self, args);
    },
    get(target, key) {
      if (key === "begin" || key === "savepoint")
        return (/** @type {any} */ a, /** @type {any} */ b) => {
          const fn = typeof a === "function" ? a : b;
          const wrapped = (/** @type {any} */ t) => fn(traced(t));
          return typeof a === "function"
            ? target[key](wrapped)
            : target[key](a, wrapped);
        };
      const value = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  tracedHandles.add(handle);
  return handle;
}

/** @param {number} who @param {string} [path] */
async function read(who, path = "/api/v1/decide/inbox") {
  statements = [];
  const start = performance.now();
  const res = await h.fetch(path, { headers: { cookie: people[who].cookie } });
  const body = /** @type {any} */ (await res.json());
  expect(res.status).toBe(200);
  return { body, queries: [...statements], ms: performance.now() - start };
}

/** @param {string} code @param {boolean} [stock] */
async function product(code, stock = false) {
  const [p] =
    await h.db`insert into products(code,name,category,uom,unit_price,active,organization_id,base_uom_id,quantity_scale,tracking_mode,allocation_policy)
    values(${code},${code},'Synthetic','PC',0,true,'sunpride',${piece},1,'none','fefo') returning id`;
  if (stock)
    // Small, explicitly synthetic balances, not a stock posting or live-site evidence.
    await h.db`insert into inventory_balances(product_code,warehouse_code,on_hand,reserved,available,as_of,organization_id,product_id,location_id,physical_base,expired_base,weighted_average_cost_minor)
      values(${code},'INBOX-PERF',10,0,0,now(),'sunpride',${p.id},${location},10,10,250)`;
  return String(p.id);
}

beforeAll(async () => {
  h = await startHarness({
    installers: [
      installInventory,
      installVan,
      installTruckweek,
      installDecide,
      (/** @type {import('../src/core/router.js').Router} */ router) => {
        // Only wrap the two measured HTTP routes; authentication stays real and unmodified.
        for (const path of [
          "/api/v1/decide/inbox",
          "/api/v1/inventory/dispositions",
        ]) {
          const found = router.match("GET", path);
          if (!found || "methodNotAllowed" in found)
            throw new Error("Missing measured route");
          const original = found.route.handler;
          found.route.handler = (c) => original({ ...c, db: traced(c.db) });
        }
      },
    ],
  });
  h.setHooks(identityHooks(h.env));
  unit = await ensureRoot(h.db);
  for (const role of ["approver", "operations", "sales"]) {
    const email = `decide-perf-${role}@example.test`;
    const [u] =
      await h.db`insert into users(email,password_hash) values(${email},'unusable') returning id`;
    const [p] =
      await h.db`insert into profiles(user_id,name,email,role,status,org_unit_id)
      values(${u.id},${`Synthetic ${role}`},${email},${role},'active',${unit}) returning id`;
    await h.db`insert into employee_assignments(profile_id,org_unit_id,role,effective_from,actor_subject,reason)
      values(${p.id},${unit},${role},now()-interval '1 day','TEST','TEST')`;
    const token = `sps_${crypto.randomUUID().replaceAll("-", "")}`;
    await h.db`insert into sessions(user_id,app,token_hash,expires_at)
      values(${u.id},'web',${sha256Hex(token)},now()+interval '1 day')`;
    people.push({
      userId: u.id,
      profileId: p.id,
      cookie: `sp_session=${token}`,
    });
  }
  const [loc] =
    await h.db`insert into inventory_locations(organization_id,org_unit_id,site_code,code,name,type,active,allows_picking,allows_receiving,allows_sale,allows_production)
    values('sunpride',${unit},'TEST','INBOX-PERF','Synthetic depot','warehouse',true,true,true,true,false) returning id`;
  location = loc.id;
  const [uom] =
    await h.db`insert into units_of_measure(organization_id,code,name,dimension,decimal_places,active)
    values('sunpride','PC','Piece','count',0,true) returning id`;
  piece = uom.id;
}, 60000);

afterAll(async () => {
  await h?.close();
});

test("inbox work does not grow with stock that has no approval request; the stock page keeps its full list", async () => {
  const empty = await read(0);
  expect(empty.body.warnings).toEqual([]);
  for (let n = 0; n < 6; n++) await product(`UNREQUESTED-${n}`, true);
  const withStock = await read(0);
  expect(withStock.body.items).toEqual(empty.body.items);
  expect(withStock.body.warnings).toEqual([]);
  console.log(
    JSON.stringify({
      fixture: "six unrequested bad-stock products",
      emptyQueries: empty.queries.length,
      stockedQueries: withStock.queries.length,
      emptyMs: empty.ms,
      stockedMs: withStock.ms,
    }),
  );
  expect(withStock.queries.length).toBe(empty.queries.length);
  expect(
    withStock.queries.some((q) => /from inventory_(lot_)?balances\b/.test(q)),
  ).toBe(false);
  const stockPage = await read(0, "/api/v1/inventory/dispositions");
  expect(stockPage.body.waiting).toHaveLength(6);
  expect(stockPage.body.summary.waitingCount).toBe(6);
});

test("request-only inbox keeps quantity, value, photo and role rules, and excludes other branches", async () => {
  const p = await product("REQUESTED");
  const [d] =
    await h.db`insert into inventory_dispositions(disposition_number,product_id,location_id,from_stock_status,quantity_base,value_minor,decision,note,status,approval_level,threshold_minor,requested_by)
    values('DSP-INBOX',${p},${location},'expired',3,750,'destroy','Synthetic request','requested','supervisor',100000,${people[1].userId}) returning id`;
  const full = await read(0, "/api/v1/inventory/dispositions");
  const request = full.body.requests.find(
    (/** @type {any} */ r) => r.id === d.id,
  );
  const approvedView = await read(0);
  const row = approvedView.body.items.find(
    (/** @type {any} */ r) => r.ref === d.id,
  );
  expect(approvedView.body.warnings).toEqual([]);
  expect(row).toMatchObject({
    kind: "disposition",
    documentNumber: request.number,
    valueCentavos: request.valueCentavos,
    canDecide: false,
    blockedReason: "A photo is needed before this can be approved.",
  });
  expect(row.title).toContain(request.quantity.display);
  expect(row.askedBy).toBe("Synthetic operations");
  expect(approvedView.body.counts.disposition).toBe(1);
  expect(
    (await read(1)).body.items.find((/** @type {any} */ r) => r.ref === d.id)
      .blockedReason,
  ).toContain("You asked for this");
  expect(
    (await read(2)).body.items.find((/** @type {any} */ r) => r.ref === d.id)
      .canDecide,
  ).toBe(false);
  // A reader assigned to the child branch cannot see the root's location.
  const [foreign] =
    await h.db`insert into org_units(organization_id,code,name,type_code,status,parent_id,effective_from)
    values('sunpride','OTHER','Other branch','REGION','active',${unit},now()-interval '1 day') returning id`;
  // A sibling reader cannot see this location; the root-scoped approver still can.
  await h.db`update profiles set org_unit_id=${foreign.id} where id=${people[2].profileId}`;
  await h.db`update employee_assignments set org_unit_id=${foreign.id} where profile_id=${people[2].profileId}`;
  const outside = await read(2);
  expect(outside.body.warnings).toEqual([]);
  expect(
    outside.body.items.some((/** @type {any} */ r) => r.ref === d.id),
  ).toBe(false);
});

test("an unavailable product with no request cannot break the approval list", async () => {
  await h.db`update products set active=false where code='UNREQUESTED-0'`;
  const result = await read(0);
  expect(result.body.warnings).toEqual([]);
  expect(
    result.body.items.some(
      (/** @type {any} */ r) => r.documentNumber === "DSP-INBOX",
    ),
  ).toBe(true);
});

test("the focused read still hides stock from a blind counter and requires sign-in", async () => {
  const [session] =
    await h.db`insert into stock_count_sessions(organization_id,count_number,count_type,location_id,status,blind_count,snapshot_at,created_by)
    values('sunpride','COUNT-INBOX','cycle',${location},'counting',true,now(),${people[1].userId}) returning id`;
  try {
    const counter = await read(1);
    expect(
      counter.body.items.some(
        (/** @type {any} */ r) => r.kind === "disposition",
      ),
    ).toBe(false);
    expect(counter.body.warnings).toContainEqual({
      kind: "disposition",
      message:
        "Stock quantities are hidden while your blind count is awaiting completion. Open Stock counts to continue.",
    });
    const denied = await h.fetch("/api/v1/inventory/dispositions/requests", {
      headers: { cookie: people[1].cookie },
    });
    expect(denied.status).toBe(403);
    expect(
      (await h.fetch("/api/v1/inventory/dispositions/requests")).status,
    ).toBe(401);
    const reviewer = await read(0);
    expect(reviewer.body.warnings).toEqual([]);
    expect(
      reviewer.body.items.some(
        (/** @type {any} */ r) => r.documentNumber === "DSP-INBOX",
      ),
    ).toBe(true);
  } finally {
    await h.db`update stock_count_sessions set status='cancelled' where id=${session.id}`;
  }
});
