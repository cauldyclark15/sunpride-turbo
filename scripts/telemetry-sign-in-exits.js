#!/usr/bin/env bun
/** SP-0293: diagnose a sign-in stopping-point alert without treating every exit as a failed login. */
import { readFileSync } from "node:fs";
import { createDb } from "../packages/db/src/client.js";

const DAY = 86_400_000;
export const MAX_EVENTS = 100_000;
const DEV_VERSION = "(dev|debug|perf|snapshot|local|integrity|^0\\.)";
const RELEASE_VERSION = "^[1-9][0-9]*\\.[0-9]+\\.[0-9]+(-beta\\.[0-9]+)?$";
const TEST_EMAIL =
  "(@sp\\.test$|\\.invalid$|example\\.com$|@system\\.sunpride\\.local$)";

/** @param {string[]} args */
export function parseArgs(args) {
  if (args.length !== 2 || args[0] !== "--end")
    throw new Error("Use --end with the review's UTC timestamp");
  const value = args[1];
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(value))
    throw new Error("Use a UTC ISO timestamp for --end");
  const end = new Date(value);
  if (
    !Number.isFinite(end.getTime()) ||
    end.toISOString() !== value.replace(/(?<!\.\d{3})Z$/, ".000Z")
  )
    throw new Error("Invalid review timestamp");
  return end;
}

/** Only allowlisted facts are read. No names, emails, messages, request bodies or credentials leave SQL.
 * The optional exclusion list is the same operator-maintained list used by the nightly review.
 * @param {any} db @param {Date} end @param {string[]} [excludedEmails] */
export async function readSignInEvents(db, end, excludedEmails = []) {
  const since = new Date(end.getTime() - 8 * DAY);
  return db.begin("read only", async (/** @type {any} */ t) => {
    await t`set local statement_timeout = '30s'`;
    const [mode] = await t`show transaction_read_only`;
    if (mode.transaction_read_only !== "on")
      throw new Error("Read-only transaction required");
    const rows = await t`
      with test_profiles as (
        select id from profiles where lower(coalesce(email,'')) ~ ${TEST_EMAIL}
          or lower(coalesce(email,'')) in (select jsonb_array_elements_text(${JSON.stringify(excludedEmails)}::text::jsonb))
      ), test_installs as (
        select distinct install_id from telemetry_events
        where received_at >= ${since} and received_at < ${end}
          and install_id is not null and profile_id in (select id from test_profiles)
      )
      select e.ts, e.received_at, e.app_version, e.install_id, e.session_id, e.type,
        coalesce(nullif(e.screen,''), e.props->>'screen') as screen,
        jsonb_strip_nulls(jsonb_build_object(
          'last_screen', e.props->'last_screen', 'process', e.props->'process',
          'step', e.props->'step', 'status', e.props->'status',
          'error_code', e.props->'error_code')) as props
      from telemetry_events e
      where e.app = 'field_android' and e.received_at >= ${since} and e.received_at < ${end}
        and (e.profile_id is null or e.profile_id not in (select id from test_profiles))
        and (e.install_id is null or e.install_id not in (select install_id from test_installs))
        and coalesce(e.app_version,'') !~* ${DEV_VERSION}
        and (e.app_version is null or e.app_version ~ ${RELEASE_VERSION})
      order by e.ts, e.received_at, e.id
      limit ${MAX_EVENTS + 1}`;
    if (rows.length > MAX_EVENTS)
      throw new Error("Too many events; refusing an incomplete diagnosis");
    return rows;
  });
}

/** An installation is not a person. A received session_end may describe an older day/version.
 * Authentication failure counts use only explicit sign_in process outcomes, never a screen name.
 * @param {any[]} rows @param {Date} end */
export function diagnoseSignInExits(rows, end) {
  const stop = end.getTime();
  const start = stop - DAY;
  const baseStart = start - 7 * DAY;
  const ms = (/** @type {any} */ value) => new Date(value).getTime();
  const within = (/** @type {number} */ value, lower = start) =>
    value >= lower && value < stop;
  const events = rows
    .filter((e) => within(ms(e.received_at), baseStart))
    .sort((a, b) => ms(a.ts) - ms(b.ts));
  /** @type {Map<string, any[]>} */ const sessions = new Map();
  for (const e of events) {
    if (!e.session_id || !e.install_id) continue;
    const key = `${e.install_id}:${e.session_id}`;
    if (!sessions.has(key)) sessions.set(key, []);
    sessions.get(key).push(e);
  }
  const ends = events.filter(
    (e) =>
      e.type === "session_end" &&
      (e.props.last_screen ?? e.screen) === "sign-in",
  );
  const received = ends.filter((e) => within(ms(e.received_at)));
  const occurred = ends.filter((e) => within(ms(e.ts)));
  const views = events.filter(
    (e) =>
      e.type === "screen_view" && e.screen === "sign-in" && within(ms(e.ts)),
  );
  const installs = (/** @type {any[]} */ es) =>
    new Set(es.map((e) => e.install_id).filter(Boolean)).size;
  const sessionCount = (/** @type {any[]} */ es) =>
    new Set(
      es
        .filter((e) => e.session_id && e.install_id)
        .map((e) => `${e.install_id}:${e.session_id}`),
    ).size;
  /** @type {Map<string, number>} */ const latestSuccess = new Map();
  for (const e of events) {
    if (
      e.install_id &&
      e.type === "process" &&
      e.props.process === "sign_in" &&
      e.props.status === "completed"
    )
      latestSuccess.set(e.install_id, ms(e.ts));
  }
  const cases = received.map((e, i) => {
    const history = (
      sessions.get(`${e.install_id}:${e.session_id}`) ?? []
    ).filter((h) => ms(h.ts) <= ms(e.ts));
    const screens = history.filter((h) => h.type === "screen_view");
    const finalView = screens.at(-1);
    // A mismatching/missing final view cannot prove which visit the attempt belongs to.
    const finalVisitKnown = finalView?.screen === "sign-in";
    const finalVisit = finalVisitKnown
      ? history.filter((h) => ms(h.ts) >= ms(finalView.ts))
      : [];
    const attempts = finalVisit.filter(
      (h) => h.type === "process" && h.props.process === "sign_in",
    );
    const failures = attempts.filter((h) => h.props.status === "failed");
    return {
      case: i + 1,
      occurred_at: new Date(e.ts).toISOString(),
      received_at: new Date(e.received_at).toISOString(),
      occurred_in_review_day: within(ms(e.ts)),
      // A deferred end is emitted by the NEXT launch, possibly after an update.
      reporting_version: e.app_version,
      observed_session_versions: [
        ...new Set(
          history
            // Exit/abandon records can also be synthesized by the next launch.
            .filter((h) => h.type === "screen_view")
            .map((h) => h.app_version)
            .filter(Boolean),
        ),
      ],
      final_sign_in_visit_observed: finalVisitKnown,
      returned_from_signed_in_screen:
        finalVisitKnown &&
        screens
          .slice(0, -1)
          .some(
            (h) =>
              ![
                "sign-in",
                "unlock",
                "register-phone",
                "phone-removed",
                "change-password/required",
              ].includes(h.screen),
          ),
      final_visit_attempts: finalVisitKnown
        ? attempts.filter((h) => h.props.status === "started").length
        : null,
      final_visit_failures: finalVisitKnown ? failures.length : null,
      final_visit_failure_codes: [
        ...new Set(failures.map((h) => h.props.error_code).filter(Boolean)),
      ],
      final_visit_error_events: finalVisitKnown
        ? finalVisit.filter((h) => h.type === "error" || h.type === "crash")
            .length
        : null,
      final_visit_failed_calls: finalVisitKnown
        ? finalVisit.filter(
            (h) =>
              h.type === "api_call" &&
              typeof h.props.status === "number" &&
              (h.props.status === 0 || h.props.status >= 400),
          ).length
        : null,
      final_visit_successes: finalVisitKnown
        ? attempts.filter((h) => h.props.status === "completed").length
        : null,
      later_sign_in_success_on_same_install:
        (latestSuccess.get(e.install_id) ?? -Infinity) > ms(e.ts),
    };
  });
  const baseline = events.filter(
    (e) => ms(e.ts) >= baseStart && ms(e.ts) < start,
  );
  return {
    app: "field_android",
    window_start: new Date(start).toISOString(),
    window_end: end.toISOString(),
    received_sign_in_end_events: received.length,
    received_sign_in_end_sessions: sessionCount(received),
    received_sign_in_end_installs: installs(received),
    received_ends_from_older_days: received.filter((e) => ms(e.ts) < start)
      .length,
    observed_occurrence_day_end_events: occurred.length,
    observed_occurrence_day_end_sessions: sessionCount(occurred),
    observed_occurrence_day_end_installs: installs(occurred),
    observed_occurrence_day_viewing_sessions: sessionCount(views),
    observed_occurrence_day_viewing_installs: installs(views),
    baseline_observed_end_events: ends.filter(
      (e) => ms(e.ts) >= baseStart && ms(e.ts) < start,
    ).length,
    baseline_first_observed_event_at: baseline.length
      ? new Date(baseline[0].ts).toISOString()
      : null,
    baseline_observed_utc_days: new Set(
      baseline.map((e) => new Date(e.ts).toISOString().slice(0, 10)),
    ).size,
    cases,
    interpretation: [
      "Stops are not failed sign-ins. Viewing installs are not affected people.",
      "Occurrence-day counts include only events received by the review cutoff; late arrivals can change them.",
      "Observed baseline days do not establish complete coverage for the preceding week.",
      "A return from a signed-in screen does not prove a voluntary sign-out; the existing events do not record that choice.",
      "A later success on an installation does not identify the person or account that used it.",
      "The reporting version may be the next launch's version, not the version at the stopping point.",
    ],
  };
}

/** @param {string[]} args @param {Record<string,string|undefined>} [env] */
export async function main(args, env = process.env) {
  let db;
  try {
    const end = parseArgs(args);
    if (!env.DATABASE_URL?.trim())
      throw new Error("Database connection required");
    const excludedEmails = env.TELEMETRY_EXCLUDE_EMAILS_FILE
      ? readFileSync(env.TELEMETRY_EXCLUDE_EMAILS_FILE, "utf8")
          .split(/\r?\n/)
          .map((v) => v.trim().toLowerCase())
          .filter(Boolean)
      : [];
    db = createDb(env.DATABASE_URL, { max: 1, statementTimeoutMs: 30_000 });
    console.log(
      JSON.stringify(
        diagnoseSignInExits(
          await readSignInEvents(db, end, excludedEmails),
          end,
        ),
        null,
        2,
      ),
    );
    return 0;
  } catch {
    // Never expose a driver's URL, credentials, input values or returned rows in an error.
    console.error(
      "Sign-in exit diagnosis failed. Check the connection, schema, exclusion list and --end UTC timestamp.",
    );
    return 1;
  } finally {
    await db?.close();
  }
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
