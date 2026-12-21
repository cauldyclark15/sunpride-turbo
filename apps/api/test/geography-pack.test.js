// SP-0392: local PostgreSQL + authenticated HTTP with the published national
// reference list. Sample users only; this is not a production/mobile-network proof.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { request } from "node:http";
import { gunzipSync } from "node:zlib";
import { loadPhGeography } from "@sunpride/db/ph-geography";
import { startHarness, createUser, nativeSignIn } from "./harness.js";
import { install as org } from "../src/domains/org/index.js";
import { install as masters } from "../src/domains/masters/index.js";
import {
  geographyPackResponse,
  readGeographyPack,
} from "../src/domains/masters/geography-pack.js";

const encodingCases = /** @type {[string|null, boolean][]} */ ([
  [null, false],
  ["identity", false],
  ["br", false],
  ["gzip", true],
  ["br, GZIP ; q=0.5", true],
  ["*;q=1", true],
  ["gzip;q=0, *;q=1", false],
  ["gzip;q=0.000", false],
  ["gzip;q=invalid", false],
  ["xgzip", false],
]);
for (const [header, compressed] of encodingCases) {
  test(`pack encoding negotiation: ${header ?? "absent"}`, async () => {
    const pack = { regions: [{ code: "PH", name: "Philippines · Ñ" }] };
    const req = new Request("http://localhost/api/v1/geography/pack", {
      headers: header ? { "accept-encoding": header } : {},
    });
    const response = await geographyPackResponse(req, pack);
    expect(response.headers.get("content-encoding")).toBe(
      compressed ? "gzip" : null,
    );
    expect(response.headers.get("vary")).toBe("Accept-Encoding");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const raw = Buffer.from(await response.arrayBuffer());
    expect(JSON.parse((compressed ? gunzipSync(raw) : raw).toString())).toEqual(
      pack,
    );
  });
}

/** @type {import('./harness.js').Harness} */ let h;
/** @type {Record<string,string>} */ const tokens = {};
/** @type {Record<string,string>} */ const users = {};

beforeAll(async () => {
  h = await startHarness({ installers: [org, masters] });
  await loadPhGeography(h.db);
  const [unit] =
    await h.db`insert into org_units(organization_id,code,name,type_code,status,effective_from)
      values('sunpride','SUNPRIDE','SP-0392 sample office','NATIONAL','active','2020-01-01') returning id`;
  for (const role of ["sales", "sales_encoder"]) {
    const email = `geography-${role}@example.test`;
    const password = "SP-0392-local-sample-only";
    const userId = await createUser(h, email, password);
    users[role] = userId;
    const [profile] =
      await h.db`insert into profiles(user_id,auth_subject,name,email,role,status,org_unit_id)
        values(${userId},${userId},'SP-0392 sample user',${email},${role},'active',${unit.id}) returning id`;
    await h.db`insert into employee_assignments(profile_id,org_unit_id,role,effective_from,actor_subject,reason)
      values(${profile.id},${unit.id},${role},'2020-01-01',${userId},'SP-0392 sample')`;
    const signedIn = await nativeSignIn(h, email, password);
    expect(signedIn.res.status).toBe(200);
    tokens[role] = signedIn.body.accessToken;
  }
}, 120000);
afterAll(async () => {
  await h?.close();
});

/** Read actual HTTP bytes without the fetch client's automatic decompression.
 * @param {string} path @param {string} encoding @param {string} [role] */
async function wire(path, encoding, role = "sales") {
  return new Promise((resolve, reject) => {
    const req = request(
      h.origin + path,
      {
        headers: {
          ...(role ? { authorization: `Bearer ${tokens[role]}` } : {}),
          "x-app": "field-android",
          "accept-encoding": encoding,
        },
      },
      (response) => {
        /** @type {Buffer[]} */ const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("error", reject);
        response.on("end", () => {
          const raw = Buffer.concat(chunks);
          const text = (
            response.headers["content-encoding"] === "gzip"
              ? gunzipSync(raw)
              : raw
          ).toString();
          resolve({
            status: response.statusCode,
            headers: response.headers,
            raw,
            text,
            body: JSON.parse(text),
          });
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

const PACK = "/api/v1/geography/pack";
const PROVINCE = `${PACK}/barangays?provinceCode=0702200000`;

test("national projection borrows the pool once and retains the original reference rows", async () => {
  let reads = 0;
  const db = new Proxy(h.db, {
    apply(target, thisArg, args) {
      reads++;
      return Reflect.apply(target, thisArg, args);
    },
  });
  const small = await readGeographyPack(db, false);
  expect(reads).toBe(1);
  const full = await readGeographyPack(db, true);
  expect(reads).toBe(2);
  const { barangaysComplete, barangays, ...rest } = full;
  expect(barangaysComplete).toBe(true);
  expect(rest).toEqual(small);
  const [release] =
    await h.db`select release from ph_geography_releases order by created_at desc limit 1`;
  expect(small.release).toBe(release.release);
  // Compare the single-statement projection with the former row queries. Only
  // equal-name ties (which the old ORDER BY did not define) are normalized.
  const expected = {
    regions: await h.db`select code,name from ph_regions`,
    provinces:
      await h.db`select code,name,region_code as "regionCode" from ph_provinces`,
    municipalities:
      await h.db`select code,name,province_code as "provinceCode" from ph_municipalities`,
    postalCodes:
      await h.db`select municipality_code as "municipalityCode",postal_code as code,area from ph_postal_codes`,
    barangays:
      await h.db`select code,name,municipality_code as "municipalityCode" from ph_barangays`,
  };
  /** @param {any[]} rows */
  const sorted = (rows) =>
    [...rows].sort((a, b) =>
      `${a.municipalityCode ?? ""}:${a.code}`.localeCompare(
        `${b.municipalityCode ?? ""}:${b.code}`,
      ),
    );
  for (const key of /** @type {(keyof typeof expected)[]} */ (
    Object.keys(expected)
  )) {
    expect(sorted(full[key])).toEqual(sorted(expected[key]));
  }
});

test("national, legacy small and province packs preserve every field while reducing wire bytes", async () => {
  for (const path of [PACK, `${PACK}?barangays=all`, PROVINCE]) {
    const plain = await wire(path, "identity");
    const zipped = await wire(path, "gzip");
    expect(plain.status).toBe(200);
    expect(zipped.status).toBe(200);
    expect(zipped.headers["content-encoding"]).toBe("gzip");
    expect(zipped.headers["cache-control"]).toBe("private, no-store");
    expect(zipped.headers.vary).toBe("Accept-Encoding");
    expect(zipped.text).toBe(plain.text);
    // Byte counts, not a fragile wall-clock target: cannot silently ship raw JSON.
    expect(zipped.raw.length).toBeLessThan(plain.raw.length / 4);
    if (path.includes("barangays=all")) {
      expect(zipped.body.barangaysComplete).toBe(true);
      expect(zipped.body.barangays).toHaveLength(42010);
    } else if (path === PACK) {
      expect(zipped.body.barangays).toBeUndefined();
      expect(zipped.body.postalAreasVersion).toBe(1);
      expect(zipped.body.regions).toHaveLength(18);
      expect(zipped.body.provinces).toHaveLength(87);
      expect(zipped.body.municipalities).toHaveLength(1655);
      expect(zipped.body.postalCodes).toHaveLength(1869);
    } else {
      expect(zipped.body.provinceCode).toBe("0702200000");
      expect(zipped.body.barangays.length).toBeGreaterThan(0);
    }
  }
});

test("ordinary HTTP client transparently decodes the complete offline pack", async () => {
  const response = await h.fetch(`${PACK}?barangays=all`, {
    headers: {
      authorization: `Bearer ${tokens.sales}`,
      "accept-encoding": "gzip",
    },
  });
  expect(response.status).toBe(200);
  const body = /** @type {any} */ (await response.json());
  expect(body.barangaysComplete).toBe(true);
  expect(body.barangays).toHaveLength(42010);
  expect(
    body.barangays.some((/** @type {any} */ b) => b.code === "0730600003"),
  ).toBe(true);
});

test("reference edits appear on the next compressed request without stale cached labels", async () => {
  const [before] =
    await h.db`select name from ph_barangays where code='0730600003'`;
  try {
    await h.db`update ph_barangays set name='SP-0392 SAMPLE Ñ' where code='0730600003'`;
    for (const path of [`${PACK}?barangays=all`, PROVINCE]) {
      const response = await wire(path, "gzip");
      expect(
        response.body.barangays.find(
          (/** @type {any} */ b) => b.code === "0730600003",
        ).name,
      ).toBe("SP-0392 SAMPLE Ñ");
    }
  } finally {
    await h.db`update ph_barangays set name=${before.name} where code='0730600003'`;
  }
});

test("encoding opt-out and invalid province keep the existing HTTP contract", async () => {
  const plain = await wire(PACK, "gzip;q=0, *;q=1");
  expect(plain.status).toBe(200);
  expect(plain.headers["content-encoding"]).toBeUndefined();
  const invalid = await wire(`${PACK}/barangays?provinceCode=x`, "gzip");
  expect(invalid.status).toBe(400);
  expect(invalid.headers["content-encoding"]).toBeUndefined();
});

test("compressed packs still require current permission and an active account", async () => {
  for (const path of [PACK, `${PACK}?barangays=all`, PROVINCE]) {
    expect((await wire(path, "gzip", "")).status).toBe(401);
    expect((await wire(path, "gzip", "sales_encoder")).status).toBe(403);
  }
  await h.db`update users set disabled_at=now() where id=${users.sales}`;
  try {
    expect((await wire(`${PACK}?barangays=all`, "gzip")).status).toBe(401);
  } finally {
    await h.db`update users set disabled_at=null where id=${users.sales}`;
  }
});
