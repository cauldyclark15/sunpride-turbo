#!/usr/bin/env bun
/** SP-0377: real signed HTTP/PostgreSQL acceptance counterexample, not a passing regression.
 * No production writes, no phone, no authorization substitutes. Exit 2 means the required recovery is absent.
 */
import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { proofEnvironment } from "./wave1-acceptance.js";
import {
  RECOVERY_CONTROLS,
  recoverySatisfied,
} from "./wave1-recovery-result.js";
import {
  challenge,
  signedPost,
  startHarness,
} from "../apps/api/test/harness.js";
import { stockRequestFixture } from "../apps/api/test/stock-request-fixture.js";
import { install as org } from "../apps/api/src/domains/org/index.js";
import {
  install as truckweek,
  manilaDay,
  mondayOf,
} from "../apps/api/src/domains/truckweek/index.js";

/** @param {any} f @param {any} operation */
function envelope(f, operation) {
  return {
    version: 2,
    app: "field-android",
    deviceId: f.who.deviceId,
    scopeId: f.scopeId,
    operations: [operation],
  };
}

/** Keep a valid signed request ready before the office action. This distinguishes ordinary
 * revocation of its bearer/nonce from a malformed probe that signs an undefined challenge.
 * @param {import('../apps/api/test/harness.js').Harness} h @param {any} f @param {any} body @param {string} [path] */
async function freezeRequest(h, f, body, path = "/api/sync/push") {
  const nonce = await challenge(h, f.who.access, f.who.deviceId);
  if (nonce.res.status !== 200 || typeof nonce.body.nonce !== "string")
    throw new Error("Sample challenge failed before office control");
  const raw = JSON.stringify(body);
  const timestamp = Date.now();
  const digest = new Bun.CryptoHasher("sha256").update(raw).digest("hex");
  const signature = await f.who.key.sign(
    `POST|${path}|${digest}|${nonce.body.nonce}|${timestamp}`,
  );
  return {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${f.who.access}`,
      "x-device-id": f.who.deviceId,
      "x-device-nonce": nonce.body.nonce,
      "x-device-timestamp": String(timestamp),
      "x-device-signature": signature,
    },
    body: raw,
  };
}

/** @param {string} control */
async function scenario(control) {
  const h = await startHarness({ installers: [org, truckweek] });
  try {
    const f = await stockRequestFixture(h);
    const capturedAt = Date.now() - 45 * 86_400_000;
    const operation = () => ({
      clientOpId: crypto.randomUUID(),
      opType: "truckweek.request",
      clientTime: capturedAt,
      dependsOn: [],
      payload: {
        requestId: crypto.randomUUID(),
        expectedRevision: 0,
        vehicleId: f.vehicle,
        weekStart: mondayOf(manilaDay(capturedAt)),
        deviceTime: capturedAt,
        submit: true,
        lines: [{ productId: f.productId, requestedBase: 1 }],
      },
    });
    const active = await signedPost(
      h,
      f.who,
      "/api/sync/push",
      envelope(f, operation()),
    );
    if (
      active.res.status !== 200 ||
      active.body.results?.[0]?.status !== "applied"
    )
      throw new Error("Old-work positive control failed");

    const queued = operation();
    const bytes = JSON.stringify(queued);
    const frozen = await freezeRequest(h, f, envelope(f, queued));
    const frozenRead = await freezeRequest(
      h,
      f,
      {
        version: 2,
        app: "field-android",
        deviceId: f.who.deviceId,
        since: null,
        pageCursor: null,
        limit: 100,
        scopes: [
          {
            scopeId: f.scopeId,
            projection: "field.truckweek",
            params: { serviceDate: manilaDay(Date.now()) },
          },
        ],
      },
      "/api/sync/pull",
    );
    // Inviting the existing sample seller is setup only; disabling is the real office command.
    let invitationId = null;
    if (control === "person") {
      const [invitation] =
        await h.db`insert into access_invitations(email,role,org_unit_id,status,invited_by,invited_at,accepted_at,profile_id)
        values('seller@stock.example.test','sales',${f.unit},'accepted',${f.people.owner.user},now(),now(),${f.people.seller.id}) returning id`;
      invitationId = invitation.id;
    }
    const path =
      control === "person" ? "people/revoke" : `people/devices/${control}`;
    const body =
      control === "person"
        ? { invitationId }
        : { deviceId: f.who.deviceId, reason: "other" };
    const office = await h.fetch("/api/v1/" + path, {
      method: "POST",
      headers: {
        cookie: f.people.owner.cookie,
        "content-type": "application/json",
        "idempotency-key": crypto.randomUUID(),
      },
      body: JSON.stringify(body),
    });
    if (office.status !== 200) throw new Error("Sample office control failed");
    const [device] =
      await h.db`select status from registered_devices where id=${f.who.deviceId}`;
    const [person] =
      await h.db`select status from profiles where id=${f.people.seller.id}`;
    const target = control === "person" ? invitationId : f.who.deviceId;
    const [audit] =
      await h.db`select count(*)::int n from audit_logs where entity_id=${target}
      and action=${control === "person" ? "people.revoke" : `people.devices.${control}`}`;
    const nextChallenge = await challenge(h, f.who.access, f.who.deviceId);
    // Even a correctly signed request prepared before disable must not be lost.
    const upload = await h.fetch("/api/sync/push", frozen);
    const uploaded = await upload.json();
    // Retry with a fresh challenge, not by reusing a consumed nonce.
    let replayStatus = null;
    let replayResult = null;
    if (nextChallenge.res.status === 200) {
      const replay = await signedPost(
        h,
        f.who,
        "/api/sync/push",
        envelope(f, JSON.parse(bytes)),
      );
      replayStatus = replay.res.status;
      replayResult = replay.body.results?.[0]?.status ?? null;
    }
    const read = await h.fetch("/api/sync/pull", frozenRead);
    const receipts =
      await h.db`select status from op_receipts where device_id=${f.who.deviceId} and client_op_id=${queued.clientOpId}`;
    const [request] =
      await h.db`select request_status from truck_weeks where id=${queued.payload.requestId}`;
    const observed = {
      control,
      captureAgeDays: 45,
      queuedBeforeControl: true,
      activeControl: active.body.results[0].status,
      officeStatus: office.status,
      officeAuditCount: audit.n,
      personStatus: person.status,
      deviceStatus: device.status,
      controlReadback:
        control === "person"
          ? person.status === "disabled"
          : device.status === (control === "suspend" ? "suspended" : "revoked"),
      bytesUnchanged: JSON.stringify(queued) === bytes,
      challengeStatus: nextChallenge.res.status,
      challengeCode: nextChallenge.body.error?.code ?? null,
      uploadStatus: upload.status,
      uploadResult: uploaded.results?.[0]?.status ?? null,
      uploadCode: uploaded.error?.code ?? null,
      receipts: receipts.length,
      appliedReceipts: receipts.filter((r) => r.status === "applied").length,
      persistedRequest: request?.request_status === "submitted",
      replayStatus,
      replayResult,
      readStatus: read.status,
    };
    return { ...observed, requirementSatisfied: recoverySatisfied(observed) };
  } finally {
    await h.close();
  }
}

/** @param {string[]} [args] */
export async function runRecovery(args = process.argv.slice(2)) {
  proofEnvironment(process.env);
  if (args.length !== 2 || args[0] !== "--output")
    throw new Error("Use --output with a private evidence directory");
  const output = resolve(args[1]);
  const root = resolve(import.meta.dir, "..");
  if (output === root || output.startsWith(root + "/"))
    throw new Error("Evidence must stay outside the repository");
  await mkdir(output, { recursive: true, mode: 0o700 });
  const cases = [];
  for (const control of RECOVERY_CONTROLS) {
    const result = await scenario(control);
    cases.push(result);
    await Bun.write(
      join(output, control + ".json"),
      JSON.stringify(result, null, 2) + "\n",
    );
  }
  const result = {
    issue: "SP-0377",
    recordedAt: new Date().toISOString(),
    proofKind: "signed_HTTP_PostgreSQL_sample",
    status: cases.every((c) => c.requirementSatisfied) ? "passed" : "failed",
    cases,
    limitations: [
      "No physical phone or completed route week is proved by these sample requests.",
      "No ordinary access is restored and no general authorization or signature verification is bypassed.",
      "A denied old-work upload is a failed acceptance requirement, not a passing security regression.",
    ],
  };
  await Bun.write(
    join(output, "result.json"),
    JSON.stringify(result, null, 2) + "\n",
  );
  console.log(JSON.stringify(result, null, 2));
  return result.status === "passed" ? 0 : 2;
}

if (import.meta.main) {
  try {
    process.exitCode = await runRecovery();
  } catch (error) {
    const code = String(error?.errno ?? error?.code ?? "setup_failed");
    console.error(
      "Recovery proof could not complete; diagnostic=" +
        (/^[A-Za-z0-9_]{1,40}$/.test(code) ? code : "setup_failed") +
        ". No connection or credential values are printed.",
    );
    process.exitCode = 1;
  }
}
