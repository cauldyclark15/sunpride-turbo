import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { createDb } from "../packages/db/src/client.js";
import {
  diagnoseSignInExits,
  main,
  MAX_EVENTS,
  parseArgs,
  readSignInEvents,
} from "./telemetry-sign-in-exits.js";

const end = new Date("2026-12-07T15:00:00Z");
const at = (time) => `2026-12-07T${time}:00Z`;
function event(type, time, props = {}, extra = {}) {
  return {
    type,
    ts: time,
    received_at: time,
    app_version: "1.0.0-beta.91",
    install_id: "install-a",
    session_id: "session-a",
    screen: "sign-in",
    props,
    ...extra,
  };
}

const sample = [
  // A delayed receipt is not a stop on the review day.
  event("screen_view", "2026-12-05T10:00:00Z"),
  event(
    "session_end",
    "2026-12-05T10:01:00Z",
    { last_screen: "sign-in" },
    { received_at: at("01:00") },
  ),
  // A wrong password followed by a later success on the same install.
  event("screen_view", at("02:00"), {}, { session_id: "session-b" }),
  event(
    "process",
    at("02:01"),
    { process: "sign_in", status: "started" },
    { session_id: "session-b" },
  ),
  event(
    "process",
    at("02:02"),
    { process: "sign_in", status: "failed", error_code: "invalid_credentials" },
    { session_id: "session-b" },
  ),
  event(
    "session_end",
    at("02:03"),
    { last_screen: "sign-in" },
    { session_id: "session-b" },
  ),
  event(
    "process",
    at("03:00"),
    { process: "sign_in", status: "completed" },
    { session_id: "session-c" },
  ),
  // An earlier successful sign-in in a session does not prove an attempt on the final visit.
  event(
    "screen_view",
    at("04:00"),
    {},
    { install_id: "install-b", session_id: "session-d" },
  ),
  event(
    "process",
    at("04:01"),
    { process: "sign_in", status: "completed" },
    { install_id: "install-b", session_id: "session-d" },
  ),
  event(
    "screen_view",
    at("04:02"),
    {},
    { install_id: "install-b", session_id: "session-d", screen: "home" },
  ),
  event(
    "screen_view",
    at("04:03"),
    {},
    { install_id: "install-b", session_id: "session-d" },
  ),
  event(
    "session_end",
    at("04:04"),
    { last_screen: "sign-in" },
    { install_id: "install-b", session_id: "session-d" },
  ),
];

test("separates receipt day, occurrence day, unique installs and final-visit outcomes", () => {
  const result = diagnoseSignInExits(sample, end);
  expect(result.received_sign_in_end_events).toBe(3);
  expect(result.received_sign_in_end_sessions).toBe(3);
  expect(result.received_sign_in_end_installs).toBe(2);
  expect(result.received_ends_from_older_days).toBe(1);
  expect(result.observed_occurrence_day_end_events).toBe(2);
  expect(result.observed_occurrence_day_viewing_sessions).toBe(2);
  expect(result.baseline_observed_end_events).toBe(1);
  expect(result.baseline_observed_utc_days).toBe(1);
  expect(result.cases[1]).toMatchObject({
    final_visit_attempts: 1,
    final_visit_failures: 1,
    final_visit_failure_codes: ["invalid_credentials"],
    later_sign_in_success_on_same_install: true,
  });
  expect(result.cases[2]).toMatchObject({
    returned_from_signed_in_screen: true,
    final_visit_attempts: 0,
    final_visit_failures: 0,
    final_visit_successes: 0,
  });
  expect(JSON.stringify(result)).not.toContain("install-a");
  expect(JSON.stringify(result)).not.toContain("session-a");
});

test("does not assign an end emitted after an update to that version's original activity", () => {
  const rows = [
    event("screen_view", at("01:00"), {}, { app_version: "1.0.0-beta.90" }),
    // The next launch also reports an old OS exit / process-death form ending.
    event("app_exit", at("01:01")),
    event("form_abandon", at("01:01")),
    event("session_end", at("01:01"), { last_screen: "sign-in" }),
  ];
  expect(diagnoseSignInExits(rows, end).cases[0]).toMatchObject({
    reporting_version: "1.0.0-beta.91",
    observed_session_versions: ["1.0.0-beta.90"],
  });
});

test("marks missing final-screen evidence unknown instead of claiming no attempted sign-in", () => {
  const result = diagnoseSignInExits(
    [event("session_end", at("01:00"), { last_screen: "sign-in" })],
    end,
  );
  expect(result.cases[0].final_sign_in_visit_observed).toBe(false);
  expect(result.cases[0].returned_from_signed_in_screen).toBe(false);
  expect(result.cases[0].final_visit_attempts).toBeNull();
  expect(result.cases[0].final_visit_failures).toBeNull();
});

test("uses exclusive receipt cutoff and inclusive day start without counting duplicate sessions as people", () => {
  const rows = [
    event("session_end", "2026-12-06T15:00:00Z", { last_screen: "sign-in" }),
    event("session_end", at("15:00"), { last_screen: "sign-in" }),
    event("session_end", at("01:00"), { last_screen: "sign-in" }),
  ];
  const result = diagnoseSignInExits(rows, end);
  expect(result.received_sign_in_end_events).toBe(2);
  expect(result.received_sign_in_end_sessions).toBe(1);
  expect(result.received_sign_in_end_installs).toBe(1);
});

test("reports real final-visit errors and transport failures without borrowing an earlier visit", () => {
  const rows = [
    event("screen_view", at("01:00")),
    event("error", at("01:01")),
    event("screen_view", at("01:02"), {}, { screen: "today" }),
    event("screen_view", at("01:03")),
    event("crash", at("01:04")),
    event("api_call", at("01:05"), { status: 503 }),
    event("api_call", at("01:06"), { status: 0 }),
    event("api_call", at("01:07"), { status: 200 }),
    event("session_end", at("01:08"), { last_screen: "sign-in" }),
  ];
  expect(diagnoseSignInExits(rows, end).cases[0]).toMatchObject({
    final_visit_attempts: 0,
    final_visit_failures: 0,
    final_visit_error_events: 1,
    final_visit_failed_calls: 2,
  });
  const missing = diagnoseSignInExits(rows.slice(-1), end).cases[0];
  expect(missing.final_visit_error_events).toBeNull();
  expect(missing.final_visit_failed_calls).toBeNull();
});

test("missing session or installation identifiers cannot join unrelated sign-in evidence", () => {
  for (const missing of [{ install_id: null }, { session_id: null }]) {
    const rows = [
      event("screen_view", at("01:00"), {}, missing),
      event("error", at("01:01"), {}, missing),
      event("session_end", at("01:02"), { last_screen: "sign-in" }, missing),
    ];
    expect(diagnoseSignInExits(rows, end).cases[0]).toMatchObject({
      final_sign_in_visit_observed: false,
      final_visit_attempts: null,
      final_visit_error_events: null,
    });
  }
});

test("accepts explicit UTC cutoffs and refuses missing, ambiguous or impossible dates", () => {
  expect(parseArgs(["--end", "2026-12-07T15:00:00Z"])).toEqual(end);
  expect(
    parseArgs(["--end", "2026-12-07T15:00:00.123Z"]).getUTCMilliseconds(),
  ).toBe(123);
  for (const args of [
    [],
    ["--end"],
    ["--other", end.toISOString()],
    ["--end", "2026-12-07"],
    ["--end", "2026-02-30T15:00:00Z"],
    ["--end", "not-a-date"],
  ])
    expect(() => parseArgs(args)).toThrow();
});

test("CLI failures do not echo connection strings or other input values", async () => {
  const error = spyOn(console, "error").mockImplementation(() => {});
  try {
    expect(
      await main(["--end", "private-input"], {
        DATABASE_URL: "private-connection",
      }),
    ).toBe(1);
    expect(error).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(error.mock.calls)).not.toContain("private-input");
    expect(JSON.stringify(error.mock.calls)).not.toContain(
      "private-connection",
    );
  } finally {
    error.mockRestore();
  }
});

test("fails closed when a bounded SQL read would truncate results", async () => {
  const query = Object.assign(
    async () => [{ transaction_read_only: "on" }],
    {},
  );
  let calls = 0;
  const db = {
    begin: async (mode, fn) => {
      expect(mode).toBe("read only");
      return fn(async () =>
        ++calls === 3 ? Array(MAX_EVENTS + 1).fill({}) : query(),
      );
    },
  };
  await expect(readSignInEvents(db, end)).rejects.toThrow(
    "incomplete diagnosis",
  );
});

// SQL fixtures use only session-local temporary tables on a named lane DB, never retained application data.
const laneUrl = process.env.SP_LANE && process.env.DATABASE_URL;
const lane = laneUrl && new URL(laneUrl).pathname.startsWith("/sunpride_lane_");
describe.skipIf(!lane)("read-only SQL on lane-local temporary fixtures", () => {
  let db;
  beforeAll(async () => {
    db = createDb(laneUrl, { max: 1 });
    await db`create temporary table profiles (id uuid primary key, email text)`;
    await db`create temporary table telemetry_events (
      id uuid primary key, ts timestamptz, received_at timestamptz, app text, app_version text,
      profile_id uuid, install_id uuid, session_id uuid, type text, screen text, props jsonb)`;
    const installs = new Map(),
      sessions = new Map();
    for (const e of sample) {
      if (!installs.has(e.install_id))
        installs.set(e.install_id, crypto.randomUUID());
      if (!sessions.has(e.session_id))
        sessions.set(e.session_id, crypto.randomUUID());
      await db`insert into pg_temp.telemetry_events values (${crypto.randomUUID()}, ${e.ts}::timestamptz,
        ${e.received_at}::timestamptz, 'field_android', ${e.app_version}, null, ${installs.get(e.install_id)}, ${sessions.get(e.session_id)},
        ${e.type}, ${e.screen}, ${JSON.stringify({ ...e.props, message: "must not export", email: "must not export" })}::text::jsonb)`;
    }
    // A test identity's anonymous history is excluded too, even when its identity appears only later.
    const testProfile = crypto.randomUUID(),
      testInstall = crypto.randomUUID();
    const excludedProfile = crypto.randomUUID(),
      excludedInstall = crypto.randomUUID();
    await db`insert into pg_temp.profiles values (${testProfile}, 'fixture@sp.test'),
      (${excludedProfile}, 'team@sunpride.test')`;
    for (const [profile, installation] of [
      [testProfile, testInstall],
      [excludedProfile, excludedInstall],
    ]) {
      for (const identified of [false, true])
        await db`insert into pg_temp.telemetry_events values (${crypto.randomUUID()}, ${at("05:00")}::timestamptz,
          ${at("05:00")}::timestamptz, 'field_android', '1.0.0-beta.91', ${identified ? profile : null},
          ${installation}, ${crypto.randomUUID()}, 'session_end', 'sign-in', '{"last_screen":"sign-in"}'::jsonb)`;
    }
    for (const version of ["0.1.0", "1.0.0-dev", "1.0.0-beta.91"])
      await db`insert into pg_temp.telemetry_events values (${crypto.randomUUID()}, ${at("06:00")}::timestamptz,
        ${at("06:00")}::timestamptz, ${version.endsWith("91") ? "van_android" : "field_android"},
        ${version}, null, ${crypto.randomUUID()}, ${crypto.randomUUID()}, 'session_end', 'sign-in',
        '{"last_screen":"sign-in"}'::jsonb)`;
  });
  afterAll(async () => {
    await db?.close();
  });
  test("uses real read-only Postgres, excludes test/dev/other-app activity, and returns only allowed facts", async () => {
    const rows = await readSignInEvents(db, end, ["team@sunpride.test"]);
    expect(rows).toHaveLength(sample.length);
    expect(diagnoseSignInExits(rows, end)).toEqual(
      diagnoseSignInExits(sample, end),
    );
    expect(
      rows.every(
        (e) =>
          !Object.hasOwn(e.props, "message") &&
          !Object.hasOwn(e.props, "email"),
      ),
    ).toBe(true);
    expect(rows.every((e) => e.app_version === "1.0.0-beta.91")).toBe(true);
  });
});
