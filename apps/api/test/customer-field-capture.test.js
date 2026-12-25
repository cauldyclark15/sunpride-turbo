// SP-0170 field app "Add customer": the census.capture op with the client's `customer` object
// becomes a prospect customer (field enrolment + draft profile); the offline setup and
// geography pack the phone caches.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { tx } from "@sunpride/db/client";
import { loadPhGeography } from "@sunpride/db/ph-geography";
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
import { install as visits } from "../src/domains/visits/index.js";
import { drainFieldOrders } from "../src/domains/orders/field-queue.js";
import { readCustomer } from "../src/domains/masters/customers.js";
import { actorFor } from "../src/core/context.js";
import { keepRefusal, recoverStoreLocationRefusal } from "../src/core/sync.js";
import { SAMPLE_IMAGE } from "../src/domains/masters/catalogue.js";
import { seedDemo } from "../../../packages/db/seed/index.js";
import { seedSpecMasters } from "../../../packages/db/seed/spec-masters.js";
import {
  rowId,
  todayManila,
  plusDays,
} from "../../../packages/db/seed/store.js";

/** @type {import('./harness.js').Harness} */ let h;
let photo = "";
/** @type {any} */ let rep;

async function fieldRep(app = "field-android") {
  const unitId = rowId("org_units", "territory-0");
  const password = "customer-capture-test-only-password",
    email = `cfc-${crypto.randomUUID()}@example.com`;
  const userId = await createUser(h, email, password);
  const [profile] =
    await h.db`insert into profiles(user_id,auth_subject,name,email,role,status,org_unit_id) values(${userId},${userId},'Capture rep',${email},'sales','active',${unitId}) returning id`;
  await h.db`insert into employee_assignments(profile_id,org_unit_id,role,effective_from,actor_subject,reason) values(${profile.id},${unitId},'sales',${new Date(0)},${userId},'SP-0170 field assignment')`;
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
    userId,
    profileId: profile.id,
    deviceId,
    /** @param {any} operation */
    pushOperation: async (operation) => {
      const response = await signedPost(h, who, "/api/sync/push", {
        version: 2,
        app,
        deviceId,
        scopeId: unitId,
        operations: [operation],
      });
      expect(response.res.status).toBe(200);
      return response.body.results[0];
    },
    /** @param {string} path @param {any} body */
    post: async (path, body) => {
      const r = await h.fetch(path, {
        method: "POST",
        headers: {
          authorization: `Bearer ${tokens.accessToken}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      });
      return { status: r.status, body: await r.json() };
    },
    /** @param {string} path */
    get: async (path) => {
      const r = await h.fetch(path, {
        headers: { authorization: `Bearer ${tokens.accessToken}` },
      });
      return { status: r.status, body: /** @type {any} */ (await r.json()) };
    },
    /** @param {any} payload @param {string} [clientOpId] @param {string} [opType] */
    push: async (
      payload,
      clientOpId = crypto.randomUUID(),
      opType = "census.capture",
    ) => {
      const response = await signedPost(h, who, "/api/sync/push", {
        version: 2,
        app,
        deviceId,
        scopeId: unitId,
        operations: [
          {
            clientOpId,
            opType,
            clientTime: payload.deviceTime,
            dependsOn: [],
            payload,
          },
        ],
      });
      expect(response.res.status).toBe(200);
      return response.body.results[0];
    },
  };
}

/** The payload the Android app builds (CustomerCapture.payload). @param {any} [over] */
function capture(over = {}) {
  const at = Date.now();
  return {
    captureId: crypto.randomUUID(),
    name: "Aling Nena Store",
    address: "12 Gorordo Ave, Apas, City of Cebu, Cebu 6000",
    ownerName: "Nena Cruz",
    ownerPhone: "09175550101",
    deviceTime: at,
    locationSource: "gps",
    location: {
      latitude: 10.3312,
      longitude: 123.9056,
      accuracyMeters: 9,
      fixTime: at,
      mockSignal: false,
      provider: "gps",
    },
    photoJpegBase64: photo,
    customer: {
      registeredName: "Aling Nena Store Inc.",
      customerName: "Aling Nena Store",
      tradeName: "Nena's",
      mobileNo: "09175550101",
      regionCode: "0700000000",
      provinceCode: "0702200000",
      municipalityCode: "0730600000",
      barangayCode: "0730600003",
      houseNo: "12",
      street1: "Gorordo Ave",
      postalCode: "6000",
      salesOrgCode: "1000",
      distributionChannelCode: "41",
      customerGroup1Code: "RSF",
      customerGroup2Code: "RSS",
      customerGroupCode: "74",
      typeOfBusiness: "Sole Proprietor",
      taxClassificationCode: "1",
      salesOfficeCode: "100",
      paymentTermsCode: "0003",
      pricingProcedureCode: "2",
      deliveringPlantCode: "1000",
    },
    ...over,
  };
}

beforeAll(async () => {
  h = await startHarness({
    installers: [org, masters, visits],
    port: Number(process.env.SP_TEST_PORT) || 5002,
  });
  await seedDemo(h.db, { days: 3, anchorDate: plusDays(todayManila(), 1) });
  await tx(h.db, seedSpecMasters);
  await loadPhGeography(h.db);
  photo = Buffer.from(await Bun.file(SAMPLE_IMAGE).arrayBuffer()).toString(
    "base64",
  );
  rep = await fieldRep();
}, 240000);
afterAll(async () => {
  await h?.close();
});

test("SP-0330 signed customer captures retain common mobile formats as normalized numbers", async () => {
  for (const mobileNo of [
    "9175550101",
    "639175550101",
    "  +63 (917) 555 - 0101  ",
    "+63\u00a0917\u202f555\u20070101",
  ]) {
    const p = capture();
    p.ownerPhone = mobileNo;
    p.customer.mobileNo = mobileNo;
    p.customer.shipTos = [
      {
        sameAsCustomer: false,
        shipToParty: "Sample delivery",
        shipToAddress: "Sample delivery address",
        contactPerson: "Sample contact",
        mobileNo: "63 (917) 555-0202",
      },
    ];
    const key = crypto.randomUUID();
    const saved = await rep.push(p, key);
    expect(saved.status).toBe("applied");
    expect((await rep.push(p, key)).status).toBe("duplicate");
    const [enrolment] =
      await h.db`select outlet_id from outlet_enrolments where client_request_id=${p.captureId}`;
    const result = await rep.get(`/api/v1/customers/${enrolment.outlet_id}`);
    expect(result.status).toBe(200);
    expect(result.body.mobileNo).toBe("09175550101");
    expect(result.body.shipTos[0].mobileNo).toBe("09175550202");
    expect(result.body.completeness).toBe("complete");
    expect(result.body.fieldMissing ?? []).toEqual([]);
  }
});

test("census-config carries the customer reference lists, default Sales Organization and area provinces", async () => {
  const r = await rep.get("/api/v1/masters/census-config");
  expect(r.status).toBe(200);
  const cm = r.body.customerMaster;
  expect(cm.salesOrgCode).toMatch(/^(1000|2000)$/);
  expect(Array.isArray(cm.provinceCodes)).toBe(true);
  const lists = new Set(cm.lists.map((/** @type {any} */ x) => x.list));
  for (const l of [
    "sales_organization",
    "distribution_channel",
    "customer_group_1",
    "customer_group_2",
    "customer_group",
    "type_of_business",
    "tax_classification",
    "country",
    "sales_office",
    "sales_partner",
    "payment_terms",
    "pricing_procedure",
    "delivering_plant",
  ])
    expect(lists.has(l)).toBe(true);
  // Old keys unchanged for current apps.
  expect(Array.isArray(r.body.channels)).toBe(true);
});

test("geography pack: national levels in one request, barangays per province", async () => {
  const pack = await rep.get("/api/v1/geography/pack");
  expect(pack.status).toBe(200);
  expect(pack.body.regions.length).toBe(18);
  expect(pack.body.provinces.length).toBeGreaterThan(80);
  expect(pack.body.municipalities.length).toBeGreaterThan(1600);
  expect(pack.body.municipalities[0]).toEqual({
    code: expect.any(String),
    name: expect.any(String),
    provinceCode: expect.any(String),
  });
  expect(
    pack.body.postalCodes.some(
      (/** @type {any} */ p) =>
        p.municipalityCode === "0730600000" && p.code === "6000",
    ),
  ).toBe(true);
  const b = await rep.get(
    "/api/v1/geography/pack/barangays?provinceCode=0702200000",
  );
  expect(b.status).toBe(200);
  expect(
    b.body.barangays.some(
      (/** @type {any} */ x) =>
        x.code === "0730600003" && x.municipalityCode === "0730600000",
    ),
  ).toBe(true);
  expect(
    (await rep.get("/api/v1/geography/pack/barangays?provinceCode=x")).status,
  ).toBe(400);
});

/** Authenticated office request against this disposable lane fixture.
 * @param {string} role @param {string} path @param {any} [body] @param {string} [key] */
async function locationOffice(role, path, body, key = crypto.randomUUID()) {
  const password = (
    await Bun.file(`${process.env.HOME}/.sunpride-keys/v2-test-password`).text()
  ).trim();
  const login = await h.fetch("/api/auth/sign-in", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: `${role}@sunpride.test`, password }),
  });
  expect(login.status).toBe(200);
  const response = await h.fetch(path, {
    method: body ? "POST" : "GET",
    headers: {
      cookie: (login.headers.get("set-cookie") ?? "").split(";")[0],
      "content-type": "application/json",
      "idempotency-key": key,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: response.status, body: await response.json() };
}

test("SP-0251 save without signal, later GPS, best-reading replacement, replay and office move", async () => {
  const at = Date.now() - 3 * 86400000;
  const p = capture({
    location: null,
    deviceTime: at,
    name: "Delayed GPS Store",
    customer: { ...capture().customer, customerName: "Delayed GPS Store" },
  });
  expect((await rep.push(p)).status).toBe("applied");
  const [enrolment] =
    await h.db`select * from outlet_enrolments where client_request_id=${p.captureId}`;
  expect(enrolment.pin_id).toBeNull();
  const tag = {
    captureId: p.captureId,
    deviceTime: at + 60_000,
    location: {
      ...capture().location,
      accuracyMeters: 80,
      fixTime: at + 60_000,
    },
  };
  const id = crypto.randomUUID();
  expect((await rep.push(tag, id, "store.location")).status).toBe("applied");
  expect((await rep.push(tag, id, "store.location")).status).toBe("duplicate");
  expect(
    (
      await h.db`select count(*)::int n from store_location_tags where capture_id=${p.captureId}`
    )[0].n,
  ).toBe(1);
  const pending = async () =>
    await h.db`select * from outlet_pins where outlet_id=${enrolment.outlet_id} and source='field-gps' and status='pending'`;
  expect((await pending()).length).toBe(1);
  const firstPin = (await pending())[0].id;
  expect(
    (
      await rep.push(
        { ...tag, location: { ...tag.location, accuracyMeters: 150 } },
        crypto.randomUUID(),
        "store.location",
      )
    ).status,
  ).toBe("applied");
  expect((await pending())[0].id).toBe(firstPin);
  const better = {
    ...tag,
    location: {
      ...tag.location,
      accuracyMeters: 15,
      latitude: tag.location.latitude + 0.00001,
    },
  };
  expect(
    (await rep.push(better, crypto.randomUUID(), "store.location")).status,
  ).toBe("applied");
  const pins = await pending();
  expect(pins.length).toBe(1);
  expect(pins[0].latitude).toBe(better.location.latitude);
  expect(
    (
      await h.db`select pin_id,location_evidence from outlet_enrolments where id=${enrolment.id}`
    )[0],
  ).toMatchObject({ pin_id: pins[0].id, location_evidence: null });
  for (const location of [
    { ...tag.location, provider: "network" },
    { ...tag.location, mockSignal: true },
    { ...tag.location, fixTime: at - 120001 },
  ]) {
    expect(
      (
        await rep.push(
          { ...tag, location },
          crypto.randomUUID(),
          "store.location",
        )
      ).status,
    ).toBe("rejected");
  }
  const other = await fieldRep();
  expect(
    (await other.push(tag, crypto.randomUUID(), "store.location")).status,
  ).toBe("rejected");
  const office = {
    outletId: enrolment.outlet_id,
    latitude: 10.31,
    longitude: 123.91,
  };
  const saved = await locationOffice(
    "manager",
    "/api/v1/masters/stores/location",
    office,
    "location-once",
  );
  expect(saved.status).toBe(200);
  const again = await locationOffice(
    "manager",
    "/api/v1/masters/stores/location",
    office,
    "location-once",
  );
  expect(again.body.id).toBe(saved.body.id);
  expect(
    (await locationOffice("viewer", "/api/v1/masters/stores/location", office))
      .status,
  ).toBe(403);
  expect(
    (
      await locationOffice("admin", "/api/v1/masters/stores/location", {
        ...office,
        latitude: 10.32,
      })
    ).status,
  ).toBe(200);
  const verified =
    await h.db`select * from outlet_pins where outlet_id=${enrolment.outlet_id} and status='verified' order by effective_from`;
  expect(verified.length).toBe(2);
  expect(+verified[0].effective_to).toBe(+verified[1].effective_from);
  expect(verified[0].latitude).toBe(10.31);
  expect(verified[1].latitude).toBe(10.32);
  // Late field evidence must not move an office-confirmed pin.
  expect(
    (
      await rep.push(
        { ...tag, location: { ...tag.location, accuracyMeters: 1 } },
        crypto.randomUUID(),
        "store.location",
      )
    ).status,
  ).toBe("applied");
  expect(
    (
      await h.db`select count(*)::int n from outlet_pins where outlet_id=${enrolment.outlet_id} and status='verified'`
    )[0].n,
  ).toBe(2);
  const list = await locationOffice(
    "manager",
    "/api/v1/masters/store-locations?q=Delayed%20GPS",
  );
  expect(list.body.rows).toEqual([]); // SP-0300: a verified pin alone is not customer approval.
  const finished = await locationOffice(
    "manager",
    `/api/v1/customers/${enrolment.outlet_id}/amend`,
    { edits: { tradeName: "Delayed GPS corrected" } },
  );
  expect(finished.status).toBe(200);
  const approved = await locationOffice(
    "manager",
    `/api/v1/customers/${enrolment.outlet_id}/approve`,
    {},
  );
  expect(approved.status).toBe(200);
  const approvedList = await locationOffice(
    "manager",
    "/api/v1/masters/store-locations?q=Delayed%20GPS",
  );
  expect(approvedList.body.rows[0]).toMatchObject({
    located: true,
    latitude: 10.32,
    longitude: 123.91,
  });
  // A replay is not permission to read a store after its ownership is withdrawn.
  await h.db`update outlets set custodian_org_unit_id=${rowId("org_units", "territory-1")} where id=${enrolment.outlet_id}`;
  expect((await rep.push(tag, id, "store.location")).status).toBe("rejected");
}, 120000);

/** A new immutable capture ID can update an existing customer without creating an enrolment.
 * @param {boolean} existing */
async function revisedLocationCapture(existing) {
  const own = await fieldRep();
  const first = capture({
    customerDraftId: existing ? undefined : crypto.randomUUID(),
    draftRevision: existing ? undefined : 1,
    location: null,
    photoJpegBase64: null,
    customer: {
      registeredName: "Location revision fixture",
      customerName: "Ana Cruz",
    },
  });
  const created = await own.push(first, first.captureId);
  expect(created.status).toBe("applied");
  const outletId = created.ack.entityId;
  const customer = await readCustomer(h.db, outletId);
  const revised = capture({
    customerDraftId: existing ? outletId : first.customerDraftId,
    draftRevision: existing ? 1 : 2,
    ...(existing
      ? { existingCustomerId: outletId, expectedUpdatedAt: customer.updatedAt }
      : {}),
    location: null,
    photoJpegBase64: null,
    customer: { ...first.customer, mobileNo: "09175550101" },
  });
  expect((await own.push(revised, revised.captureId)).ack.entityId).toBe(
    outletId,
  );
  expect(
    (
      await h.db`select 1 from outlet_enrolments where client_request_id=${revised.captureId}`
    ).length,
  ).toBe(0);
  expect(
    (await h.db`select 1 from census_captures where id=${revised.captureId}`)
      .length,
  ).toBe(0);
  const at = Date.now();
  const operation = {
    clientOpId: crypto.randomUUID(),
    opType: "store.location",
    clientTime: at,
    dependsOn: [revised.captureId],
    payload: {
      captureId: revised.captureId,
      deviceTime: at,
      location: { ...capture().location, fixTime: at, accuracyMeters: 21 },
    },
  };
  return { own, first, revised, outletId, operation };
}

test("SP-0251 later GPS resolves both repeat saves and edits of older customers through the same device's accepted capture", async () => {
  for (const existing of [false, true]) {
    const { own, revised, outletId, operation } =
      await revisedLocationCapture(existing);
    const before =
      await h.db`select * from customer_profiles where outlet_id=${outletId}`;
    const stranger = await fieldRep();
    expect((await stranger.pushOperation(operation)).status).toBe("rejected");
    // A valid capture ID is not a grant through a different device's receipt.
    const { locationTarget } =
      await import("../src/domains/masters/location-tags.js");
    const { actorFor } = await import("../src/core/context.js");
    await expect(
      locationTarget(
        {
          db: h.db,
          actor: await actorFor(h.db, own.userId),
          device: { id: stranger.deviceId },
          now: Date.now(),
        },
        operation.payload,
      ),
    ).rejects.toThrow("Saved store not found.");
    expect((await own.pushOperation(operation)).status).toBe("applied");
    expect((await own.pushOperation(operation)).status).toBe("duplicate");
    expect(
      await h.db`select * from customer_profiles where outlet_id=${outletId}`,
    ).toEqual(before);
    expect(
      (
        await h.db`select count(*)::int n from outlet_enrolments where outlet_id=${outletId}`
      )[0].n,
    ).toBe(1);
    expect(
      await h.db`select * from store_location_tags where capture_id=${revised.captureId}`,
    ).toHaveLength(1);
    const [pin] =
      await h.db`select * from outlet_pins where outlet_id=${outletId} and status='pending'`;
    expect(pin.latitude).toBe(operation.payload.location.latitude);
    for (const location of [
      { ...operation.payload.location, provider: "network" },
      { ...operation.payload.location, mockSignal: true },
      {
        ...operation.payload.location,
        fixTime: operation.payload.deviceTime - 120001,
      },
    ])
      expect(
        (
          await own.pushOperation({
            ...operation,
            clientOpId: crypto.randomUUID(),
            payload: { ...operation.payload, location },
          })
        ).status,
      ).toBe("rejected");
    await h.db`update outlets set custodian_org_unit_id=${rowId("org_units", "territory-1")} where id=${outletId}`;
    expect((await own.pushOperation(operation)).status).toBe("rejected");
  }
}, 120000);

/** Fixture of a refusal retained by an older service, not a production recovery.
 * @param {any} own @param {any} operation */
async function keptLocation(own, operation) {
  const actor = await actorFor(h.db, own.userId);
  expect(actor).not.toBeNull();
  expect(
    await keepRefusal(
      /** @type {any} */ ({ db: h.db }),
      /** @type {any} */ (actor),
      { id: own.deviceId, app: "field-android" },
      operation,
      "invalid_request",
    ),
  ).toBe(true);
  return (
    await h.db`select id from op_refusals where client_op_id=${operation.clientOpId}`
  )[0].id;
}

/** Exercise the real operator executable against the disposable lane fixture.
 * @param {string[]} ids */
async function recoverLocationCli(ids) {
  const proc = Bun.spawn(
    [process.execPath, "scripts/recover-store-locations.js", "--apply", ...ids],
    {
      cwd: `${import.meta.dir}/..`,
      env: { ...process.env, DATABASE_URL: h.dbUrl },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const [exit, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  expect(stderr).toBe("");
  expect(exit).toBe(0);
  return stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}

test("SP-0251 recovery CLI replays two kept readings unchanged, keeps the best pin, and is safe to repeat or race with a phone resend", async () => {
  const { own, outletId, operation } = await revisedLocationCapture(true);
  const second = {
    ...operation,
    clientOpId: crypto.randomUUID(),
    payload: {
      ...operation.payload,
      location: { ...operation.payload.location, accuracyMeters: 5.6 },
    },
  };
  const ids = [
    await keptLocation(own, operation),
    await keptLocation(own, second),
  ];
  const before =
    await h.db`select * from customer_profiles where outlet_id=${outletId}`;
  const kept =
    await h.db`select id,payload from op_refusals where id=any(${h.db.array(ids, "UUID")}) order by id`;
  expect((await recoverLocationCli(ids)).map((r) => r.status)).toEqual([
    "applied",
    "applied",
  ]);
  const [best] =
    await h.db`select * from outlet_pins where outlet_id=${outletId} and status='pending'`;
  expect(best.source).toBe("field-gps");
  expect(best.evidence_note).toContain("5.6");
  expect(
    (
      await h.db`select pin_id from outlet_enrolments where outlet_id=${outletId}`
    )[0].pin_id,
  ).toBe(best.id);
  expect(
    await h.db`select * from customer_profiles where outlet_id=${outletId}`,
  ).toEqual(before);
  expect(
    (
      await h.db`select count(*)::int n from outlet_enrolments where outlet_id=${outletId}`
    )[0].n,
  ).toBe(1);
  expect((await recoverLocationCli(ids)).map((r) => r.status)).toEqual([
    "duplicate",
    "duplicate",
  ]);
  expect((await own.pushOperation(operation)).status).toBe("duplicate");
  expect(
    await h.db`select id,payload from op_refusals where id=any(${h.db.array(ids, "UUID")}) order by id`,
  ).toEqual(kept);
  expect(
    (
      await h.db`select count(*)::int n from op_refusals where id=any(${h.db.array(ids, "UUID")}) and resolved_at is not null`
    )[0].n,
  ).toBe(2);
  expect(
    (
      await h.db`select count(*)::int n from store_location_tags where outlet_id=${outletId}`
    )[0].n,
  ).toBe(2);
  expect(
    (
      await h.db`select count(*)::int n from audit_logs where action='SP-0251.location.recover' and entity_id=any(${h.db.array(ids, "TEXT")})`
    )[0].n,
  ).toBe(2);
  const raced = { ...second, clientOpId: crypto.randomUUID() };
  const raceId = await keptLocation(own, raced);
  const results = await Promise.all([
    recoverStoreLocationRefusal(h.db, raceId),
    own.pushOperation(raced),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual(["applied", "duplicate"]);
  expect(
    (
      await h.db`select count(*)::int n from store_location_tags where outlet_id=${outletId}`
    )[0].n,
  ).toBe(3);
  expect(
    (
      await h.db`select count(*)::int n from outlet_pins where outlet_id=${outletId} and status='pending'`
    )[0].n,
  ).toBe(1);
}, 120000);

test("SP-0251 recovery retains invalid GPS and enforces current owner, phone, scope and office pin guards", async () => {
  const { own, outletId, operation } = await revisedLocationCapture(true);
  for (const location of [
    { ...operation.payload.location, provider: "network" },
    { ...operation.payload.location, mockSignal: true },
    { ...operation.payload.location, accuracyMeters: 501 },
    {
      ...operation.payload.location,
      fixTime: operation.payload.deviceTime - 120001,
    },
    { ...operation.payload.location, latitude: 91 },
  ]) {
    const bad = {
      ...operation,
      clientOpId: crypto.randomUUID(),
      payload: { ...operation.payload, location },
    };
    const id = await keptLocation(own, bad);
    expect((await recoverStoreLocationRefusal(h.db, id)).status).toBe(
      "rejected",
    );
    expect(
      (await h.db`select resolved_at from op_refusals where id=${id}`)[0]
        .resolved_at,
    ).toBeNull();
  }
  const expiredAt = Date.now() - 8 * 86400000;
  const unknownCapture = crypto.randomUUID();
  const invalidOperations = [
    { ...operation, dependsOn: [...operation.dependsOn, crypto.randomUUID()] },
    {
      ...operation,
      clientTime: expiredAt,
      payload: {
        ...operation.payload,
        deviceTime: expiredAt,
        location: { ...operation.payload.location, fixTime: expiredAt },
      },
    },
    {
      ...operation,
      dependsOn: [unknownCapture],
      payload: { ...operation.payload, captureId: unknownCapture },
    },
  ];
  for (const invalid of invalidOperations) {
    const bad = { ...invalid, clientOpId: crypto.randomUUID() };
    const badId = await keptLocation(own, bad);
    expect((await recoverStoreLocationRefusal(h.db, badId)).status).toBe(
      "rejected",
    );
    expect(
      (await h.db`select resolved_at from op_refusals where id=${badId}`)[0]
        .resolved_at,
    ).toBeNull();
  }
  const id = await keptLocation(own, operation);
  const stranger = await fieldRep();
  await h.db`update op_refusals set profile_id=${stranger.profileId} where id=${id}`;
  await expect(recoverStoreLocationRefusal(h.db, id)).rejects.toThrow(
    "owner is no longer available",
  );
  await h.db`update op_refusals set profile_id=${own.profileId},device_id=${stranger.deviceId} where id=${id}`;
  await expect(recoverStoreLocationRefusal(h.db, id)).rejects.toThrow();
  await h.db`update op_refusals set device_id=${own.deviceId} where id=${id}`;
  for (const status of ["suspended", "revoked"]) {
    await h.db`update registered_devices set status=${status} where id=${own.deviceId}`;
    await expect(recoverStoreLocationRefusal(h.db, id)).rejects.toThrow();
  }
  await h.db`update registered_devices set status='active' where id=${own.deviceId}`;
  await h.db`update profiles set status='disabled' where id=${own.profileId}`;
  await expect(recoverStoreLocationRefusal(h.db, id)).rejects.toThrow();
  await h.db`update profiles set status='active' where id=${own.profileId}`;
  await h.db`update outlets set custodian_org_unit_id=${rowId("org_units", "territory-1")} where id=${outletId}`;
  expect((await recoverStoreLocationRefusal(h.db, id)).status).toBe("rejected");
  expect(
    (
      await h.db`select count(*)::int n from store_location_tags where outlet_id=${outletId}`
    )[0].n,
  ).toBe(0);
  expect(
    (await h.db`select resolved_at from op_refusals where id=${id}`)[0]
      .resolved_at,
  ).toBeNull();
  await h.db`update outlets set custodian_org_unit_id=${rowId("org_units", "territory-0")} where id=${outletId}`;
  expect(
    (
      await locationOffice("manager", "/api/v1/masters/stores/location", {
        outletId,
        latitude: 10.32,
        longitude: 123.91,
      })
    ).status,
  ).toBe(200);
  expect((await recoverStoreLocationRefusal(h.db, id)).status).toBe("applied");
  const confirmed =
    await h.db`select latitude,longitude from outlet_pins where outlet_id=${outletId} and status='verified'`;
  expect(confirmed).toHaveLength(1);
  expect(confirmed[0]).toMatchObject({ latitude: 10.32, longitude: 123.91 });
  expect(
    (
      await h.db`select count(*)::int n from store_location_tags where outlet_id=${outletId}`
    )[0].n,
  ).toBe(0);
  // Same operation ID cannot acquire different bytes after recovery.
  expect(
    (
      await own.pushOperation({
        ...operation,
        payload: {
          ...operation.payload,
          location: { ...operation.payload.location, latitude: 10.4 },
        },
      })
    ).code,
  ).toBe("idempotency_conflict");
}, 120000);

test("SP-0251 legacy Android capture keeps original bytes and receives its later reading before office approval", async () => {
  const legacy = await fieldRep();
  const config = (await legacy.get("/api/v1/masters/census-config")).body;
  const sub = config.subchannels[0];
  const p = capture({
    location: null,
    channelId: sub.data.channelId,
    subchannelId: sub.id,
    estimatedClass: "C",
  });
  delete p.customer;
  expect((await legacy.push(p)).status).toBe("applied");
  const tag = {
    captureId: p.captureId,
    deviceTime: Date.now(),
    location: capture().location,
  };
  expect(
    (await legacy.push(tag, crypto.randomUUID(), "store.location")).status,
  ).toBe("applied");
  expect(
    (
      await h.db`select latitude from census_captures where id=${p.captureId}`
    )[0].latitude,
  ).toBeNull();
  const queue = await locationOffice("manager", "/api/v1/masters/census-queue");
  expect(
    queue.body.rows.find((/** @type {any} */ r) => r.id === p.captureId),
  ).toMatchObject({
    latitude: tag.location.latitude,
    location_status: "verified",
  });
  const approved = await locationOffice(
    "manager",
    "/api/v1/masters/census/review",
    { captureId: p.captureId, decision: "accept", reason: "Store checked" },
  );
  expect(approved.status).toBe(200);
  expect(
    (
      await h.db`select latitude from outlet_pins where outlet_id=${approved.body.outletId} and status='verified'`
    )[0].latitude,
  ).toBe(tag.location.latitude);
}, 120000);

test("Add customer capture becomes a prospect customer with a complete pending profile; replay is idempotent", async () => {
  const p = capture();
  // SP-0240: the names entered separately on the phone reach the same canonical record.
  p.customer = {
    ...p.customer,
    firstName: "Aling Nena",
    middleName: "",
    lastName: "Store",
    salesPartnerCode: "SOMEONE-ELSE",
  };
  const opId = crypto.randomUUID();
  const first = await rep.push(p, opId);
  if (first.status !== "applied") console.log(JSON.stringify(first));
  expect(first.status).toBe("applied");
  const [enrolment] =
    await h.db`select outlet_id,status from outlet_enrolments where client_request_id=${p.captureId}`;
  expect(enrolment.status).toBe("pending");
  const c = await readCustomer(h.db, enrolment.outlet_id);
  expect(c).toMatchObject({
    firstName: "Aling Nena",
    middleName: null,
    lastName: "Store",
    customerName: "Store, Aling Nena",
    tradeName: "Nena's",
    completeness: "complete",
    enrolmentStatus: "provisional",
    distributionChannelCode: "41",
    customerGroup1Code: "RSF",
    customerGroup2Code: "RSS",
    barangayName: "Apas",
    postalCode: "6000",
    pinStatus: "pending",
  });
  expect(c.shipTos[0]).toMatchObject({
    sameAsCustomer: true,
    contactPerson: "Nena Cruz",
  });
  // SP-0252: Sales Partner = the salesman who added it, always; a value the phone sends is ignored.
  const [me] =
    await h.db`select coalesce(employee_code,id::text) as code from profiles where user_id=${rep.userId}`;
  expect(c.salesPartnerCode).toBe(me.code);
  expect(c.salesPartnerName).toBe("Capture rep");
  // No census review row: CDMs review it directly as a customer.
  expect(
    (await h.db`select 1 from census_captures where id=${p.captureId}`).length,
  ).toBe(0);
  const again = await rep.push(p, opId);
  expect(["applied", "duplicate"]).toContain(again.status);
  expect(
    (
      await h.db`select count(*)::int n from outlet_enrolments where client_request_id=${p.captureId}`
    )[0].n,
  ).toBe(1);
});

test("SP-0256 customer profiling saves without a photo and replays without adding files", async () => {
  for (const photoJpegBase64 of [undefined, null, ""]) {
    const p = capture({ photoJpegBase64 });
    const op = crypto.randomUUID();
    const [{ n: before }] = await h.db`select count(*)::int n from files`;
    const saved = await rep.push(p, op);
    expect(saved.status).toBe("applied");
    const [e] =
      await h.db`select id,outlet_id,status,pin_id from outlet_enrolments where client_request_id=${p.captureId}`;
    expect(e.status).toBe("pending");
    expect(await readCustomer(h.db, e.outlet_id)).toMatchObject({
      customerName: p.customer.customerName,
      completeness: "complete",
    });
    expect(
      await h.db`select file_id from outlet_enrolment_photos where outlet_enrolment_id=${e.id}`,
    ).toHaveLength(0);
    const [pin] =
      await h.db`select evidence_storage_id from outlet_pins where id=${e.pin_id}`;
    expect(pin.evidence_storage_id).toBeNull();
    expect((await rep.push(p, op)).status).toBe("duplicate");
    // Also exercise the capture-level replay with a fresh operation identifier.
    expect((await rep.push(p)).status).toBe("applied");
    expect((await h.db`select count(*)::int n from files`)[0].n).toBe(before);
    expect(
      await h.db`select id from outlet_enrolments where client_request_id=${p.captureId}`,
    ).toHaveLength(1);
  }
});

test("SP-0256 supplied storefront photos still require a real bounded JPEG", async () => {
  for (const photoJpegBase64 of [
    false,
    "not-base64",
    Buffer.from([255, 216, 255, 217]).toString("base64"),
    Buffer.alloc(160 * 1024 + 1).toString("base64"),
  ]) {
    const p = capture({ photoJpegBase64 });
    expect((await rep.push(p)).status).toBe("rejected");
    expect(
      await h.db`select id from outlet_enrolments where client_request_id=${p.captureId}`,
    ).toHaveLength(0);
  }
});

test("SP-0243 weak, old and absent location save through signed sync, including delayed send and replay", async () => {
  const at = Date.now() - 3 * 86400000;
  const weak = {
    ...capture().location,
    accuracyMeters: 500,
    fixTime: at - 1800000,
  };
  for (const location of [
    weak,
    null,
    undefined,
    { ...weak, fixTime: at - 1800001 },
    { ...weak, accuracyMeters: 501 },
  ]) {
    const p = capture({ deviceTime: at, location });
    const opId = crypto.randomUUID();
    expect((await rep.push(p, opId)).status).toBe("applied");
    const [e] =
      await h.db`select * from outlet_enrolments where client_request_id=${p.captureId}`;
    const customer = await readCustomer(h.db, e.outlet_id);
    expect(customer.customerName).toBe(p.customer.customerName);
    if (location === weak) {
      expect(customer.latitude).toBe(weak.latitude);
      expect(customer.pinStatus).toBe("pending");
      expect(e.location_evidence).toEqual(weak);
    } else {
      expect(e.pin_id).toBeNull();
      expect(customer.latitude).toBeNull();
      expect(customer.longitude).toBeNull();
      expect(customer.pinStatus).toBeNull();
      expect(customer.completeness).toBe("complete");
      expect(
        (await h.db`select id from outlet_pins where outlet_id=${e.outlet_id}`)
          .length,
      ).toBe(0);
    }
    expect(["applied", "duplicate"]).toContain(
      (await rep.push(p, opId)).status,
    );
    expect(
      (
        await h.db`select count(*)::int n from outlet_enrolments where client_request_id=${p.captureId}`
      )[0].n,
    ).toBe(1);
  }
  for (const location of [
    { ...weak, latitude: 91 },
    { ...weak, mockSignal: true },
  ]) {
    expect((await rep.push(capture({ deviceTime: at, location }))).status).toBe(
      "rejected",
    );
  }
});

test("SP-0246 signed field captures keep a complete profile with blank or unlisted ZIPs in Laua-An", async () => {
  const own = await fieldRep();
  const [town] =
    await h.db`select m.code,m.region_code,m.province_code,b.code as barangay_code from ph_municipalities m join ph_barangays b on b.municipality_code=m.code where m.name='Laua-An' order by b.code limit 1`;
  for (const postalCode of ["", "9999", "0123"]) {
    const p = capture();
    Object.assign(p.customer, {
      regionCode: town.region_code,
      provinceCode: town.province_code,
      municipalityCode: town.code,
      barangayCode: town.barangay_code,
      postalCode,
    });
    const op = crypto.randomUUID();
    expect((await own.push(p, op)).status).toBe("applied");
    const [enrolment] =
      await h.db`select outlet_id from outlet_enrolments where client_request_id=${p.captureId}`;
    const stored = await readCustomer(h.db, enrolment.outlet_id);
    expect(stored).toMatchObject({
      postalCode: postalCode || null,
      completeness: "complete",
      fieldMissing: null,
    });
    expect((await own.push(p, op)).status).toBe("duplicate");
    expect((await readCustomer(h.db, enrolment.outlet_id)).postalCode).toBe(
      postalCode || null,
    );
  }
});

test("SP-0260 signed Android captures preserve 4 and 5-digit TIN branch codes", async () => {
  const own = await fieldRep();
  for (const [tin, expected] of [
    ["001-002-003-0012", "001-002-003-0012"],
    ["0010020030012", "001-002-003-0012"],
    ["001-002-003-00123", "001-002-003-00123"],
    ["00100200300123", "001-002-003-00123"],
  ]) {
    const p = capture();
    p.customer.tin = tin;
    const op = crypto.randomUUID();
    const result = await own.push(p, op);
    expect(result.status).toBe("applied");
    const stored = await readCustomer(h.db, result.ack.entityId);
    expect(stored.tin).toBe(expected);
    expect(stored.completeness).toBe("complete");
    expect(stored.fieldMissing).toBeNull();
    expect((await own.push(p, op)).status).toBe("duplicate");
    expect((await readCustomer(h.db, stored.id)).tin).toBe(expected);
  }
});

test("SP-0184 agents submit complete profiles directly for manager review, approval or rejection without Admin edits", async () => {
  const password = "sp184-reviewer-test-only-password";
  const email = `cdm-${crypto.randomUUID()}@example.com`;
  const userId = await createUser(h, email, password);
  const unitId = rowId("org_units", "territory-0");
  const [profile] =
    await h.db`insert into profiles(user_id,auth_subject,name,email,role,status,org_unit_id)
    values(${userId},${userId},'Sample CDM',${email},'manager','active',${unitId}) returning id`;
  await h.db`insert into employee_assignments(profile_id,org_unit_id,role,effective_from,actor_subject,reason)
    values(${profile.id},${unitId},'manager',${new Date(0)},${userId},'SP-0184 reviewer fixture')`;
  const signIn = await h.fetch("/api/auth/sign-in", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  expect(signIn.status).toBe(200);
  const cookie = signIn.headers.get("set-cookie")?.split(";")[0] ?? "";
  for (const decision of ["approve", "reject"]) {
    const p = capture({
      photoJpegBase64: decision === "approve" ? undefined : photo,
    });
    const adp = decision === "reject";
    const fields = {
      ...p.customer,
      registeredName: "Sample Enrollment Inc",
      tin: "123456789",
      taxClassificationCode: "1",
      countryCode: "PH",
      salesOfficeCode: "100",
      paymentTermsCode: "0003",
      creditLimit: "12345.67",
      pricingProcedureCode: "2",
      deliveringPlantCode: "1000",
      ...(adp
        ? {
            distributionChannelCode: "40",
            customerGroup1Code: "ADP",
            customerGroup2Code: "DAW",
            distributorCode: "SAMPLE-D",
            distributorName: "Sample Distributor",
            distributorCustomerCode: "SAMPLE-C",
            distributionMode: "Sample mode",
            subDistributorCode: "SAMPLE-S",
            subDistributorName: "Sample Sub Distributor",
            distributorSalesman: "Sample Rep",
            distributorSalesmanCode: "SAMPLE-R",
            truckServing: "Sample Truck",
            truckCode: "SAMPLE-T",
            distributorHub: "Sample Hub",
            clusterNo: "1",
            clusterName: "Sample Cluster",
          }
        : {}),
      shipTos: [
        {
          sameAsCustomer: false,
          shipToParty: "Sample Delivery Warehouse",
          shipToAddress: "99 Delivery Road",
          contactPerson: "Sample Receiver",
          mobileNo: "09175550202",
          email: "delivery@example.ph",
        },
      ],
    };
    p.customer = fields;
    expect((await rep.push(p)).status).toBe("applied");
    const [enrolment] =
      await h.db`select outlet_id,status from outlet_enrolments where client_request_id=${p.captureId}`;
    expect(enrolment.status).toBe("pending");
    const c = await readCustomer(h.db, enrolment.outlet_id);
    expect(c).toMatchObject({
      completeness: "complete",
      enrolmentStatus: "provisional",
      taxClassificationCode: "1",
      salesOfficeCode: "100",
      paymentTermsCode: "0003",
      creditLimit: 12345.67,
      pricingProcedureCode: "2",
      deliveringPlantCode: "1000",
    });
    expect(c.shipTos[0]).toMatchObject(fields.shipTos[0]);
    const visible = await h.fetch(`/api/v1/customers/${c.id}`, {
      headers: { cookie },
    });
    expect(visible.status).toBe(200);
    expect(await visible.json()).toMatchObject({
      ...fields,
      creditLimit: 12345.67,
      tin: "123-456-789",
    });
    if (adp)
      for (const [key, value] of Object.entries(fields).filter(
        ([key]) => key.startsWith("distributor") || key.startsWith("cluster"),
      ))
        expect(c[key]).toBe(value);
    expect(
      (await h.db`select 1 from outlet_customer_links where outlet_id=${c.id}`)
        .length,
    ).toBe(0);
    // Agents supply the details but cannot decide them, even when the profile is complete.
    for (const action of ["approve", "reject"])
      expect(
        (
          await rep.post(`/api/v1/customers/${c.id}/${action}`, {
            reason: "Sample review",
          })
        ).status,
      ).toBe(403);
    // The CDM does not perform a PUT/complete step: directly reviews the submitted record.
    const reviewed = await h.fetch(`/api/v1/customers/${c.id}/${decision}`, {
      method: "POST",
      headers: {
        cookie,
        "content-type": "application/json",
        "idempotency-key": crypto.randomUUID(),
      },
      body: JSON.stringify({ reason: "Sample CDM verification" }),
    });
    const body = /** @type {any} */ (await reviewed.json());
    expect({ status: reviewed.status, code: body.code }).toMatchObject({
      status: 200,
    });
    expect(body.enrolmentStatus).toBe(
      decision === "approve" ? "approved" : "rejected",
    );
    const stored = await readCustomer(h.db, c.id);
    expect(stored.enrolmentStatus).toBe(body.enrolmentStatus);
    expect(stored.shipTos[0]).toMatchObject(fields.shipTos[0]);
    const [review] =
      await h.db`select decided_by from outlet_enrolments where outlet_id=${c.id}`;
    expect(review.decided_by).toBe(userId);
    expect(
      (await h.db`select 1 from outlet_customer_links where outlet_id=${c.id}`)
        .length,
    ).toBe(decision === "approve" ? 1 : 0);
  }
});

test("SP-0188 missing agent fields are kept as an incomplete customer for the office, never refused", async () => {
  const keepRep = await fieldRep();
  for (const key of [
    "registeredName",
    "mobileNo",
    "regionCode",
    "distributionChannelCode",
    "customerGroupCode",
    "typeOfBusiness",
  ]) {
    for (const blank of [undefined, null, " "]) {
      const p = capture();
      const customer = { ...p.customer, [key]: blank };
      if (blank === undefined) delete customer[key];
      const r = await keepRep.push({ ...p, customer });
      expect(r).toMatchObject({ status: "applied" });
      const c = await readCustomer(h.db, r.ack.entityId);
      const required =
        key === "registeredName" ||
        key === "regionCode" ||
        key === "distributionChannelCode";
      expect(c.completeness).toBe(required ? "draft" : "complete");
      expect(c.enrolmentStatus).toBe("provisional");
      if (required) {
        expect(c.fieldMissing.map((/** @type {any} */ m) => m.field)).toContain(
          key === "regionCode"
            ? "provinceCode"
            : key === "distributionChannelCode"
              ? "customerGroup1Code"
              : key,
        );
        expect(c.fieldSubmitted.customerName).toBe("Aling Nena Store");
      } else expect(c.fieldMissing).toBeNull();
    }
  }
  // A blank top-level contact is kept too.
  const r = await keepRep.push(capture({ ownerName: " " }));
  expect(r.status).toBe("applied");
}, 120000);

test("SP-0183 a valid Services customer needs no groups or optional fields; SP-0184 has no office completion", async () => {
  const p = capture();
  const customer = { ...p.customer, distributionChannelCode: "50" };
  delete customer.customerGroup1Code;
  delete customer.customerGroup2Code;
  delete customer.tradeName;
  const r = await rep.push({ ...p, customer });
  expect(r.status).toBe("applied");
  const c = await readCustomer(h.db, r.ack.entityId);
  expect(c).toMatchObject({
    registeredName: "Aling Nena Store Inc.",
    distributionChannelCode: "50",
    completeness: "complete",
  });
});

test("SP-0255 signed Android captures without Street 1 stay complete and retain coordinates", async () => {
  const phone = await fieldRep();
  for (const street1 of [undefined, null, "", " \t "]) {
    const p = capture();
    p.customer = { ...p.customer, street1 };
    const result = await phone.push(p);
    expect(result.status, JSON.stringify(result)).toBe("applied");
    const stored = await readCustomer(h.db, result.ack.entityId);
    expect(stored).toMatchObject({
      street1: null,
      completeness: "complete",
      enrolmentStatus: "provisional",
    });
    expect(stored.fieldMissing ?? []).toEqual([]);
    expect(stored.latitude).toBe(p.location.latitude);
    expect(stored.longitude).toBe(p.location.longitude);
    expect(stored.customerAddress).toContain("Apas");
  }
});

test("SP-0188 a value that fails a format or list check is dropped from the record and kept in the agent's copy", async () => {
  const p = capture();
  p.customer = {
    ...p.customer,
    customerGroup1Code: "NOPE",
    mobileNo: "12345",
    shipTos: [
      {
        sameAsCustomer: false,
        shipToParty: "Sample Warehouse",
        shipToAddress: "99 Delivery Road",
        contactPerson: "Sample Receiver",
        mobileNo: "not a phone",
      },
    ],
  };
  const r = await rep.push(p);
  expect(r.status).toBe("applied");
  const c = await readCustomer(h.db, r.ack.entityId);
  expect(c).toMatchObject({
    completeness: "draft",
    customerGroup1Code: null,
    mobileNo: null,
    registeredName: "Aling Nena Store Inc.",
    distributionChannelCode: "41",
  });
  expect(c.shipTos[0]).toMatchObject({
    shipToParty: "Sample Warehouse",
    mobileNo: null,
  });
  expect(c.fieldSubmitted).toMatchObject({
    customerGroup1Code: "NOPE",
    mobileNo: "12345",
  });
  expect(c.fieldSubmitted.shipTos[0].mobileNo).toBe("not a phone");
  const missing = c.fieldMissing.map((/** @type {any} */ m) => m.field);
  expect(missing).toContain("customerGroup1Code");
  expect(missing).toContain("mobileNo");
});

test("SP-0188 a pre-SP-0183 payload (name at the top level, few customer fields) is applied once as incomplete", async () => {
  const p = capture();
  // Older Field builds: `name` on the capture, a short customer object, an extra key.
  p.customer = { tradeName: "Nena's", salesOrgCode: "1000", oldBuildKey: "x" };
  const opId = crypto.randomUUID();
  const first = await rep.push(p, opId);
  expect(first.status).toBe("applied");
  const c = await readCustomer(h.db, first.ack.entityId);
  expect(c).toMatchObject({
    customerName: "Aling Nena Store",
    tradeName: "Nena's",
    completeness: "draft",
    enrolmentStatus: "provisional",
    pinStatus: "pending",
  });
  expect(c.fieldSubmitted).toMatchObject({ oldBuildKey: "x" });
  expect(c.fieldMissing.map((/** @type {any} */ m) => m.field)).toEqual([
    "registeredName",
  ]);
  // The office list shows it as incomplete from the field app.
  const [enrol] =
    await h.db`select status from outlet_enrolments where client_request_id=${p.captureId}`;
  expect(enrol.status).toBe("pending");
  // Resent: duplicate, no second customer.
  const again = await rep.push(p, opId);
  expect(again.status).toBe("duplicate");
  const [n] =
    await h.db`select count(*)::int n from outlet_enrolments where client_request_id=${p.captureId}`;
  expect(n.n).toBe(1);
  // Same capture under a new op id (phone retried after a lost answer): still one customer.
  expect((await rep.push(p)).status).toBe("applied");
  const [m] =
    await h.db`select count(*)::int n from outlet_enrolments where client_request_id=${p.captureId}`;
  expect(m.n).toBe(1);
});

/** @param {string} role */
async function draftOffice(role) {
  const email = `draft-office-${crypto.randomUUID()}@example.com`,
    password = "SP0244-sample-office-only";
  const user = await createUser(h, email, password),
    unit = rowId("org_units", "territory-0");
  const [p] =
    await h.db`insert into profiles(user_id,auth_subject,name,email,role,status,org_unit_id) values(${user},${user},'Draft office',${email},${role},'active',${unit}) returning id`;
  await h.db`insert into employee_assignments(profile_id,org_unit_id,role,effective_from,actor_subject,reason) values(${p.id},${unit},${role},${new Date(0)},${user},'SP-0244 sample office')`;
  const login = await h.fetch("/api/auth/sign-in", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  expect(login.status).toBe(200);
  const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
  return {
    /** @param {string} path @param {any} [body] */
    request: async (path, body) => {
      const r = await h.fetch(path, {
        method: body ? "POST" : "GET",
        headers: { cookie, "content-type": "application/json" },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return { status: r.status, body: /** @type {any} */ (await r.json()) };
    },
  };
}

test("SP-0244 incomplete drafts are visible to office roles but never approvable", async () => {
  const own = await fieldRep(),
    admin = await draftOffice("admin");
  const first = crypto.randomUUID(),
    second = crypto.randomUUID();
  const draft = {
    draftId: first,
    revision: 1,
    action: "save",
    deviceTime: Date.now(),
    profile: {
      form: {
        registeredName: "SP244 unfinished",
        email: "unfinished@",
        mobileNo: "09",
      },
      details: { creditLimit: "1." },
      sameAsCustomer: false,
    },
  };
  const [before] = await h.db`select count(*)::int n from outlets`;
  const op = crypto.randomUUID();
  expect((await own.push(draft, op, "census.draft")).status).toBe("applied");
  expect((await own.push(draft, op, "census.draft")).status).toBe("duplicate");
  expect(
    (
      await own.push(
        { ...draft, draftId: second, profile: {} },
        undefined,
        "census.draft",
      )
    ).status,
  ).toBe("applied");
  for (const reader of [
    admin,
    await draftOffice("approver"),
    await draftOffice("manager"),
  ]) {
    const r = await reader.request("/api/v1/customers/drafts");
    expect(r.status).toBe(200);
    expect(
      r.body.rows.filter((/** @type {any} */ d) =>
        [first, second].includes(d.id),
      ),
    ).toHaveLength(2);
    expect(
      r.body.rows.find((/** @type {any} */ d) => d.id === first),
    ).toMatchObject({
      status: "draft",
      canApprove: false,
      profile: draft.profile,
    });
  }
  expect((await own.get("/api/v1/customers/drafts")).status).toBe(403);
  expect(
    (await (await draftOffice("viewer")).request("/api/v1/customers/drafts"))
      .status,
  ).toBe(403);
  expect((await h.db`select count(*)::int n from outlets`)[0].n).toBe(before.n);
  const queue = await admin.request(
    "/api/v1/customers?awaitingApproval=true&limit=100",
  );
  expect(queue.status).toBe(200);
  expect(
    queue.body.rows.some((/** @type {any} */ d) =>
      [first, second].includes(d.id),
    ),
  ).toBe(false);
  expect(
    (await admin.request(`/api/v1/customers/${first}/approve`, {})).status,
  ).toBe(404);
  expect(
    (
      await h.db`select 1 from outlet_enrolments where client_request_id=${first}`
    ).length,
  ).toBe(0);
  expect(
    (
      await own.push(
        {
          ...draft,
          revision: 3,
          profile: { form: { registeredName: "SP244 edited" } },
        },
        undefined,
        "census.draft",
      )
    ).status,
  ).toBe("applied");
  expect(
    (await own.push({ ...draft, revision: 2 }, undefined, "census.draft"))
      .status,
  ).toBe("applied");
  expect(
    (await admin.request("/api/v1/customers/drafts")).body.rows.find(
      (/** @type {any} */ d) => d.id === first,
    ).profile.form.registeredName,
  ).toBe("SP244 edited");
  expect(
    (
      await own.push(
        { ...draft, revision: 4, action: "discard" },
        undefined,
        "census.draft",
      )
    ).status,
  ).toBe("applied");
  expect((await own.push(draft, undefined, "census.draft")).status).toBe(
    "applied",
  );
  const rows = (await admin.request("/api/v1/customers/drafts")).body.rows;
  expect(rows.some((/** @type {any} */ d) => d.id === first)).toBe(false);
  expect(rows.some((/** @type {any} */ d) => d.id === second)).toBe(true);
});

test("SP-0244 final submission closes its draft transactionally; late saves cannot reopen it", async () => {
  const own = await fieldRep(),
    draftId = crypto.randomUUID();
  const draft = {
    draftId,
    revision: 1,
    action: "save",
    deviceTime: Date.now(),
    profile: {},
  };
  expect((await own.push(draft, undefined, "census.draft")).status).toBe(
    "applied",
  );
  expect(
    (
      await own.push(
        capture({ customerDraftId: draftId, photoJpegBase64: "bad" }),
      )
    ).status,
  ).toBe("rejected");
  expect(
    (
      await h.db`select status from customer_enrollment_drafts where device_id=${own.deviceId} and draft_id=${draftId}`
    )[0].status,
  ).toBe("draft");
  expect((await own.push(capture({ customerDraftId: draftId }))).status).toBe(
    "applied",
  );
  expect(
    (await own.push({ ...draft, revision: 100 }, undefined, "census.draft"))
      .status,
  ).toBe("applied");
  expect(
    (
      await h.db`select status from customer_enrollment_drafts where device_id=${own.deviceId} and draft_id=${draftId}`
    )[0].status,
  ).toBe("submitted");
  const neverShared = crypto.randomUUID();
  expect(
    (await own.push(capture({ customerDraftId: neverShared }))).status,
  ).toBe("applied");
  expect(
    (
      await own.push(
        { ...draft, draftId: neverShared },
        undefined,
        "census.draft",
      )
    ).status,
  ).toBe("applied");
  expect(
    (
      await h.db`select status from customer_enrollment_drafts where device_id=${own.deviceId} and draft_id=${neverShared}`
    )[0].status,
  ).toBe("submitted");
});

test("SP-0244 draft, submit, correct, approve keep separate lists and lock the approved profile", async () => {
  const own = await fieldRep(),
    office = await draftOffice("admin");
  const draftId = crypto.randomUUID(),
    otherId = crypto.randomUUID();
  for (const id of [draftId, otherId])
    expect(
      (
        await own.push(
          {
            draftId: id,
            revision: 1,
            action: "save",
            deviceTime: Date.now(),
            profile: {
              form: {
                registeredName: "SP244 workflow",
                firstName: "Ana",
                email: "unfinished@",
              },
            },
          },
          undefined,
          "census.draft",
        )
      ).status,
    ).toBe("applied");
  const invalid = capture({
    customerDraftId: draftId,
    draftRevision: 1,
    submitForApproval: true,
    customer: { registeredName: "", customerName: "Ana" },
    location: null,
    photoJpegBase64: null,
  });
  expect((await own.push(invalid)).status).toBe("rejected");
  expect(
    (
      await h.db`select status from customer_enrollment_drafts where draft_id=${draftId}`
    )[0].status,
  ).toBe("draft");
  const payload = capture({
    customerDraftId: draftId,
    draftRevision: 1,
    submitForApproval: true,
    photoJpegBase64: null,
  });
  const submitted = await own.push(payload, payload.captureId);
  expect(submitted.status, JSON.stringify(submitted)).toBe("applied");
  expect((await own.push(payload, payload.captureId)).status).toBe("duplicate");
  const id = submitted.ack.entityId;
  const waiting = async () =>
    (
      await office.request(
        `/api/v1/customers?awaitingApproval=true&q=Aling&offset=0`,
      )
    ).body;
  expect((await waiting()).rows.map((/** @type {any} */ r) => r.id)).toContain(
    id,
  );
  const drafts = (await office.request("/api/v1/customers/drafts")).body.rows;
  expect(drafts.some((/** @type {any} */ r) => r.id === draftId)).toBe(false);
  expect(drafts.some((/** @type {any} */ r) => r.id === otherId)).toBe(true);
  const before = await readCustomer(h.db, id);
  expect(before.approvalRequested).toBe(true);
  // A pending correction can be saved in pieces without silently withdrawing submission.
  const corrected = await own.post(`/api/v1/customers/${id}/amend`, {
    edits: { registeredName: "" },
    expectedUpdatedAt: before.updatedAt,
  });
  expect(corrected.status, JSON.stringify(corrected.body)).toBe(200);
  expect((await readCustomer(h.db, id)).completeness).toBe("draft");
  expect((await waiting()).rows.map((/** @type {any} */ r) => r.id)).toContain(
    id,
  );
  expect(
    (await office.request(`/api/v1/customers/${id}/approve`, {})).status,
  ).toBe(422);
  const current = await readCustomer(h.db, id);
  expect(
    (
      await own.post(`/api/v1/customers/${id}/amend`, {
        edits: { registeredName: before.registeredName },
        expectedUpdatedAt: current.updatedAt,
      })
    ).status,
  ).toBe(200);
  expect(
    (await office.request(`/api/v1/customers/${id}/approve`, {})).status,
  ).toBe(200);
  expect(
    (await waiting()).rows.map((/** @type {any} */ r) => r.id),
  ).not.toContain(id);
  const approved = await own.get(`/api/v1/customers?status=active&q=Aling`);
  expect(approved.body.rows.map((/** @type {any} */ r) => r.id)).toContain(id);
  expect(
    (await own.get(`/api/v1/customers/${id}/editor`)).body.customer.canEdit,
  ).toBe(false);
  expect(
    (
      await own.post(`/api/v1/customers/${id}/amend`, {
        edits: { tradeName: "Forbidden" },
      })
    ).status,
  ).toBe(403);
  expect((await readCustomer(h.db, id)).tradeName).toBe(before.tradeName);
});

test("SP-0384 best-effort GPS submissions enter approval without a location; invalid supplied answers still refuse", async () => {
  const own = await fieldRep();
  const p = capture({
    submitForApproval: true,
    location: null,
    photoJpegBase64: null,
  });
  const retryKey = crypto.randomUUID();
  const result = await own.push(p, retryKey);
  expect(result.status, JSON.stringify(result)).toBe("applied");
  expect((await own.push(p, retryKey)).status).toBe("duplicate");
  const saved = await readCustomer(h.db, result.ack.entityId);
  expect(saved.approvalRequested).toBe(true);
  expect(saved.customerState).toBe("prospect");
  expect(saved.latitude).toBeNull();
  const pending = await own.get("/api/v1/customers?awaitingApproval=true");
  expect(pending.body.rows.map((/** @type {any} */ r) => r.id)).toContain(
    saved.id,
  );
  const unfinished = await own.get("/api/v1/customers/unfinished");
  expect(
    unfinished.body.rows.map((/** @type {any} */ r) => r.id),
  ).not.toContain(saved.id);
  const refused = await locationOffice(
    "manager",
    `/api/v1/customers/${saved.id}/approve`,
    {},
  );
  expect(refused.status).toBe(200);
  const legacyCapture = capture({
    submitForApproval: true,
    location: null,
    photoJpegBase64: null,
  });
  const legacySaved = await own.push(legacyCapture);
  expect(legacySaved.status).toBe("applied");
  const [enrollment] =
    await h.db`select id from outlet_enrolments where outlet_id=${legacySaved.ack.entityId}`;
  const legacy = await locationOffice(
    "manager",
    "/api/v1/outlets/enrolment/decide",
    {
      enrolmentId: enrollment.id,
      decision: "approved",
      reason: "Location can be added later",
    },
  );
  expect(legacy.status).toBe(200);
  const officeDrafts = await locationOffice(
    "manager",
    "/api/v1/customers/drafts",
  );
  expect(
    officeDrafts.body.rows.some((/** @type {any} */ r) => r.id === saved.id),
  ).toBe(false);
  const another = await fieldRep();
  expect(
    (await another.get("/api/v1/customers/unfinished")).body.rows.map(
      (/** @type {any} */ r) => r.id,
    ),
  ).not.toContain(saved.id);
  for (const customer of [
    { ...p.customer, email: "unfinished@" },
    { ...p.customer, registeredName: "" },
  ]) {
    const invalid = capture({ submitForApproval: true, customer });
    expect((await own.push(invalid)).status).toBe("rejected");
    expect(
      await h.db`select id from outlet_enrolments where client_request_id=${invalid.captureId}`,
    ).toHaveLength(0);
  }
});

test("SP-0300 recover a previously acknowledged no-location submission without creating another customer", async () => {
  const own = await fieldRep();
  const draftId = crypto.randomUUID();
  const p = capture({
    customerDraftId: draftId,
    draftRevision: 1,
    submitForApproval: true,
    location: null,
    photoJpegBase64: null,
  });
  const first = await own.push(p, p.captureId);
  expect(first.status).toBe("applied");
  const id = first.ack.entityId;
  // The old service withheld submission without GPS, after the phone discarded its editable copy.
  await h.db`update customer_profiles set approval_requested=false where outlet_id=${id}`;
  const state = await own.post("/api/v1/customers/draft-states", {
    draftIds: [draftId],
  });
  expect(state.body.states[0].approvalRequested).toBe(false);
  expect(
    (await own.get("/api/v1/customers/unfinished")).body.rows.map(
      (/** @type {any} */ r) => r.id,
    ),
  ).not.toContain(id);
  const recovered = (
    await own.get("/api/v1/customers/unfinished?recoverTracked=true")
  ).body.rows.find((/** @type {any} */ r) => r.id === id);
  expect(recovered.customerState).toBe("draft");
  expect(recovered.recoveryDraftId).not.toBe(draftId);
  expect(recovered.recoveryOriginalDraftIds).toContain(draftId);
  const known = await own.get(
    `/api/v1/customers/unfinished?recoverTracked=true&knownDraftIds=${draftId}`,
  );
  expect(known.body.rows.map((/** @type {any} */ r) => r.id)).not.toContain(id);
  const completed = capture({
    customerDraftId: recovered.recoveryDraftId,
    draftRevision: 1,
    submitForApproval: true,
    existingCustomerId: id,
    expectedUpdatedAt: recovered.updatedAt,
    photoJpegBase64: null,
  });
  const saved = await own.push(completed, completed.captureId);
  expect(saved.status, JSON.stringify(saved)).toBe("applied");
  expect(saved.ack.entityId).toBe(id);
  expect((await own.push(completed, completed.captureId)).status).toBe(
    "duplicate",
  );
  expect((await readCustomer(h.db, id)).fieldSubmitted).toEqual(
    recovered.fieldSubmitted,
  );
  expect((await readCustomer(h.db, id)).customerState).toBe("prospect");
  expect(
    (
      await h.db`select count(*)::int n from outlet_enrolments where proposed_by_profile_id=${own.profileId}`
    )[0].n,
  ).toBe(1);
});

test("SP-0244 older incomplete saves are drafts, not waiting or approved customers", async () => {
  const own = await fieldRep(),
    office = await draftOffice("admin");
  const result = await own.push(
    capture({
      location: null,
      photoJpegBase64: null,
      customer: {
        customerName: "SP244 older draft",
      },
    }),
  );
  expect(result.status).toBe("applied");
  const id = result.ack.entityId;
  const waiting = (
    await office.request(
      "/api/v1/customers?awaitingApproval=true&q=SP244%20older&offset=0",
    )
  ).body;
  expect(waiting.rows).toEqual([]);
  expect(waiting.total).toBe(0);
  expect(waiting.statusCounts.all).toBe(0);
  expect(
    (await office.request("/api/v1/customers/drafts")).body.rows.some(
      (/** @type {any} */ r) => r.id === id && r.canApprove === false,
    ),
  ).toBe(true);
  expect(
    (await own.get("/api/v1/customers?status=active&q=SP244%20older")).body
      .rows,
  ).toEqual([]);
  expect(
    (await own.get("/api/v1/customers/unfinished")).body.rows.map(
      (/** @type {any} */ r) => r.id,
    ),
  ).toContain(id);
  expect(
    (await office.request(`/api/v1/customers/${id}/approve`, {})).status,
  ).toBe(422);
});

test("geo national pack: keeps the existing small response and includes every barangay on request", async () => {
  const small = await rep.get("/api/v1/geography/pack");
  expect(small.body.barangays).toBeUndefined();
  const full = await rep.get("/api/v1/geography/pack?barangays=all");
  expect(full.status).toBe(200);
  expect(full.body.barangaysComplete).toBe(true);
  const rows = await h.db`select code from ph_barangays order by code`;
  expect(
    full.body.barangays.map((/** @type {any} */ r) => r.code).sort(),
  ).toEqual(rows.map((/** @type {any} */ r) => r.code));
  const towns = new Set(
    full.body.municipalities.map((/** @type {any} */ r) => r.code),
  );
  expect(
    full.body.barangays.every((/** @type {any} */ r) =>
      towns.has(r.municipalityCode),
    ),
  ).toBe(true);
});

test("SP-0241 customer with just identity saves without camera or location and is a visible draft", async () => {
  const own = await fieldRep();
  for (const photoJpegBase64 of [undefined, null, ""]) {
    const p = capture({
      photoJpegBase64,
      location: null,
      ownerName: "",
      ownerPhone: "",
      allowIncomplete: true,
      customer: {
        registeredName: "SP241 store",
        firstName: "Ana",
        customerName: "Ana",
        mobileNo: "partly typed",
      },
    });
    const result = await own.push(p);
    expect(result.status).toBe("applied");
    const customer = await readCustomer(h.db, result.ack.entityId);
    expect(customer).toMatchObject({
      registeredName: "SP241 store",
      customerName: "Ana",
      completeness: "draft",
      enrolmentStatus: "provisional",
    });
    expect(customer.fieldSubmitted.mobileNo).toBe("partly typed");
    expect(customer.fieldMissing.length).toBeGreaterThan(0);
    const photos =
      await h.db`select 1 from outlet_enrolment_photos ep join outlet_enrolments e on e.id=ep.outlet_enrolment_id where e.outlet_id=${customer.id}`;
    expect(photos.length).toBe(0);
    const list = await own.get(
      "/api/v1/customers?completeness=draft&q=SP241&offset=0",
    );
    expect(list.status).toBe(200);
    expect(
      list.body.rows.some((/** @type {any} */ r) => r.id === customer.id),
    ).toBe(true);
    expect(list.body.statusCounts.draft).toBe(list.body.total);
    const emptyPage = await own.get(
      "/api/v1/customers?completeness=draft&q=SP241&offset=1000",
    );
    expect(emptyPage.body.rows).toEqual([]);
    expect(emptyPage.body.statusCounts.draft).toBe(list.body.total);
  }
  const withLocation = await own.push(capture({ photoJpegBase64: undefined }));
  expect(withLocation.status).toBe("applied");
  expect(await readCustomer(h.db, withLocation.ack.entityId)).toMatchObject({
    pinStatus: "pending",
    completeness: "complete",
  });
  expect(
    (await own.push(capture({ photoJpegBase64: "broken-jpeg" }))).status,
  ).toBe("rejected");
});

test("SP-0241 missing additional required answers are saved for completion, not refused", async () => {
  const own = await fieldRep();
  const [prior] =
    await h.db`select fields from enrollment_forms where id='customer'`;
  const key = "cf_24100000000000000000000000000000";
  const fields = [
    ...prior.fields,
    {
      key,
      label: "Sample follow-up",
      kind: "text",
      choices: [],
      requiredChannels: ["41"],
      requiredTypes: [],
    },
  ];
  try {
    await h.db`update enrollment_forms set fields=${JSON.stringify(fields)}::text::jsonb where id='customer'`;
    const p = capture();
    const result = await own.push(p);
    expect(result.status).toBe("applied");
    const stored = await readCustomer(h.db, result.ack.entityId);
    expect(stored.completeness).toBe("complete");
    expect(stored.fieldMissing).toBeNull();
    expect(stored.customerName).toBe(p.customer.customerName);
  } finally {
    await h.db`update enrollment_forms set fields=${JSON.stringify(prior.fields)}::text::jsonb where id='customer'`;
  }
});

test("SP-0241 signed upload links a new Draft customer's visit, order and full collection without approval or duplicates", async () => {
  const own = await fieldRep();
  const at = Date.now() - 1000;
  const p = capture({
    deviceTime: at,
    location: null,
    photoJpegBase64: null,
    allowIncomplete: true,
    customer: {
      registeredName: "Immediate Store",
      customerName: "Ana Cruz",
      distributionChannelCode: "41",
      typeOfBusiness: "Sole Proprietor",
    },
  });
  const captureOp = p.captureId;
  const customer = await own.push(p, captureOp);
  expect(customer.status).toBe("applied");
  const outletId = customer.ack.entityId;
  const make = (
    /** @type {string} */ kind,
    /** @type {any} */ payload,
    /** @type {string[]} */ deps,
  ) => ({
    clientOpId: crypto.randomUUID(),
    opType: kind,
    clientTime: payload.deviceTime,
    dependsOn: deps,
    payload,
  });
  const start = make(
    "visit.checkIn",
    {
      clientVisitId: crypto.randomUUID(),
      plannedVisitId: null,
      outletId,
      serviceDate: todayManila(),
      deviceTime: at + 1,
      location: null,
      intents: ["sell", "collect"],
      unplannedReason: "Newly enrolled customer",
    },
    [captureOp],
  );
  const other = await fieldRep();
  expect(
    (
      await other.pushOperation({
        ...start,
        clientOpId: crypto.randomUUID(),
        dependsOn: [],
      })
    ).status,
  ).toBe("rejected");
  const started = await own.pushOperation(start);
  expect(started.status, JSON.stringify(started)).toBe("applied");
  const visitId = started.ack.entityId;
  const catalog = (await own.get("/api/v1/masters/census-config")).body
    .newCustomerProducts;
  expect(catalog.length).toBeGreaterThan(0);
  const order = make(
    "visit.activity",
    {
      visitId,
      deviceTime: at + 2,
      activity: {
        kind: "order_intent",
        clientOrderId: crypto.randomUUID(),
        lines: [{ productId: catalog[0].id, uom: catalog[0].uom, quantity: 1 }],
      },
    },
    [start.clientOpId],
  );
  const collected = make(
    "collection.record",
    {
      visitId,
      deviceTime: at + 3,
      amountMinor: 12500,
      currency: "PHP",
      method: "cash",
      reference: "New customer cash received",
    },
    [order.clientOpId],
  );
  for (const operation of [order, collected]) {
    const first = await own.pushOperation(operation);
    expect(first.status, JSON.stringify(first)).toBe("applied");
    expect((await own.pushOperation(operation)).status).toBe("duplicate");
  }
  const [money] =
    await h.db`select outlet_id,visit_id,customer_id,amount_minor,status from field_collections where visit_id=${visitId}`;
  expect(money).toMatchObject({
    outlet_id: outletId,
    visit_id: visitId,
    customer_id: null,
    status: "pending_review",
  });
  expect(Number(money.amount_minor)).toBe(12500);
  expect(
    (
      await h.db`select id from visit_activities where visit_id=${visitId} and activity_kind='order_intent'`
    ).length,
  ).toBe(1);
  expect(
    (await h.db`select id from field_collections where visit_id=${visitId}`)
      .length,
  ).toBe(1);
  expect((await readCustomer(h.db, outletId)).completeness).toBe("draft");
  expect(
    (
      await own.pushOperation({
        ...collected,
        clientOpId: crypto.randomUUID(),
        payload: { ...collected.payload, amountMinor: 0 },
      })
    ).status,
  ).toBe("rejected");
});

test("SP-0408 an approved new customer with no selling list still takes an unpriced order for the office", async () => {
  const password = "sp408-reviewer-test-only-password";
  const email = `cdm-${crypto.randomUUID()}@example.com`;
  const userId = await createUser(h, email, password);
  const unitId = rowId("org_units", "territory-0");
  const [manager] =
    await h.db`insert into profiles(user_id,auth_subject,name,email,role,status,org_unit_id)
    values(${userId},${userId},'Sample CDM',${email},'manager','active',${unitId}) returning id`;
  await h.db`insert into employee_assignments(profile_id,org_unit_id,role,effective_from,actor_subject,reason)
    values(${manager.id},${unitId},'manager',${new Date(0)},${userId},'SP-0408 reviewer fixture')`;
  const signIn = await h.fetch("/api/auth/sign-in", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const cookie = signIn.headers.get("set-cookie")?.split(";")[0] ?? "";
  const own = await fieldRep();
  const enrolled = capture({ name: "Sample approved new store" });
  const sent = await own.push(enrolled);
  expect(sent.status, JSON.stringify(sent)).toBe("applied");
  const outletId = sent.ack.entityId;
  const approved = await h.fetch(`/api/v1/customers/${outletId}/approve`, {
    method: "POST",
    headers: {
      cookie,
      "content-type": "application/json",
      "idempotency-key": crypto.randomUUID(),
    },
    body: JSON.stringify({ reason: "Sample approval" }),
  });
  expect(approved.status).toBe(200);
  expect(
    (
      await h.db`select 1 from call_sheet_accounts where outlet_id=${outletId} and deleted_at is null`
    ).length,
  ).toBe(0);
  const catalog = (await own.get("/api/v1/masters/census-config")).body
    .newCustomerProducts;
  // Start needs a verified pin; give the store one the way an office check would leave it.
  await h.db`update outlet_pins set status='verified',effective_from=${new Date(Date.now() - 60000)} where outlet_id=${outletId}`;
  // The phone sends the call setup it downloaded for this store.
  const [flow] =
    await h.db`select id from call_flow_definitions where channel_profile='field_selling' and effective_from<=now()
    and (effective_to is null or effective_to>now()) order by version desc limit 1`;
  /** @param {any} person */
  const orderAt = async (person) => {
    const at = Date.now() - 1000;
    const start = {
      clientOpId: crypto.randomUUID(),
      opType: "visit.checkIn",
      clientTime: at,
      dependsOn: [],
      payload: {
        clientVisitId: crypto.randomUUID(),
        plannedVisitId: null,
        outletId,
        serviceDate: todayManila(),
        deviceTime: at,
        flowDefinitionId: flow?.id,
        location: { ...enrolled.location, fixTime: at },
        intents: ["sell"],
        unplannedReason: "Approved new customer",
      },
    };
    const started = await person.pushOperation(start);
    expect(started.status, JSON.stringify(started)).toBe("applied");
    const operation = (/** @type {any[]} */ lines) => ({
      clientOpId: crypto.randomUUID(),
      opType: "visit.activity",
      clientTime: at + 1,
      dependsOn: [start.clientOpId],
      payload: {
        visitId: started.ack.entityId,
        deviceTime: at + 1,
        activity: {
          kind: "order_intent",
          clientOrderId: crypto.randomUUID(),
          lines,
        },
      },
    });
    return { visitId: started.ack.entityId, operation };
  };
  const line = { productId: catalog[0].id, uom: catalog[0].uom, quantity: 2 };
  const mine = await orderAt(own);
  // A unit the product is not sold in stays refused.
  expect(
    (await own.pushOperation(mine.operation([{ ...line, uom: "NOT-A-UNIT" }])))
      .status,
  ).toBe("rejected");
  const order = mine.operation([line]);
  const first = await own.pushOperation(order);
  expect(first.status, JSON.stringify(first)).toBe("applied");
  expect((await own.pushOperation(order)).status).toBe("duplicate");
  const [activity] =
    await h.db`select id,activity from visit_activities where visit_id=${mine.visitId} and activity_kind='order_intent'`;
  expect(activity.activity.lines).toEqual([line]);
  // The office gets it to check: nothing is priced or booked for a store with no accounting customer.
  await drainFieldOrders({ db: h.db, publish: async () => {} });
  const [queued] =
    await h.db`select status,review_code from order_intent_queue where activity_id=${activity.id}`;
  expect(queued.status).toBe("review");
  expect(queued.review_code).toBeTruthy();
  for (const table of ["field_order_captures", "field_order_pricings"])
    expect(
      (
        await h.db`select 1 from ${h.db(table)} where activity_id=${activity.id}`
      ).length,
    ).toBe(0);
  // Someone else's new customer is not opened up to other people.
  const other = await fieldRep();
  const theirs = await orderAt(other);
  expect((await other.pushOperation(theirs.operation([line]))).status).toBe(
    "rejected",
  );
});

for (const followUpGps of [false, true]) {
  test(`SP-0367 a no-location draft submits the same customer with follow-up GPS ${followUpGps}`, async () => {
    const own = await fieldRep();
    const draftId = crypto.randomUUID();
    const first = capture({
      customerDraftId: draftId,
      draftRevision: 1,
      draftIncomplete: true,
      submitForApproval: false,
      location: null,
      photoJpegBase64: null,
    });
    first.customer.shipTos = [
      { sameAsCustomer: true, contactPerson: "Nena Cruz" },
    ];
    const created = await own.push(first, first.captureId);
    expect(created.status, JSON.stringify(created)).toBe("applied");
    const id = created.ack.entityId;
    expect((await readCustomer(h.db, id)).customerState).toBe("draft");
    // The phone's automatic GPS attempt may sync while the draft is being reopened.
    if (followUpGps) {
      for (const accuracyMeters of [80, 150, 9]) {
        const tag = {
          ...capture().location,
          accuracyMeters,
          latitude: 10.3313,
        };
        const payload = {
          captureId: first.captureId,
          deviceTime: tag.fixTime,
          location: tag,
        };
        const key = crypto.randomUUID();
        expect((await own.push(payload, key, "store.location")).status).toBe(
          "applied",
        );
        expect((await own.push(payload, key, "store.location")).status).toBe(
          "duplicate",
        );
      }
    }
    const second = capture({
      customerDraftId: draftId,
      draftRevision: 2,
      draftIncomplete: false,
      submitForApproval: true,
      customerCaptureRequestId: first.captureId,
      previousCustomerRequestId: first.captureId,
      acknowledgedDuplicateIds: [id],
      customer: first.customer,
      photoJpegBase64: null,
    });
    const operation = {
      clientOpId: second.captureId,
      opType: "census.capture",
      clientTime: second.deviceTime,
      dependsOn: [first.captureId],
      payload: second,
    };
    const submitted = await own.pushOperation(operation);
    expect(submitted.status, JSON.stringify(submitted)).toBe("applied");
    expect(submitted.ack.entityId).toBe(id);
    expect((await own.pushOperation(operation)).status).toBe("duplicate");
    expect(await readCustomer(h.db, id)).toMatchObject({
      customerState: "prospect",
      approvalRequested: true,
      completeness: "complete",
      latitude: second.location.latitude,
      longitude: second.location.longitude,
    });
    expect(
      (
        await own.post("/api/v1/customers/draft-states", {
          draftIds: [draftId],
        })
      ).body.states,
    ).toEqual([
      {
        draftId,
        revision: 2,
        completeness: "complete",
        approvalRequested: true,
        canEdit: true,
      },
    ]);
    expect(
      (
        await h.db`select id from outlet_enrolments where proposed_by=${own.userId}`
      ).length,
    ).toBe(1);
  });
}

for (const correction of [
  "details before GPS",
  "details after GPS",
  "office pin",
]) {
  test(`SP-0367 follow-up GPS does not waive a conflict with ${correction}`, async () => {
    const own = await fieldRep();
    const first = capture({
      customerDraftId: crypto.randomUUID(),
      draftRevision: 1,
      submitForApproval: false,
      location: null,
      photoJpegBase64: null,
    });
    const created = await own.push(first, first.captureId);
    expect(created.status).toBe("applied");
    const id = created.ack.entityId;
    const correct = async () => {
      const result =
        correction === "office pin"
          ? await locationOffice("admin", "/api/v1/masters/stores/location", {
              outletId: id,
              latitude: 10.32,
              longitude: 123.91,
            })
          : await locationOffice("manager", `/api/v1/customers/${id}/amend`, {
              edits: { tradeName: "Office correction" },
            });
      expect(result.status, JSON.stringify(result.body)).toBe(200);
    };
    if (correction !== "details after GPS") await correct();
    const location = capture().location;
    expect(
      (
        await own.push(
          {
            captureId: first.captureId,
            deviceTime: location.fixTime,
            location,
          },
          crypto.randomUUID(),
          "store.location",
        )
      ).status,
    ).toBe("applied");
    if (correction === "details after GPS") await correct();
    const before = await readCustomer(h.db, id);
    const second = capture({
      customerDraftId: first.customerDraftId,
      draftRevision: 2,
      submitForApproval: true,
    });
    expect((await own.push(second, second.captureId)).status).toBe("rejected");
    expect(await readCustomer(h.db, id)).toEqual(before);
    expect(
      (
        await own.post("/api/v1/customers/draft-states", {
          draftIds: [first.customerDraftId],
        })
      ).body.states[0].revision,
    ).toBe(1);
  });
}

test("SP-0367 another person's GPS must not advance the original submitter's draft", async () => {
  const own = await fieldRep();
  const first = capture({
    customerDraftId: crypto.randomUUID(),
    draftRevision: 1,
    location: null,
    photoJpegBase64: null,
  });
  const created = await own.push(first, first.captureId);
  expect(created.status).toBe("applied");
  const id = created.ack.entityId;
  const [before] =
    await h.db`select customer_hash from customer_capture_revisions where profile_id=${own.profileId} and draft_id=${first.customerDraftId}`;
  const other = await fieldRep();
  const location = capture().location;
  expect(
    (
      await other.push(
        { outletId: id, deviceTime: location.fixTime, location },
        crypto.randomUUID(),
        "store.location",
      )
    ).status,
  ).toBe("applied");
  const [after] =
    await h.db`select customer_hash from customer_capture_revisions where profile_id=${own.profileId} and draft_id=${first.customerDraftId}`;
  expect(after.customer_hash).toBe(before.customer_hash);
  const second = capture({
    customerDraftId: first.customerDraftId,
    draftRevision: 2,
    submitForApproval: true,
  });
  expect((await own.push(second, second.captureId)).status).toBe("rejected");
});

test("SP-0241 editable capture revisions update one customer, finish Draft and reject office conflicts", async () => {
  const own = await fieldRep();
  const draftId = crypto.randomUUID();
  const first = capture({
    customerDraftId: draftId,
    draftRevision: 1,
    location: null,
    photoJpegBase64: null,
    customer: { customerName: "Ana Cruz" },
  });
  const created = await own.push(first, first.captureId);
  expect(created.status).toBe("applied");
  const id = created.ack.entityId;
  const state = await own.post("/api/v1/customers/draft-states", {
    draftIds: [draftId],
  });
  expect(state.body.states).toEqual([
    {
      draftId,
      revision: 1,
      completeness: "draft",
      approvalRequested: false,
      canEdit: true,
    },
  ]);
  const stranger = await fieldRep();
  expect(
    (
      await stranger.post("/api/v1/customers/draft-states", {
        draftIds: [draftId],
      })
    ).body.states,
  ).toEqual([]);
  const second = capture({ customerDraftId: draftId, draftRevision: 2 });
  const updated = await own.push(second, second.captureId);
  expect(updated.status, JSON.stringify(updated)).toBe("applied");
  expect(updated.ack.entityId).toBe(id);
  expect((await own.push(second, second.captureId)).status).toBe("duplicate");
  expect((await readCustomer(h.db, id)).completeness).toBe("complete");
  expect(
    (await own.post("/api/v1/customers/draft-states", { draftIds: [draftId] }))
      .body.states[0].completeness,
  ).toBe("complete");
  expect(
    (
      await h.db`select * from customer_capture_revisions where profile_id=(select id from profiles where user_id=${own.userId}) and draft_id=${draftId}`
    ).length,
  ).toBe(1);
  const before = await readCustomer(h.db, id);
  await h.db`update customer_profiles set street1='Office correction' where outlet_id=${id}`;
  const conflict = capture({
    customerDraftId: draftId,
    draftRevision: 3,
    location: null,
    photoJpegBase64: null,
  });
  expect((await own.push(conflict, conflict.captureId)).status).toBe(
    "rejected",
  );
  expect((await readCustomer(h.db, id)).street1).toBe("Office correction");
  expect((await readCustomer(h.db, id)).registeredName).toBe(
    before.registeredName,
  );
});

test("SP-0241 signed customer amendments save partial details once and refuse stale or foreign edits", async () => {
  const own = await fieldRep();
  const created = await own.push(
    capture({
      location: null,
      photoJpegBase64: null,
      customer: { registeredName: "Amend Store", customerName: "Ana Cruz" },
    }),
  );
  expect(created.status).toBe("applied");
  const id = created.ack.entityId;
  const current = await readCustomer(h.db, id);
  const op = {
    clientOpId: crypto.randomUUID(),
    opType: "customer.amend",
    clientTime: Date.now(),
    dependsOn: [],
    payload: {
      outletId: id,
      expectedUpdatedAt: current.updatedAt,
      edits: { mobileNo: "09175550101" },
      deviceTime: Date.now(),
    },
  };
  const stranger = await fieldRep();
  expect(
    (await stranger.pushOperation({ ...op, clientOpId: crypto.randomUUID() }))
      .status,
  ).toBe("rejected");
  expect((await own.pushOperation(op)).status).toBe("applied");
  expect((await own.pushOperation(op)).status).toBe("duplicate");
  expect((await readCustomer(h.db, id)).mobileNo).toBe("09175550101");
  expect((await readCustomer(h.db, id)).completeness).toBe("complete");
  expect(
    (
      await own.pushOperation({
        ...op,
        clientOpId: crypto.randomUUID(),
        payload: { ...op.payload, edits: { mobileNo: "09175550202" } },
      })
    ).status,
  ).toBe("rejected");
  expect((await readCustomer(h.db, id)).mobileNo).toBe("09175550101");
});

test("SP-0241 older incomplete customers page completely and join revisions without another customer", async () => {
  const own = await fieldRep();
  const other = await fieldRep();
  const original = capture({
    location: null,
    photoJpegBase64: null,
    customer: {
      registeredName: "Older unfinished store",
      customerName: "Ana Cruz",
    },
  });
  const created = await own.push(original);
  expect(created.status).toBe("applied");
  const id = created.ack.entityId;
  // Retained pre-SP-0384 state: the old service withheld submission without GPS.
  await h.db`update customer_profiles set approval_requested=false,completeness='draft' where outlet_id=${id}`;
  const before = await readCustomer(h.db, id);
  const initial = await own.get("/api/v1/customers/unfinished");
  expect(initial.status).toBe(200);
  expect(initial.body.rows.map((/** @type {any} */ r) => r.id)).toContain(id);
  expect(
    initial.body.rows.find((/** @type {any} */ r) => r.id === id).customerName,
  ).toBe("Ana Cruz");
  expect((await other.get("/api/v1/customers/unfinished")).body.rows).toEqual(
    [],
  );
  const draft = capture({
    existingCustomerId: id,
    expectedUpdatedAt: before.updatedAt,
    customerDraftId: id,
    draftRevision: 1,
    location: null,
    photoJpegBase64: null,
    customer: {
      registeredName: "Older unfinished store",
      customerName: "Ana Cruz",
      mobileNo: "09175550101",
    },
  });
  expect((await other.push(draft, draft.captureId)).status).toBe("rejected");
  expect(
    (await own.push({ ...draft, expectedUpdatedAt: 0 }, crypto.randomUUID()))
      .status,
  ).toBe("rejected");
  const updated = await own.push(draft, draft.captureId);
  expect(updated.status, JSON.stringify(updated)).toBe("applied");
  expect(updated.ack.entityId).toBe(id);
  expect((await own.push(draft, draft.captureId)).status).toBe("duplicate");
  const after = await readCustomer(h.db, id);
  expect(after.customerName).toBe("Ana Cruz");
  expect(after.code).toBe(before.code);
  expect(after.fieldSubmitted).toEqual(before.fieldSubmitted);
  expect(after.mobileNo).toBe("09175550101");
  expect(after.completeness).toBe("complete");
  expect((await own.get("/api/v1/customers/unfinished")).body.rows).toEqual([]);
  // More than one page, with a different person's store excluded. These are
  // minimal fixture rows, not user/customer data or a physical phone proof.
  const inserted = [];
  for (let i = 0; i < 27; i++) {
    const oid = crypto.randomUUID();
    const code = `SP241-PAGE-${oid}`;
    await h.db`insert into outlets(id,organization_id,code,name,status,enrolment_status,custodian_org_unit_id,created_by)
      values(${oid},'sunpride',${code},'Older page fixture','prospect','provisional',${rowId("org_units", "territory-0")},${own.userId})`;
    await h.db`insert into customer_profiles(outlet_id,registered_name,completeness,approval_requested,updated_by) values(${oid},'Older page fixture','draft',false,${own.userId})`;
    inserted.push(oid);
  }
  const found = [];
  let cursor = null;
  let pages = 0;
  do {
    const page = await own.get(
      "/api/v1/customers/unfinished" + (cursor ? `?cursor=${cursor}` : ""),
    );
    expect(page.status).toBe(200);
    found.push(...page.body.rows.map((/** @type {any} */ r) => r.id));
    cursor = page.body.nextCursor;
    expect(++pages).toBeLessThan(4);
  } while (cursor);
  expect(pages).toBe(2);
  expect(found.sort()).toEqual(inserted.sort());
  await h.db`update profiles set status='disabled' where user_id=${own.userId}`;
  // A disabled person is refused by session authentication before this route.
  expect((await own.get("/api/v1/customers/unfinished")).status).toBe(401);
});

test("the old census payload (no customer) still works", async () => {
  const config = (await rep.get("/api/v1/masters/census-config")).body;
  const sub = config.subchannels[0];
  const old = capture({ channelId: sub.data.channelId, subchannelId: sub.id });
  delete (/** @type {any} */ (old).customer);
  old.estimatedClass = "C";
  const ok = await rep.push(old);
  expect(ok.status).toBe("applied");
  expect(
    (await h.db`select 1 from census_captures where id=${old.captureId}`)
      .length,
  ).toBe(1);
});
