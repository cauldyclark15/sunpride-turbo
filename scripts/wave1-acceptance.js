#!/usr/bin/env bun
/** SP-0377: prerequisite inventory + actual server sample proofs, NOT a device verdict. */
import { resolve, join } from "node:path";
import { mkdir } from "node:fs/promises";
import { createDb } from "../packages/db/src/client.js";
import { recoveryProofStatus } from "./wave1-recovery-result.js";

const ROOT = resolve(import.meta.dir, "..");
export const SERVER_SUITES = [
  "w0w1-audit.test.js",
  "w0w1-config-audit.test.js",
  "org-invitation-audit.test.js",
  "selection-lists.test.js",
  "record-data.test.js",
  "fiscal.test.js",
  "vanops.test.js",
  "van-handover-close.test.js",
  "van-load-difference.test.js",
  "van-manifest-audit.test.js",
  "stock-requests.test.js",
  "phone-stock-requests.test.js",
  "truckweek-journey.test.js",
  "auth-refresh.test.js",
  "fieldsync.test.js",
  "remittances.test.js",
  "visits.test.js",
  "orders.test.js",
  "finish-native-jointcall.test.js",
];
export const TRIP_STEPS = [
  "stock_request",
  "approve_request",
  "load",
  "start_trip",
  "sell_at_three_stores",
  "print",
  "collect",
  "zero_sale_reason",
  "return",
  "unload",
  "count",
  "settle",
  "remit",
  "reconnect_and_sync",
];

// The 21 December sprint split changes reporting order, not the full-week scope.
export const SPRINT_TWO_STEPS = new Set(["unload", "count", "settle", "remit"]);
export const SCREEN_REVIEW_CHECKS = [
  {
    step: "two_part_request",
    steps:
      "More > Truck stock: request extra stock and remaining stock to pull out on the same form; reopen both parts.",
    issue: "SP-0373",
  },
  {
    step: "return_details",
    steps:
      "Route Sales > Returns: keep the batch, draw the store signature, try without a photo, and check both thrown-away and warehouse choices.",
    issue: "SP-0380",
  },
  {
    step: "receipt_reprint_and_cancel",
    steps:
      "Route Sales > Receipts: reprint the saved sale and cancel a separate sale; compare saved facts, stock, cash and change history.",
    issue: "SP-0380",
  },
  {
    step: "nonblocking_location",
    steps:
      "Route Sales > Sell: record whether the salesman is at the store, then complete a sale when away from the pin or without a fix.",
    issue: "SP-0380",
  },
  {
    step: "sale_without_printer",
    steps:
      "Route Sales > Sell: disconnect the printer, complete a sale, reopen it and confirm its payment is saved.",
    issue: "SP-0380",
  },
];

/** Parse the actual Bun summary; a skipped case is never a completed acceptance.
 * Preserve the process failure even if passing cases precede a failed cleanup hook.
 * @param {string} suite @param {string} log @param {number} exit */
export function suiteResult(suite, log, exit) {
  const count = (/** @type {string} */ kind) =>
    Number(log.match(new RegExp(`^\\s*(\\d+) ${kind}\\s*$`, "m"))?.[1] ?? 0);
  const pass = count("pass"),
    fail = count("fail"),
    skip = count("skip");
  const hasSummary =
    /^\s*\d+ pass\s*$/m.test(log) && /^\s*\d+ fail\s*$/m.test(log);
  return {
    suite,
    status:
      exit !== 0 || fail > 0 || !hasSummary
        ? "failed"
        : pass === 0 || skip > 0
          ? "incomplete"
          : "passed",
    exit,
    pass,
    fail,
    skip,
  };
}

/** A historical phone clock must not predate the configuration downloaded now.
 * This validates SAMPLE setup, not an offline work deadline. Never backdate or
 * replace immutable office configuration to make an acceptance run pass.
 * @param {any[]} definitions @param {any[]} policies
 * @param {number} capturedFrom @param {number} now */
export function requireHistoricalCaptureConfiguration(
  definitions,
  policies,
  capturedFrom,
  now,
) {
  for (const rows of [definitions, policies]) {
    if (
      rows.length !== 1 ||
      !Number.isSafeInteger(capturedFrom) ||
      capturedFrom < 0 ||
      capturedFrom >= now ||
      !Number.isFinite(+new Date(rows[0].effective_from)) ||
      +new Date(rows[0].effective_from) > capturedFrom ||
      (rows[0].effective_to !== null &&
        (!Number.isFinite(+new Date(rows[0].effective_to)) ||
          +new Date(rows[0].effective_to) <= now))
    )
      throw new Error(
        "Historical SAMPLE captures need the same visit configuration throughout the capture dates and download. Do not rewrite configuration history; the retention-only phone check remains available.",
      );
  }
}

/** Refuse live databases, cross-lane templates and ports before any harness can create data.
 * @param {Record<string,string|undefined>} env */
export function proofEnvironment(env) {
  const lane = env.SP_LANE;
  if (!lane || !/^[a-z0-9_]+$/.test(lane))
    throw new Error("Set SP_LANE explicitly.");
  if (!env.DATABASE_URL)
    throw new Error("DATABASE_URL is required (never printed).");
  let db;
  try {
    db = new URL(env.DATABASE_URL).pathname.slice(1);
  } catch {
    throw new Error("Invalid lane connection setting.");
  }
  if (db !== `sunpride_lane_${lane}`)
    throw new Error("Use this lane's database only.");
  const port = Number(env.SP_TEST_PORT);
  if (
    !Number.isInteger(port) ||
    port < 1024 ||
    port > 65535 ||
    [4300, 4310, 4320, 4330, 4340].includes(port)
  )
    throw new Error("Set an explicit permitted SP_TEST_PORT.");
  if (lane === "sp377" && (port < 5000 || port > 5009))
    throw new Error("SP-0377 uses ports 5000..5009 only.");
  if (env.SP_TEST_TEMPLATE_DB && env.SP_TEST_TEMPLATE_DB !== db)
    throw new Error("Use only this lane's prepared template.");
  return { ...env, PORT: String(port), SP_TEST_CONCURRENCY: "1" };
}

/** Read-only schema probe. Never attempt tampering on production to test the guard.
 * @param {any} db */
export async function auditSchema(db) {
  return db.begin("read only", async (/** @type {any} */ t) => {
    const guards =
      await t`select c.relname,t.tgname,t.tgenabled,t.tgtype::int flags,pg_get_triggerdef(t.oid) definition from pg_trigger t join pg_class c on c.oid=t.tgrelid where c.relname in ('audit_logs','fiscal_audit_events','van_audit_events') and not t.tgisinternal order by c.relname,t.tgname`;
    const [fn] =
      await t`select pg_get_functiondef('fiscal_guard_audit()'::regprocedure) definition`;
    const immutable = guards.some(
      (/** @type {any} */ r) =>
        r.relname === "audit_logs" &&
        r.tgname === "fiscal_audit_logs_immutable" &&
        r.tgenabled === "O" &&
        (r.flags & 27) === 27,
    );
    return { immutable, guards, guardFunction: fn.definition };
  });
}

/** @param {string} root */
export async function prerequisites(root = ROOT) {
  const requests = await Bun.file(
    join(root, "apps/api/src/domains/truckweek/requests.js"),
  ).text();
  const phoneOutbox = await Bun.file(
    join(
      root,
      "apps/field-android/app/src/main/java/com/sunpride/field/sync/DomainOutbox.kt",
    ),
  ).text();
  const request = await Bun.file(
    join(root, "apps/api/src/domains/truckweek/reports.js"),
  ).text();
  const van = await Bun.file(
    join(root, "apps/api/src/domains/van/operations.js"),
  ).text();
  // These are negative source findings, not proof that new code works when they disappear.
  return [
    ...(request.includes("Approve the salesman's coverage plan")
      ? [
          {
            step: "stock_request",
            reason:
              "Weekly stock requests still require approved Mon-Sat coverage.",
            evidence: "apps/api/src/domains/truckweek/reports.js:requestFacts",
          },
        ]
      : []),
    ...(!requests.includes('"/api/v1/stock-requests"') ||
    !requests.includes('action === "approve"')
      ? [
          {
            step: "approve_request",
            reason: "Weekly stock request approval command is not present.",
            evidence:
              "apps/api/src/domains/truckweek/requests.js:installRequests",
          },
        ]
      : []),
    ...(!phoneOutbox.includes('"truckweek.request"')
      ? [
          {
            step: "stock_request",
            reason:
              "The phone stock-request operation from SP-0373 is not on this candidate.",
            evidence:
              "apps/field-android/app/src/main/java/com/sunpride/field/sync/DomainOutbox.kt",
          },
        ]
      : []),
    ...(!(await Bun.file(
      join(root, "apps/api/src/domains/truckweek/audit.js"),
    ).exists())
      ? [
          {
            step: "count",
            reason:
              "Independent signed weekly checking and locking from SP-0376 is not on this candidate.",
            evidence: "apps/api/src/domains/truckweek/index.js",
          },
        ]
      : []),
    ...(van.includes("await requireApprovedMcp(")
      ? [
          {
            step: "sell_at_three_stores",
            reason: "Route selling still checks an approved coverage plan.",
            evidence: "apps/api/src/domains/van/operations.js:applyOperation",
          },
        ]
      : []),
  ];
}

/** @param {string[]} [args] */
export async function run(args = process.argv.slice(2)) {
  const execute = args.includes("--server-proof");
  const executeRecovery = execute || args.includes("--recovery-proof");
  const outputIndex = args.indexOf("--output");
  if (outputIndex < 0 || !args[outputIndex + 1])
    throw new Error("Set --output to a private evidence directory.");
  if (
    args.some(
      (a, i) =>
        !["--server-proof", "--recovery-proof", "--output"].includes(a) &&
        i !== outputIndex + 1,
    )
  )
    throw new Error("Unknown argument.");
  const output = resolve(args[outputIndex + 1]);
  if (output === ROOT || output.startsWith(ROOT + "/"))
    throw new Error("Keep generated proof evidence outside the repository.");
  const env = proofEnvironment(process.env);
  await mkdir(output, { recursive: true });
  const missing = await prerequisites();
  const schemaDb = createDb(env.DATABASE_URL, { max: 1 });
  let schema;
  try {
    schema = await auditSchema(schemaDb);
  } finally {
    await schemaDb.close();
  }
  let recovery = { status: "not_run", exit: null, evidence: null };
  if (executeRecovery) {
    const startedAt = Date.now();
    const target = join(output, "recovery");
    const proc = Bun.spawn(
      [
        process.execPath,
        join(ROOT, "scripts/wave1-recovery-proof.js"),
        "--output",
        target,
      ],
      {
        cwd: ROOT,
        env,
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const [stdout, stderr, exit] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    await Bun.write(join(output, "recovery.log"), stdout + stderr);
    const proof = await Bun.file(join(target, "result.json"))
      .json()
      .catch(() => null);
    recovery = {
      status: recoveryProofStatus(exit, proof, startedAt),
      exit,
      evidence: join(target, "result.json"),
    };
  }
  const suites = [];
  for (const suite of SERVER_SUITES) {
    if (!execute) {
      suites.push({ suite, status: "not_run" });
      continue;
    }
    const proc = Bun.spawn([process.execPath, "test", `./test/${suite}`], {
      cwd: join(ROOT, "apps/api"),
      env,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exit] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    const log = stdout + stderr;
    await Bun.write(join(output, suite + ".log"), log);
    suites.push(suiteResult(suite, log, exit));
  }
  const failed =
    suites.some((s) => s.status === "failed") ||
    !schema.immutable ||
    ["failed", "error"].includes(recovery.status);
  const result = {
    issue: "SP-0377",
    recordedAt: new Date().toISOString(),
    verdict: failed ? "FAILED" : "INCOMPLETE",
    proofKind: "server_sample_only",
    app: "com.sunpride.field.beta",
    schema,
    prerequisiteFindings: missing,
    recovery,
    suites,
    trip: TRIP_STEPS.map((step) => ({
      step,
      sprint: SPRINT_TWO_STEPS.has(step)
        ? 2
        : step === "reconnect_and_sync"
          ? "both"
          : 1,
      status: "not_run",
      evidence: [],
      reason:
        missing.find((m) => m.step === step)?.reason ??
        "Requires the complete Field device journey; server sample tests do not prove this step offline.",
    })),
    screenReview: SCREEN_REVIEW_CHECKS.map((check) => ({
      ...check,
      sprint: 1,
      status: "not_run",
      evidence: [],
      reason:
        "Needs the actual phone steps and screenshot or screen recording; not inferred from source or server suites.",
    })),
    clientRetest: {
      status: "not_run",
      steps:
        "After JC confirms the updates are available, Sunpride restarts from step 1; save the steps followed and a screenshot or screen recording for each completed test.",
      evidence: [],
      reason: "Developer checks are not Sunpride acceptance.",
    },
    remaining: [
      "Authorized DEV device with networking disabled for the whole loaded trip",
      "Three or more stores visited without a coverage plan",
      "Week-long local persistence and automatic reconnect",
      "Web screenshots reviewed with vision",
      "Acceptance of retained work captured before office disable, without restoring ordinary access",
    ],
    sampleAdapters: [
      "GPS coordinates, receipt paper and sample photo inputs are not physical field evidence",
      "No SAP connection or PTU approval is an acceptance prerequisite; a disconnected printer must not prevent a sale",
    ],
  };
  await Bun.write(
    join(output, "result.json"),
    JSON.stringify(result, null, 2) + "\n",
  );
  console.log(
    JSON.stringify(
      {
        verdict: result.verdict,
        proofKind: result.proofKind,
        prerequisites: missing,
        recovery,
        suites,
        evidence: join(output, "result.json"),
      },
      null,
      2,
    ),
  );
  return failed ? 1 : 2;
}
if (import.meta.main) {
  try {
    process.exitCode = await run();
  } catch {
    console.error(
      "Wave 1 preflight failed. Check the lane settings and prerequisites; no connection values are printed.",
    );
    process.exitCode = 1;
  }
}
