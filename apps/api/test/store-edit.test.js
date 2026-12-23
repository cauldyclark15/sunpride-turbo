import { afterAll, beforeAll, expect, test } from "bun:test";
import { tx } from "@sunpride/db/client";
import {
  startHarness,
  createUser,
  deviceKey,
  registerDevice,
  nativeSignIn,
  bind,
  signedPost,
} from "./harness.js";
import { install as org } from "../src/domains/org/index.js";
import { install as masters } from "../src/domains/masters/index.js";
import { setPlacesFetch } from "../src/domains/masters/places.js";
import { SAMPLE_IMAGE } from "../src/domains/masters/catalogue.js";
import { outletOwnerUnit, subtree } from "../src/domains/org/scope.js";
import { scopeOf } from "../src/core/scope.js";
import { actorFor } from "../src/core/context.js";
import { seedDemo } from "../../../packages/db/seed/index.js";
import { seedSpecMasters } from "../../../packages/db/seed/spec-masters.js";
import {
  rowId,
  todayManila,
  plusDays,
} from "../../../packages/db/seed/store.js";

/** Field "Edit store": a change request linked to an existing store, reviewed by the office.
 * @type {import('./harness.js').Harness} */ let h;
const cookies = /** @type {Record<string,string>} */ ({});
let photo = "";
const UNIT = () => rowId("org_units", "territory-0");
/** @type {string[]} */ let storeIds = [];

/** @param {string} key @param {string} email @param {string} password */
async function signInAs(key, email, password) {
  const r = await h.fetch("/api/auth/sign-in", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  expect(r.status).toBe(200);
  cookies[key] = r.headers.get("set-cookie")?.split(";")[0] ?? "";
}
/** @param {string} key @param {string} path @param {any} [body] @param {string} [requestKey] */
async function as(key, path, body, requestKey = crypto.randomUUID()) {
  const r = await h.fetch(path, {
    method: body ? "POST" : "GET",
    headers: {
      cookie: cookies[key],
      "content-type": "application/json",
      "idempotency-key": requestKey,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await r.text();
  return {
    status: r.status,
    body: /** @type {any} */ (text ? JSON.parse(text) : null),
  };
}
/** A person on a bound field phone. @param {string} role */
async function fieldPerson(role = "admin") {
  const password = "store-edit-test-only-password",
    email = `se-${crypto.randomUUID()}@example.com`;
  const userId = await createUser(h, email, password),
    unitId = UNIT();
  const [profile] =
    await h.db`insert into profiles(user_id,auth_subject,name,email,role,status,org_unit_id) values(${userId},${userId},'Edit rep',${email},${role},'active',${unitId}) returning id`;
  await h.db`insert into employee_assignments(profile_id,org_unit_id,role,effective_from,actor_subject,reason) values(${profile.id},${unitId},${role},${new Date(0)},${userId},'store edit test assignment')`;
  const app = "field-android";
  const key = await deviceKey(),
    deviceId = await registerDevice(h, {
      profileId: profile.id,
      orgUnitId: unitId,
      key,
      app,
    });
  const { body: tokens } = await nativeSignIn(h, email, password, app, {
    keyId: key.keyId,
    publicKeySpki: key.publicKeySpki,
  });
  expect((await bind(h, tokens.accessToken, deviceId, key)).res.status).toBe(
    200,
  );
  const who = { access: tokens.accessToken, deviceId, key };
  return {
    email,
    password,
    profileId: profile.id,
    /** @param {any} payload @param {string} [clientOpId] */
    push: async (payload, clientOpId = crypto.randomUUID()) =>
      (
        await signedPost(h, who, "/api/sync/push", {
          version: 2,
          app,
          deviceId,
          scopeId: unitId,
          operations: [
            {
              clientOpId,
              opType: "census.capture",
              clientTime: payload.deviceTime,
              dependsOn: [],
              payload,
            },
          ],
        })
      ).body.results[0],
  };
}
/** @param {string} targetOutletId @param {any} [over] */
function change(targetOutletId, over = {}) {
  return {
    kind: "change",
    targetOutletId,
    captureId: crypto.randomUUID(),
    name: "Renamed Sari-Sari",
    address: "Purok 9, Lahug, Cebu City",
    ownerName: "New Owner",
    ownerPhone: "0917 555 0199",
    deviceTime: Date.now(),
    ...over,
  };
}
const outletCount = async () =>
  Number((await h.db`select count(*)::int n from outlets`)[0].n);

beforeAll(async () => {
  h = await startHarness({ installers: [org, masters] });
  await seedDemo(h.db, { days: 3, anchorDate: plusDays(todayManila(), 1) });
  await tx(h.db, seedSpecMasters);
  const password = (
    await Bun.file(`${process.env.HOME}/.sunpride-keys/v2-test-password`).text()
  ).trim();
  for (const role of ["manager", "viewer", "admin"])
    await signInAs(role, `${role}@sunpride.test`, password);
  photo = Buffer.from(await Bun.file(SAMPLE_IMAGE).arrayBuffer()).toString(
    "base64",
  );
  setPlacesFetch(async () => Response.json({ status: "ZERO_RESULTS" }));
  // Stores owned inside the field unit (so the rep may propose and the manager may review).
  const units = new Set(await subtree(h.db, UNIT()));
  for (const o of await h.db`select id from outlets where status='active' and deleted_at is null order by code limit 400`) {
    const unit = await outletOwnerUnit(h.db, o.id, Date.now());
    if (unit && units.has(unit)) storeIds.push(o.id);
    if (storeIds.length >= 6) break;
  }
  expect(storeIds.length).toBeGreaterThanOrEqual(5);
}, 180000);
afterAll(async () => {
  setPlacesFetch(null);
  await h?.close();
});

test("store edit: approve updates the existing store, adds no store, moves the pin", async () => {
  const rep = await fieldPerson();
  const id = storeIds[0];
  const before = await outletCount();
  const at = Date.now();
  const p = change(id, {
    photoJpegBase64: photo,
    landmark: "Beside the chapel",
    deviceTime: at,
    location: {
      latitude: 10.3311,
      longitude: 123.8991,
      accuracyMeters: 9,
      fixTime: at,
      mockSignal: false,
      provider: "gps",
    },
  });
  const ack = await rep.push(p);
  expect(ack.status).toBe("applied");
  const queue = await as("manager", "/api/v1/masters/census-queue");
  const row = queue.body.rows.find(
    (/** @type {any} */ r) => r.id === p.captureId,
  );
  expect(row.kind).toBe("change");
  expect(row.target.id).toBe(id);
  const fields = row.changes.map((/** @type {any} */ c) => c.field);
  expect(fields).toEqual(
    expect.arrayContaining([
      "name",
      "address",
      "ownerName",
      "ownerPhone",
      "landmark",
      "location",
      "photo",
    ]),
  );
  const name = row.changes.find((/** @type {any} */ c) => c.field === "name");
  const [old] = await h.db`select name from outlets where id=${id}`;
  expect(name).toMatchObject({ old: old.name, new: "Renamed Sari-Sari" });
  // Coverage counts never include a change.
  const batch = queue.body.batches.find(
    (/** @type {any} */ b) => b.pending > 0,
  );
  expect(batch).toBeTruthy();

  const dup = await as("admin", "/api/v1/masters/census/review", {
    captureId: p.captureId,
    decision: "duplicate",
    outletId: id,
    reason: "x",
  });
  expect(dup.status).toBe(422);
  // WEB-173: the customer page reads the customer record, so it holds the old contact before approval.
  await h.db`insert into customer_profiles(outlet_id,mobile_no,updated_by) values(${id},'09000000000','fixture') on conflict (outlet_id) do update set mobile_no='09000000000'`;
  await h.db`insert into customer_ship_tos(outlet_id,ordinal,ship_to_party,contact_person,mobile_no,updated_by) values(${id},0,'Old party','Old contact','09000000000','fixture') on conflict (outlet_id,ordinal) where deleted_at is null do update set contact_person='Old contact',mobile_no='09000000000'`;
  const ok = await as("admin", "/api/v1/masters/census/review", {
    captureId: p.captureId,
    decision: "accept",
    reason: "Checked with the owner",
  });
  expect(ok.status).toBe(200);
  expect(ok.body).toMatchObject({
    kind: "change",
    outletId: id,
    decision: "accept",
  });
  expect(await outletCount()).toBe(before);
  const [after] =
    await h.db`select name,address,directions from outlets where id=${id}`;
  expect(after).toEqual({
    name: "Renamed Sari-Sari",
    address: "Purok 9, Lahug, Cebu City",
    directions: "Beside the chapel",
  });
  const [contact] =
    await h.db`select name,phone from outlet_contacts where outlet_id=${id} and ordinal=0`;
  expect(contact).toEqual({ name: "New Owner", phone: "0917 555 0199" });
  const [profileRow] =
    await h.db`select mobile_no from customer_profiles where outlet_id=${id}`;
  expect(profileRow.mobile_no).toBe("09175550199");
  const [shipTo] =
    await h.db`select contact_person,mobile_no from customer_ship_tos where outlet_id=${id} and deleted_at is null and ordinal=0`;
  expect(shipTo).toEqual({
    contact_person: "New Owner",
    mobile_no: "09175550199",
  });
  // E2E-010: the moved pin is a proposal for Pins to confirm (two-person pin verification), never verified at
  // once; the store keeps its old verified pin and the agent who moved it cannot confirm it.
  const pins =
    await h.db`select latitude from outlet_pins where outlet_id=${id} and status='verified' and deleted_at is null and effective_from<=now() and (effective_to is null or effective_to>now())`;
  expect(pins.map((/** @type {any} */ x) => x.latitude)).not.toContain(10.3311);
  const [proposed] =
    await h.db`select id,status,proposed_by from outlet_pins where outlet_id=${id} and latitude=10.3311 and deleted_at is null`;
  expect(proposed.status).toBe("pending");
  const [agentRow] =
    await h.db`select user_id from profiles where id=${rep.profileId}`;
  expect(proposed.proposed_by).toBe(String(agentRow.user_id));
  const confirm = await as("manager", "/api/v1/outlets/pins/decide", {
    pinId: proposed.id,
    decision: "verified",
    reason: "Pin checked on the map",
  });
  expect(confirm.status).toBe(200);
  const moved =
    await h.db`select latitude from outlet_pins where outlet_id=${id} and status='verified' and deleted_at is null and effective_from<=now() and (effective_to is null or effective_to>now())`;
  expect(moved.map((/** @type {any} */ x) => x.latitude)).toEqual([10.3311]);
  const [photoRow] =
    await h.db`select f.purpose from outlet_photos p join files f on f.id=p.file_id where p.outlet_id=${id} and p.ordinal=0`;
  expect(photoRow.purpose).toBe("census-storefront");
  const again = await as("manager", "/api/v1/masters/census-queue");
  expect(
    again.body.rows.some((/** @type {any} */ r) => r.id === p.captureId),
  ).toBe(false);
});

test("store edit: reject leaves the store untouched", async () => {
  const rep = await fieldPerson();
  const id = storeIds[1];
  const [store] =
    await h.db`select name,address,directions,updated_at from outlets where id=${id}`;
  const contacts =
    await h.db`select name,phone from outlet_contacts where outlet_id=${id} order by ordinal`;
  const p = change(id, { name: "Should Not Apply" });
  expect((await rep.push(p)).status).toBe("applied");
  const noReason = await as("admin", "/api/v1/masters/census/review", {
    captureId: p.captureId,
    decision: "reject",
    reason: "",
  });
  // Loosened (jc): a reject with no reason is accepted; it is recorded as "No reason given".
  expect(noReason.status).toBe(/* loosened (jc): was 422 */ 200);
  const r = noReason;
  expect(r.status).toBe(200);
  expect(r.body.outletId).toBeNull();
  expect(
    (
      await h.db`select name,address,directions,updated_at from outlets where id=${id}`
    )[0],
  ).toEqual(store);
  expect(
    await h.db`select name,phone from outlet_contacts where outlet_id=${id} order by ordinal`,
  ).toEqual(contacts);
  const [review] =
    await h.db`select decision,reason from census_reviews where capture_id=${p.captureId}`;
  expect(review).toEqual({
    decision: "reject",
    reason: "No reason given",
  });
});

test("store edit: loosened (jc), the person who proposed a change can approve it", async () => {
  const boss = await fieldPerson("admin");
  await signInAs("boss", boss.email, boss.password);
  const p = change(storeIds[2], { name: "Own Approval Try" });
  expect((await boss.push(p)).status).toBe("applied");
  const own = await as("boss", "/api/v1/masters/census/review", {
    captureId: p.captureId,
    decision: "accept",
    reason: "Looks fine",
  });
  expect(own.status).toBe(/* loosened (jc): was 422 */ 200);
  const [store] = await h.db`select name from outlets where id=${storeIds[2]}`;
  expect(store.name).toBe("Own Approval Try");
});

test("store edit: people without the Add store right are refused", async () => {
  const viewer = await fieldPerson("viewer");
  const ack = await viewer.push(change(storeIds[3]));
  expect(ack.status).not.toBe("applied");
  expect(
    Number(
      (
        await h.db`select count(*)::int n from census_captures where target_outlet_id=${storeIds[3]}`
      )[0].n,
    ),
  ).toBe(0);
  // The viewer may not review either.
  const queue = await as("viewer", "/api/v1/masters/census-queue");
  expect(queue.status).toBe(403);
});

test("store edit: retry is idempotent, a changed retry is refused, nothing-changed is refused", async () => {
  const rep = await fieldPerson();
  const p = change(storeIds[4], { name: "Retry Store" });
  const op = crypto.randomUUID();
  expect((await rep.push(p, op)).status).toBe("applied");
  expect((await rep.push(p, op)).status).toBe("duplicate"); // same op replayed
  expect((await rep.push(p)).status).toBe("applied"); // same capture id, new op id
  expect(
    Number(
      (
        await h.db`select count(*)::int n from census_captures where id=${p.captureId}`
      )[0].n,
    ),
  ).toBe(1);
  const conflict = await rep.push({ ...p, name: "Different" });
  expect(conflict.status).not.toBe("applied");
  // Same review sent twice with one request key: one review, one answer.
  const key = crypto.randomUUID();
  const body = { captureId: p.captureId, decision: "accept", reason: "ok" };
  const a = await as("admin", "/api/v1/masters/census/review", body, key);
  const b = await as("admin", "/api/v1/masters/census/review", body, key);
  expect(a.status).toBe(200);
  expect(b.body).toEqual(a.body);
  // The store now matches the proposal: sending it again changes nothing.
  const [s] =
    await h.db`select o.name,o.address,c.name owner,c.phone from outlets o join outlet_contacts c on c.outlet_id=o.id and c.ordinal=0 where o.id=${storeIds[4]}`;
  const same = await rep.push(
    change(storeIds[4], {
      name: s.name,
      address: s.address,
      ownerName: s.owner,
      ownerPhone: s.phone,
    }),
  );
  expect(same.status).not.toBe("applied");
});

test("store edit: the phone learns the office's decision on its own changes", async () => {
  const rep = await fieldPerson();
  await signInAs("rep", rep.email, rep.password);
  const empty = await as("rep", "/api/v1/masters/census/my-changes");
  expect(empty.status).toBe(200);
  expect(empty.body.items).toEqual([]);
  const yes = change(storeIds[4], { name: "Accepted Rename" });
  const no = change(storeIds[5] ?? storeIds[4], { name: "Rejected Rename" });
  expect((await rep.push(yes)).status).toBe("applied");
  expect((await rep.push(no)).status).toBe("applied");
  // Still waiting: not listed.
  expect(
    (await as("rep", "/api/v1/masters/census/my-changes")).body.items,
  ).toEqual([]);
  expect(
    (
      await as("admin", "/api/v1/masters/census/review", {
        captureId: yes.captureId,
        decision: "accept",
        reason: "Checked",
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await as("admin", "/api/v1/masters/census/review", {
        captureId: no.captureId,
        decision: "reject",
        reason: "Wrong store name",
      })
    ).status,
  ).toBe(200);
  const mine = await as("rep", "/api/v1/masters/census/my-changes");
  expect(mine.status).toBe(200);
  const byId = Object.fromEntries(
    mine.body.items.map((/** @type {any} */ i) => [i.captureId, i]),
  );
  expect(byId[yes.captureId]).toMatchObject({
    targetOutletId: yes.targetOutletId,
    decision: "accepted",
    reason: null,
  });
  expect(byId[no.captureId]).toMatchObject({
    targetOutletId: no.targetOutletId,
    decision: "rejected",
    reason: "Wrong store name",
  });
  expect(typeof byId[no.captureId].decidedAt).toBe("number");
  // Another rep never sees someone else's decisions; people without Add store are refused.
  const other = await fieldPerson();
  await signInAs("other", other.email, other.password);
  expect(
    (await as("other", "/api/v1/masters/census/my-changes")).body.items,
  ).toEqual([]);
  expect((await as("viewer", "/api/v1/masters/census/my-changes")).status).toBe(
    403,
  );
});

test("store edit: an office move that is put back keeps the phone's scope, so its queued change still reaches the office (WEB-173)", async () => {
  const rep = await fieldPerson("sales");
  const [{ user_id: userId }] =
    await h.db`select user_id from profiles where id=${rep.profileId}`;
  // SP-0250: sales can amend their own waiting profile, never an approved store.
  await h.db`update outlets set status='prospect',created_by=${userId} where id=${storeIds[5]}`;
  await h.db`update outlet_enrolments set proposed_by=${userId},proposed_by_profile_id=${rep.profileId} where outlet_id=${storeIds[5]} and status='pending' and deleted_at is null`;
  const fp = async () =>
    (await scopeOf(h.db, /** @type {any} */ (await actorFor(h.db, userId))))
      .fingerprint;
  const before = await fp();
  const inside = new Set(await subtree(h.db, UNIT()));
  const [other] =
    await h.db`select id from org_units where deleted_at is null and effective_from<=now() and (effective_to is null or effective_to>now()) and not (id::text = any(${h.db.array([...inside], "TEXT")})) order by code limit 1`;
  const assign = (/** @type {any} */ b) =>
    as("admin", "/api/v1/people/assign", { profileId: rep.profileId, ...b });
  const moved = await assign({
    employeeCode: "STORE-EDIT-SCOPE",
    orgUnitId: other.id,
    role: "manager",
    reason: "QA move",
  });
  expect(moved.status).toBe(200);
  expect(await fp()).not.toBe(before); // a real move changes the phone's scope
  await Bun.sleep(5);
  const back = await assign({
    orgUnitId: UNIT(),
    role: "sales",
    reason: "Put back",
  });
  expect(back.status).toBe(200);
  // Same person, unit, role and reach: the phone keeps its partition (no held work).
  expect(await fp()).toBe(before);
  const p = change(storeIds[5], { name: "Moved And Back Store" });
  const ack = await rep.push(p);
  expect(ack.status, JSON.stringify(ack)).toBe("applied");
  const queue = await as("manager", "/api/v1/masters/census-queue");
  expect(
    queue.body.rows.some((/** @type {any} */ r) => r.id === p.captureId),
  ).toBe(true);
});

test("store edit: a structured address (SP-0220) is checked, built by the server and saved on the customer", async () => {
  const rep = await fieldPerson();
  const id = storeIds[4];
  const missing = await rep.push(
    change(id, { address: undefined, addressParts: { street1: "  " } }),
  );
  // SP-0241: missing address information no longer blocks saving an edit.
  expect(missing.status).toBe("applied");
  const { readAddressParts } = await import("../src/domains/masters/census.js");
  expect(
    (await readAddressParts(h.db, { street1: "" }))?.fields.street1,
  ).toBeNull();
  await h.db`insert into ph_regions(code,name) values('0700000000','Region VII (Central Visayas)') on conflict do nothing`;
  await h.db`insert into ph_provinces(code,region_code,name,kind) values('0702200000','0700000000','Cebu','province') on conflict do nothing`;
  await h.db`insert into ph_municipalities(code,province_code,region_code,name,kind) values('0702230000','0702200000','0700000000','Mandaue City','city') on conflict do nothing`;
  await h.db`insert into ph_barangays(code,municipality_code,name) values('0702230001','0702230000','Bakilid') on conflict do nothing`;
  const [b] =
    await h.db`select b.code,b.name,m.code mcode,m.name mname,v.code pcode,v.name pname,v.region_code rcode from ph_barangays b join ph_municipalities m on m.code=b.municipality_code join ph_provinces v on v.code=m.province_code limit 1`;
  expect(b).toBeTruthy();
  await h.db`insert into ph_municipalities(code,province_code,region_code,name,kind) values('0702299000','0702200000','0700000000','SP241 sample town','municipality') on conflict do nothing`;
  await h.db`insert into ph_barangays(code,municipality_code,name) values('0702299001','0702299000','SP241 sample barangay') on conflict do nothing`;
  const wrong = await rep.push(
    change(id, {
      address: undefined,
      addressParts: {
        street1: "Rizal St",
        municipalityCode: b.mcode,
        barangayCode: "0702299001",
      },
    }),
  );
  // A recognized barangay in a different recognized town is still inconsistent.
  expect(wrong.status).toBe("rejected");
  const p = change(id, {
    address: "ignored free text",
    addressParts: {
      regionCode: b.rcode,
      provinceCode: b.pcode,
      municipalityCode: b.mcode,
      barangayCode: b.code,
      houseNo: "12",
      street1: " \t ",
      street2: null,
    },
  });
  expect((await rep.push(p)).status).toBe("applied");
  const expected = `12, ${b.name}, ${b.mname}, ${b.pname}`;
  const [cap] =
    await h.db`select address from census_captures where id=${p.captureId}`;
  expect(cap.address).toBe(expected);
  const ok = await as("admin", "/api/v1/masters/census/review", {
    captureId: p.captureId,
    decision: "accept",
    reason: "Address checked",
  });
  expect(ok.status).toBe(200);
  const [o] = await h.db`select address from outlets where id=${id}`;
  expect(o.address).toBe(expected);
  const [cp] =
    await h.db`select street1,house_no,barangay_code,barangay_name,municipality_name,address_custom from customer_profiles where outlet_id=${id}`;
  expect(cp).toEqual({
    street1: null,
    house_no: "12",
    barangay_code: b.code,
    barangay_name: b.name,
    municipality_name: b.mname,
    address_custom: false,
  });
});

test("SP-0241/SP-0384: customer edits and later photos save without optional phone/address/GPS, and refresh completeness", async () => {
  const rep = await fieldPerson();
  const id = storeIds[4];
  // SP-0384 made these details optional. Clear a stale Draft badge and old
  // missing-field reasons without bringing back the retired required fields.
  await h.db`update customer_profiles set completeness='draft',field_missing='[{"field":"mobileNo","label":"Mobile No.","message":"Old required detail"}]'::jsonb where outlet_id=${id}`;
  const p = change(id, {
    name: "Deferred Details Store",
    ownerName: "Ana Cruz",
    ownerPhone: "",
    address: "",
    addressParts: { street1: null },
    location: null,
  });
  const op = crypto.randomUUID();
  expect((await rep.push(p, op)).status).toBe("applied");
  expect((await rep.push(p, op)).status).toBe("duplicate");
  expect(
    (
      await as("admin", "/api/v1/masters/census/review", {
        captureId: p.captureId,
        decision: "accept",
      })
    ).status,
  ).toBe(200);
  const [saved] =
    await h.db`select o.address,cp.mobile_no,cp.street1,cp.completeness,cp.field_missing from outlets o join customer_profiles cp on cp.outlet_id=o.id where o.id=${id}`;
  expect(saved).toMatchObject({
    address: null,
    mobile_no: null,
    street1: null,
    completeness: "complete",
    field_missing: null,
  });
  // SP-0255: Street 1 is optional, so it is never listed as missing.
  expect(
    (saved.field_missing ?? []).some(
      (/** @type {any} */ f) => f.field === "street1",
    ),
  ).toBe(false);
  const [ship] =
    await h.db`select mobile_no from customer_ship_tos where outlet_id=${id} and deleted_at is null order by ordinal limit 1`;
  expect(ship.mobile_no).toBeNull();

  const before = await outletCount();
  const later = change(id, {
    name: p.name,
    ownerName: p.ownerName,
    ownerPhone: "0917",
    address: "",
    addressParts: { street1: null },
    photoJpegBase64: photo,
    location: {
      latitude: 10.3,
      longitude: 123.9,
      accuracyMeters: 900,
      fixTime: Date.now(),
      mockSignal: false,
      provider: "gps",
    },
  });
  expect((await rep.push(later)).status).toBe("applied");
  const [cap] =
    await h.db`select latitude,photo_file_id,owner_phone from census_captures where id=${later.captureId}`;
  expect(cap.latitude).toBeNull();
  expect(cap.photo_file_id).toBeTruthy();
  expect(cap.owner_phone).toBe("0917");
  expect(
    (
      await as("admin", "/api/v1/masters/census/review", {
        captureId: later.captureId,
        decision: "accept",
      })
    ).status,
  ).toBe(200);
  expect(await outletCount()).toBe(before);
  const [attached] =
    await h.db`select file_id from outlet_photos where outlet_id=${id} and ordinal=0 and deleted_at is null`;
  expect(attached.file_id).toBe(cap.photo_file_id);
  // Optional is not a promise that a supplied, malformed phone is complete.
  const [laterCustomer] =
    await h.db`select mobile_no,completeness,field_missing from customer_profiles where outlet_id=${id}`;
  expect(laterCustomer).toMatchObject({
    mobile_no: "0917",
    completeness: "draft",
  });
  expect(laterCustomer.field_missing).toEqual(
    expect.arrayContaining([expect.objectContaining({ field: "mobileNo" })]),
  );

  for (const bad of [
    { name: " " },
    { ownerName: "\t" },
    { ownerPhone: "x".repeat(41) },
    { photoJpegBase64: "not-a-photo" },
    {
      location: {
        latitude: 10.3,
        longitude: 123.9,
        accuracyMeters: 5,
        fixTime: Date.now(),
        mockSignal: true,
        provider: "gps",
      },
    },
  ]) {
    expect((await rep.push(change(id, bad))).status).toBe("rejected");
  }
});

test("SP-0241: typed places in customer changes survive signed sync and office acceptance as Draft, without changing official lists", async () => {
  const rep = await fieldPerson();
  const id = storeIds[4];
  const { readCustomer } = await import("../src/domains/masters/customers.js");
  const before = await readCustomer(h.db, id);
  const count = await outletCount();
  const geographyCount = async () =>
    (
      await h.db`select (select count(*)::int from ph_regions) regions,(select count(*)::int from ph_provinces) provinces,(select count(*)::int from ph_municipalities) towns,(select count(*)::int from ph_barangays) barangays`
    )[0];
  const placesBefore = await geographyCount();
  const addressParts = {
    regionCode: "Sample unlisted region",
    provinceCode: "Sample unlisted province",
    municipalityCode: "Sample unlisted town",
    barangayCode: "Sample unlisted barangay",
    street1: "",
    postalCode: "0123",
  };
  const p = change(id, { address: "", ownerPhone: "", addressParts });
  const opId = crypto.randomUUID();
  expect((await rep.push(p, opId)).status).toBe("applied");
  expect((await rep.push(p, opId)).status).toBe("duplicate");
  const [capture] =
    await h.db`select address,address_parts from census_captures where id=${p.captureId}`;
  expect(capture.address_parts).toMatchObject({
    ...addressParts,
    street1: null,
  });
  expect(capture.address).toBe(
    "Sample unlisted barangay, Sample unlisted town, Sample unlisted province 0123",
  );
  expect(
    (
      await as("admin", "/api/v1/masters/census/review", {
        captureId: p.captureId,
        decision: "accept",
      })
    ).status,
  ).toBe(200);
  const saved = await readCustomer(h.db, id);
  expect(saved).toMatchObject({
    ...addressParts,
    street1: null,
    completeness: "draft",
  });
  expect(saved.municipalityName).toBe(addressParts.municipalityCode);
  expect(
    saved.fieldMissing.some(
      (/** @type {any} */ f) => f.field === "municipalityCode",
    ),
  ).toBe(true);
  expect(saved.fieldSubmitted).toEqual(before.fieldSubmitted);
  expect(saved.enrolmentStatus).toBe(before.enrolmentStatus);
  expect(await outletCount()).toBe(count);
  expect(await geographyCount()).toEqual(placesBefore);
  // The office can subsequently replace the typed answers with official selections.
  const [b] =
    await h.db`select b.code,m.code municipality_code,v.code province_code,v.region_code from ph_barangays b join ph_municipalities m on m.code=b.municipality_code join ph_provinces v on v.code=m.province_code where b.code='0702230001'`;
  const corrected = change(id, {
    ownerPhone: "",
    addressParts: {
      regionCode: b.region_code,
      provinceCode: b.province_code,
      municipalityCode: b.municipality_code,
      barangayCode: b.code,
      street1: "Mabini St",
      postalCode: "0123",
    },
  });
  expect((await rep.push(corrected)).status).toBe("applied");
  expect(
    (
      await as("admin", "/api/v1/masters/census/review", {
        captureId: corrected.captureId,
        decision: "accept",
      })
    ).status,
  ).toBe(200);
  const completed = await readCustomer(h.db, id);
  expect(completed.municipalityCode).toBe(b.municipality_code);
  expect(completed.municipalityName).not.toBe(addressParts.municipalityCode);
  expect(
    completed.fieldMissing?.some((/** @type {any} */ f) =>
      [
        "regionCode",
        "provinceCode",
        "municipalityCode",
        "barangayCode",
      ].includes(f.field),
    ) ?? false,
  ).toBe(false);
  for (const invalid of [
    42,
    [],
    { street1: "x".repeat(201) },
    { municipalityCode: 123 },
  ]) {
    expect((await rep.push(change(id, { addressParts: invalid }))).status).toBe(
      "rejected",
    );
  }
});
