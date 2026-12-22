#!/usr/bin/env bun
/** SP-0419: opt-in USB DEV proof against a disposable lane company.
 * Run only inside phone.sh. No production connection, emulator, beta install or clock change.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { startHarness } from "../apps/api/test/harness.js";
import { stockRequestFixture } from "../apps/api/test/stock-request-fixture.js";
import { domainInstallers } from "../apps/api/src/domains/index.js";
import {
  manilaDay,
  mondayOf,
} from "../apps/api/src/domains/truckweek/index.js";

const root = resolve(import.meta.dir, "..");
const phone = process.env.PHONE;
const runId = crypto.randomUUID().replaceAll("-", "");
if (
  !["HD611L161114", "H10P758268A0123"].includes(phone ?? "") ||
  process.env.SP_LANE !== "sp419"
)
  throw Error("Use the SP-0419 lane and shared USB phone lock");
const output = resolve(process.argv[2] ?? "");
if (!output || output === root || output.startsWith(root + "/"))
  throw Error("Choose private evidence outside the repository");
await mkdir(output, { recursive: true, mode: 0o700 });
await writeFile(
  join(output, "run.json"),
  JSON.stringify({ phone, runId, startedAt: new Date().toISOString() }),
);
console.log("SP-0419 USB phone:", phone);
const adb = "/work/android-sdk/platform-tools/adb";
/** @param {string[]} args @param {string|undefined} [input] */
async function command(args, input) {
  const p = Bun.spawn([adb, "-s", phone, ...args], {
    stdin: input === undefined ? "ignore" : "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  if (input !== undefined) {
    p.stdin.write(input);
    p.stdin.end();
  }
  const [stdout, stderr, exit] = await Promise.all([
    new Response(p.stdout).text(),
    new Response(p.stderr).text(),
    p.exited,
  ]);
  if (exit !== 0)
    throw Error(
      "Phone command did not complete: " +
        args.slice(0, 3).join(" ") +
        " " +
        stderr.trim() +
        " " +
        (args[0] === "install" ? stdout.trim() : ""),
    );
  return stdout;
}
/** @param {string} name @param {string} text */
async function phoneWrite(name, text) {
  if (
    !/^sp419-[a-z-]+\.(json|go)$/.test(name) &&
    !/^sp419-[a-z-]+-go$/.test(name)
  )
    throw Error("Unexpected proof file");
  const filename =
    name === "sp419-input.json"
      ? name
      : name.replace("sp419-", "sp419-" + runId + "-");
  await command(
    [
      "exec-in",
      `run-as com.sunpride.field.dev sh -c 'cat > files/${filename}'`,
    ],
    text,
  );
}
/** @param {string} name */
async function waitFile(name) {
  const filename = name.replace("sp419-", "sp419-" + runId + "-");
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    if (instrumentation && instrumentation.exitCode !== null)
      throw Error(
        "Phone proof ended before " +
          name +
          "; inspect its instrumentation.log",
      );
    try {
      const text = await command([
        "exec-out",
        "run-as",
        "com.sunpride.field.dev",
        "cat",
        "files/" + filename,
      ]);
      if (text) return JSON.parse(text);
    } catch {}
    await Bun.sleep(200);
  }
  throw Error("Phone did not reach " + name);
}
const h = await startHarness({
  listen: true,
  port: 5020,
  installers: domainInstallers,
  env: { SP419_RECOVERY_PROOF_ONLY: "1" },
});
let instrumentation;
try {
  const f = await stockRequestFixture(h);
  await command(["reverse", "tcp:5020", "tcp:5020"]);
  const betaBefore = await command([
    "shell",
    "dumpsys",
    "package",
    "com.sunpride.field.beta",
  ]);
  await writeFile(join(output, "beta-before.txt"), betaBefore);
  await command([
    "install",
    "-r",
    join(
      root,
      "apps/field-android/app/build/outputs/apk/dev/debug/app-dev-debug.apk",
    ),
  ]);
  await command([
    "install",
    "-r",
    "-t",
    join(
      root,
      "apps/field-android/app/build/outputs/apk/androidTest/dev/debug/app-dev-debug-androidTest.apk",
    ),
  ]);
  await command([
    "shell",
    "run-as",
    "com.sunpride.field.dev",
    "mkdir",
    "-p",
    "files",
  ]);
  // Known, invented private-company password, consumed by the phone; no token is printed.
  await phoneWrite(
    "sp419-input.json",
    JSON.stringify({
      runId,
      origin: h.origin,
      email: "seller@stock.example.test",
      password: "SAMPLE-stock-request-only",
      vehicleId: f.vehicle,
      productId: f.productId,
      weekStart: mondayOf(manilaDay(Date.now())),
    }),
  );
  const log = join(output, "instrumentation.log");
  instrumentation = Bun.spawn(
    [
      adb,
      "-s",
      phone,
      "shell",
      "am",
      "instrument",
      "-w",
      "-r",
      "-e",
      "class",
      "com.sunpride.field.sync.SavedPhoneWorkLiveDeviceTest",
      "-e",
      "sp419UsbProof",
      "SP-0419",
      "com.sunpride.field.dev.test/androidx.test.runner.AndroidJUnitRunner",
    ],
    {
      stdout: Bun.file(log),
      stderr: Bun.file(join(output, "instrumentation-stderr.log")),
    },
  );
  /** @param {string} path @param {any} body */
  async function office(path, body) {
    const r = await h.fetch("/api/v1/" + path, {
      method: "POST",
      headers: {
        cookie: f.people.owner.cookie,
        "content-type": "application/json",
        "idempotency-key": crypto.randomUUID(),
      },
      body: JSON.stringify(body),
    });
    const text = await r.text();
    if (r.status !== 200)
      throw Error(
        "Sample office command failed: " + path + " " + r.status + " " + text,
      );
    return JSON.parse(text);
  }
  const cases = [];
  for (const control of ["suspend", "revoke", "person"]) {
    const key = await waitFile(`sp419-${control}-key-ready.json`);
    await office("people/devices/register", {
      profileId: f.people.seller.id,
      app: "field-android",
      publicKeySpki: key.publicKey,
      inventoryTag: `SAMPLE-SP0419-${control}`,
    });
    await phoneWrite(`sp419-${control}-key-go`, "go");
    const saved = await waitFile(`sp419-${control}-disable-ready.json`);
    if (control === "person") {
      const [invitation] =
        await h.db`insert into access_invitations(email,role,org_unit_id,status,invited_by,invited_at,accepted_at,profile_id) values('seller@stock.example.test','sales',${f.unit},'accepted',${f.people.owner.user},now(),now(),${f.people.seller.id}) returning id`;
      await office("people/revoke", { invitationId: invitation.id });
    } else
      await office("people/devices/" + control, {
        deviceId: saved.deviceId,
        reason: "other",
      });
    const cutoffs =
      await h.db`select device_id,cutoff_at,reason from phone_upload_cutoffs where device_id=${saved.deviceId} order by cutoff_at`;
    await writeFile(
      join(output, control + "-cutoff.json"),
      JSON.stringify({ saved, cutoffs, officeNow: Date.now() }, null, 2),
    );
    await Bun.sleep(100);
    await phoneWrite(`sp419-${control}-disable-go`, "go");
    await waitFile(`sp419-${control}-complete-ready.json`);
    const [counts] =
      await h.db`select (select count(*)::int from op_receipts where device_id=${saved.deviceId} and client_op_id=${saved.requestId}) as receipts,
      (select count(*)::int from truck_weeks where id=${saved.entityId} and request_status='submitted') as requests,
      (select count(*)::int from saved_phone_uploads where device_id=${saved.deviceId} and client_op_id=${saved.requestId}) as markers`;
    if (counts.receipts !== 1 || counts.requests !== 1 || counts.markers !== 1)
      throw Error(
        "Phone acknowledgement lacks exactly one persisted business record",
      );
    const report = await h.fetch(
      "/api/v1/people/devices/report?deviceId=" + saved.deviceId,
      { headers: { cookie: f.people.owner.cookie } },
    );
    const data = await report.json();
    const acknowledged = data.acknowledged.find(
      (r) => r.clientRequestId === saved.requestId,
    );
    if (!acknowledged?.savedBeforeSwitchOff)
      throw Error("Office did not label the saved work");
    cases.push({ control, ...counts, acknowledged });
    await writeFile(
      join(output, "office-results.json"),
      JSON.stringify(
        {
          phone,
          proofKind:
            "physical_DEV_programmatic_capture_HTTP_Keystore_SQLCipher",
          cases,
        },
        null,
        2,
      ),
    );
    await phoneWrite(`sp419-${control}-complete-go`, "go");
  }
  const exit = await instrumentation.exited;
  const text = await Bun.file(log).text();
  if (
    exit !== 0 ||
    !text.includes("OK (1 test)") ||
    /INSTRUMENTATION_STATUS_CODE: -[234]/.test(text)
  )
    throw Error("Physical instrumentation did not pass without skips");
  const result = await command([
    "exec-out",
    "run-as",
    "com.sunpride.field.dev",
    "cat",
    "files/sp419-result.json",
  ]);
  await writeFile(join(output, "phone-results.json"), result);
  const betaAfter = await command([
    "shell",
    "dumpsys",
    "package",
    "com.sunpride.field.beta",
  ]);
  await writeFile(join(output, "beta-after.txt"), betaAfter);
  if (process.env.SP419_WEB_PROOF === "1") {
    await writeFile(
      "/home/jc/.hermes/cache/scratch/sp419-web-fixture.json",
      JSON.stringify({
        runId,
        cookie: f.people.owner.cookie,
        devices: cases.map((c) => c.acknowledged.deviceId),
      }),
      { mode: 0o600 },
    );
    await writeFile(join(output, "office-view-ready"), "ready");
    const until = Date.now() + 180000;
    while (!(await Bun.file(join(output, "office-view-done")).exists())) {
      if (Date.now() > until)
        throw Error("Office browser proof was not completed");
      await Bun.sleep(200);
    }
  }
  console.log(
    JSON.stringify({
      passed: true,
      phone,
      cases: cases.length,
      proofKind: "physical_DEV_programmatic_capture_HTTP_Keystore_SQLCipher",
    }),
  );
} finally {
  if (instrumentation && instrumentation.exitCode === null) {
    instrumentation.kill();
    await instrumentation.exited;
  }
  await command([
    "exec-out",
    "run-as",
    "com.sunpride.field.dev",
    "cat",
    `files/sp419-${runId}-observed.json`,
  ])
    .then((text) => writeFile(join(output, "phone-observed.json"), text))
    .catch(() => {});
  await command(["reverse", "--remove", "tcp:5020"]).catch(() => {});
  await command(["shell", "dumpsys", "package", "com.sunpride.field.beta"])
    .then((text) => writeFile(join(output, "beta-final.txt"), text))
    .catch(() => {});
  await h.close();
}
