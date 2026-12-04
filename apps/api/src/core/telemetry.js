/**
 * SP-0275: telemetry ingestion, server-error capture and retention (shared contract v1,
 * ~/cnc/_plans/telemetry/CONTRACT.md). Telemetry must never break or slow the app: the batch
 * endpoint accepts anyone (identity only when a valid session/access token comes with it) and
 * server-error capture is fire-and-forget through a bounded in-memory queue.
 */
import { ApiError, invalid } from "./errors.js";
import { take } from "./rate.js";
import { mask } from "./redact.js";
import { isPlainObject, isUuid, sha256Hex } from "./util.js";

export const TELEMETRY_PATH = "/api/v1/telemetry/batch";
export const MAX_BATCH_BYTES = 256 * 1024;
export const MAX_EVENTS = 200;
export const MAX_PROPS_BYTES = 8 * 1024;
/** Batches per app install, and per network address (an office or a phone carrier NAT shares one). */
export const INSTALL_POLICY = { limit: 60, windowMs: 600_000 };
export const IP_POLICY = { limit: 1200, windowMs: 600_000 };
export const RETENTION_DAYS = 90;
const SKEW_MS = 30 * 86_400_000;

export const APPS = Object.freeze([
  "web",
  "field_android",
  "van_android",
  "api",
]);
export const EVENT_TYPES = Object.freeze([
  "session_start",
  "session_end",
  "screen_view",
  "screen_leave",
  "error",
  "crash",
  "app_exit",
  "api_call",
  "form_start",
  "form_field_error",
  "form_submit",
  "form_abandon",
  "process",
  "sync_health",
  "permission",
  "connectivity",
  "perf",
  "rage_click",
  "update_prompt",
]);
const PLATFORM_KEYS = [
  "os",
  "os_version",
  "device_model",
  "browser",
  "locale",
  "screen",
  "network",
];
const PERMISSIONS = [
  "location",
  "background_location",
  "camera",
  "notifications",
];
/** Prop keys that would carry personal data rather than a field name. */
const PERSONAL_KEYS = new Set([
  "value",
  "text",
  "name",
  "phone",
  "email",
  "tin",
  "address",
  "lat",
  "lng",
  "lon",
  "latitude",
  "longitude",
]);
const PERSONAL_PARTS =
  /phone|e_?mail|password|passcode|token|cookie|secret|address|(?:^|_)tin$/;

/** Text Postgres can store: no NUL, no lone surrogate. @param {string} s @param {number} max */
const clean = (s, max) =>
  s
    .slice(0, max)
    .replace(
      /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g,
      "\ufffd",
    )
    .replaceAll("\u0000", "");

/** @param {unknown} v @param {number} max */
const optText = (v, max) => (typeof v === "string" && v ? clean(v, max) : null);

/** @param {string} key @param {string} type @param {unknown} v */
function personalKey(key, type, v) {
  const k = key.toLowerCase();
  // Contract props that reuse a personal-looking key name for a fixed code or a number.
  if (type === "permission" && k === "name")
    return !PERMISSIONS.includes(/** @type {any} */ (v));
  if (type === "perf" && k === "value")
    return !(typeof v === "number" && Number.isFinite(v));
  return PERSONAL_KEYS.has(k) || PERSONAL_PARTS.test(k);
}

/** @param {unknown} v @param {string} type @param {number} depth @returns {unknown} */
function cleanValue(v, type, depth) {
  if (v === null || typeof v === "boolean") return v;
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (typeof v === "string") return clean(v, 300);
  if (Array.isArray(v))
    return v
      .slice(0, 50)
      .map((x) => cleanValue(x, type, depth + 1))
      .filter((x) => x !== undefined);
  if (isPlainObject(v) && depth < 3) return cleanObject(v, type, depth + 1);
  return undefined;
}

/** @param {Record<string, unknown>} o @param {string} type @param {number} depth */
function cleanObject(o, type, depth) {
  /** @type {Record<string, unknown>} */
  const out = {};
  for (const [key, v] of Object.entries(o)) {
    if (!key || key.length > 64 || personalKey(key, type, v)) continue;
    const value = cleanValue(v, type, depth);
    if (value !== undefined) out[clean(key, 64)] = value;
  }
  return out;
}

/** Event props: personal keys dropped, strings capped, free text redacted. @param {Record<string, unknown>} raw @param {string} type */
export function cleanProps(raw, type) {
  const props = cleanObject(raw, type, 0);
  for (const key of ["message", "description"])
    if (typeof raw[key] === "string") props[key] = clean(mask(raw[key]), 300);
  if (Array.isArray(raw.frames))
    props.frames = raw.frames
      .filter((f) => typeof f === "string")
      .slice(0, 30)
      .map((f) => clean(mask(f), 200));
  return props;
}

/** @param {unknown} v */
const uuid = (v) =>
  typeof v === "string" && isUuid(v.toLowerCase()) ? v.toLowerCase() : null;

/**
 * One event row, or null when the event is refused (the rest of the batch still counts).
 * @param {unknown} e @param {number} receivedAt
 */
export function parseEvent(e, receivedAt) {
  if (!isPlainObject(e)) return null;
  const id = uuid(e.id);
  if (!id || typeof e.type !== "string" || !EVENT_TYPES.includes(e.type))
    return null;
  const at =
    typeof e.ts === "string" || typeof e.ts === "number"
      ? new Date(e.ts).getTime()
      : NaN;
  if (!Number.isFinite(at)) return null;
  const raw = e.props === undefined || e.props === null ? {} : e.props;
  if (!isPlainObject(raw) || JSON.stringify(raw).length > MAX_PROPS_BYTES)
    return null;
  const props = cleanProps(raw, e.type);
  const sig =
    typeof raw.signature === "string" ? raw.signature.toLowerCase() : "";
  return {
    id,
    ts: new Date(
      Math.min(Math.max(at, receivedAt - SKEW_MS), receivedAt + SKEW_MS),
    ).toISOString(),
    type: e.type,
    screen: optText(e.screen, 200) ?? optText(props.screen, 200),
    signature: /^[0-9a-f]{8,64}$/.test(sig) ? sig : null,
    props,
  };
}

/** Whole-batch shape; a malformed batch is refused with 400 and the client drops it. @param {unknown} b */
export function parseBatch(b) {
  if (!isPlainObject(b)) throw invalid("Send a telemetry batch as JSON");
  if (typeof b.app !== "string" || !APPS.includes(b.app))
    throw invalid("app must be web, field_android, van_android or api");
  if (
    !Array.isArray(b.events) ||
    !b.events.length ||
    b.events.length > MAX_EVENTS
  )
    throw invalid(`events must be a list of 1 to ${MAX_EVENTS} events`);
  const installId = uuid(b.install_id);
  if (!installId) throw invalid("install_id must be a uuid");
  const sessionId = b.session_id == null ? null : uuid(b.session_id);
  if (b.session_id != null && !sessionId)
    throw invalid("session_id must be a uuid");
  if (b.platform != null && !isPlainObject(b.platform))
    throw invalid("platform must be an object");
  /** @type {Record<string, string>} */
  const platform = {};
  for (const key of PLATFORM_KEYS) {
    const v = optText(/** @type {any} */ (b.platform)?.[key], 100);
    if (v) platform[key] = v;
  }
  return {
    app: b.app,
    appVersion: optText(b.app_version, 100),
    build: optText(b.build, 100),
    installId,
    sessionId,
    platform,
    events: /** @type {unknown[]} */ (b.events),
  };
}

/** @param {any} actor */
function identity(actor) {
  return {
    profile_id: actor ? uuid(actor.profileId) : null,
    role: actor ? optText(actor.role, 50) : null,
    branch_id: actor ? uuid(actor.orgUnitId) : null,
  };
}

/** @param {any} db @param {Array<Record<string, unknown>>} rows @returns {Promise<number>} rows inserted */
export async function insertEvents(db, rows) {
  if (!rows.length) return 0;
  const inserted = await db`
    insert into telemetry_events (id, ts, app, app_version, build, install_id, session_id,
      profile_id, role, branch_id, type, screen, signature, props, platform)
    select id, ts, app, app_version, build, install_id, session_id,
      profile_id, role, branch_id, type, screen, signature, coalesce(props, '{}'), coalesce(platform, '{}')
    from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as x(
      id uuid, ts timestamptz, app text, app_version text, build text, install_id uuid, session_id uuid,
      profile_id uuid, role text, branch_id uuid, type text, screen text, signature text,
      props jsonb, platform jsonb)
    on conflict (id) do nothing
    returning id`;
  return inserted.length;
}

/** @param {any} c */
function clientIp(c) {
  const h = c.req.headers;
  const ip =
    h.get("cf-connecting-ip") ??
    h.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    c.server?.requestIP?.(c.req)?.address ??
    "unknown";
  return ip.slice(0, 64);
}

/** @param {any} db @param {string} key @param {{ limit: number, windowMs: number }} policy */
async function limit(db, key, policy) {
  const wait = await take(db, key, policy);
  if (wait > 0)
    throw new ApiError("rate_limited", 429, "Too many requests", true, {
      action: "retry",
      retryAfterMs: wait,
    });
}

/** @param {any} c */
export async function ingestBatch(c) {
  await limit(c.db, `telemetry:ip:${clientIp(c)}`, IP_POLICY);
  const batch = parseBatch(c.body);
  await limit(c.db, `telemetry:install:${batch.installId}`, INSTALL_POLICY);
  const receivedAt = Date.now();
  const who = identity(c.actor);
  const rows = [];
  for (const e of batch.events) {
    const event = parseEvent(e, receivedAt);
    if (!event) continue;
    rows.push({
      ...event,
      app: batch.app,
      app_version: batch.appVersion,
      build: batch.build,
      install_id: batch.installId,
      session_id: batch.sessionId,
      ...who,
      platform: batch.platform,
    });
  }
  const accepted = await insertEvents(c.db, rows);
  return {
    accepted,
    duplicates: rows.length - accepted,
    rejected: batch.events.length - rows.length,
  };
}

/** Delete telemetry older than 90 days in small chunks, and its spent rate-limit counters. @param {any} db */
export async function purgeTelemetry(db) {
  let deleted = 0;
  for (;;) {
    const rows = await db`
      delete from telemetry_events where id in (
        select id from telemetry_events
        where received_at < now() - make_interval(days => ${RETENTION_DAYS}) limit 5000)
      returning id`;
    deleted += rows.length;
    if (rows.length < 5000) break;
  }
  await db`delete from rate_limits where bucket_key like 'telemetry:%' and updated_at < now() - interval '1 day'`;
  return deleted;
}

/** Stack frames of a server error, nearest first. @param {unknown} error */
function stackFrames(error) {
  const stack =
    error instanceof Error && typeof error.stack === "string"
      ? error.stack
      : "";
  return stack
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.startsWith("at "))
    .map((l) => l.slice(3));
}

/** Signature frame: our own code only, no line numbers, path from apps/ or packages/. @param {string} f */
const normalizeFrame = (f) =>
  f
    .replace(/:\d+(?::\d+)?\)?$/, "")
    .replace(/\(?[^\s(]*?\/((?:apps|packages)\/)/, "$1");

/** sha256(app + error_type + first 5 in-app frames normalized), first 16 hex. @param {string} errorType @param {string[]} frames */
export function serverSignature(errorType, frames) {
  const own = frames.filter(
    (f) => /\/(?:apps|packages)\//.test(f) && !f.includes("node_modules"),
  );
  const pick = (own.length ? own : frames).slice(0, 5).map(normalizeFrame);
  return sha256Hex(`api${errorType}${pick.join("\n")}`).slice(0, 16);
}

/**
 * The `app='api'` error row for an unhandled exception or a 5xx response. Never bodies.
 * @param {{ method: string, route: string, status: number, durationMs: number, error?: unknown, actor?: any }} e
 */
export function serverErrorRow(e) {
  const errorType =
    e.error instanceof ApiError
      ? `ApiError:${e.error.code}`
      : e.error instanceof Error
        ? e.error.name || "Error"
        : e.error === undefined
          ? "Response"
          : typeof e.error;
  const frames = stackFrames(e.error);
  const signature = serverSignature(errorType, frames);
  const message = e.error instanceof Error ? e.error.message : "";
  const endpoint = `${e.method} ${e.route}`;
  return {
    id: crypto.randomUUID(),
    ts: new Date().toISOString(),
    app: "api",
    app_version: null,
    build: null,
    install_id: null,
    session_id: null,
    ...identity(e.actor),
    type: "error",
    screen: null,
    signature,
    props: {
      kind: "server",
      error_type: clean(errorType, 100),
      message: clean(mask(message), 300),
      frames: frames.slice(0, 30).map((f) => clean(mask(f), 200)),
      signature,
      http_status: e.status,
      endpoint: clean(endpoint, 200),
      duration_ms: Math.max(0, Math.round(e.durationMs)),
      fatal: false,
    },
    platform: {},
  };
}

/**
 * Fire-and-forget recorder: `record` only queues (bounded, oldest dropped) and never throws;
 * rows are written in batches off the request path.
 * @param {any} db @param {{ flushMs?: number, max?: number, log?: (m: string) => void }} [opts]
 */
export function createServerErrorRecorder(db, opts = {}) {
  const max = opts.max ?? 500;
  const log = opts.log ?? ((m) => console.error(m));
  /** @type {Array<Record<string, unknown>>} */
  const queue = [];
  /** @type {ReturnType<typeof setTimeout>|null} */
  let timer = null;
  /** @type {Promise<void>|null} */
  let flushing = null;

  async function drain() {
    while (queue.length) {
      const rows = queue.splice(0, 100);
      try {
        await insertEvents(db, rows);
      } catch (error) {
        log(
          `[telemetry] server errors not saved: ${error instanceof Error ? error.message : String(error)}`,
        );
        return;
      }
    }
  }
  function flush() {
    if (timer) clearTimeout(timer);
    timer = null;
    const run = (flushing ?? Promise.resolve()).then(drain);
    flushing = run;
    void run.finally(() => {
      if (flushing === run) flushing = null;
    });
    return run;
  }
  return {
    /** @param {Parameters<typeof serverErrorRow>[0]} e */
    record(e) {
      try {
        if (queue.length >= max) queue.shift();
        queue.push(serverErrorRow(e));
        if (!timer) {
          timer = setTimeout(() => void flush(), opts.flushMs ?? 2000);
          timer.unref?.();
        }
      } catch {
        // Telemetry never affects the response.
      }
    },
    flush,
    get pending() {
      return queue.length;
    },
  };
}

/** @param {any} router @param {{ scheduler: any }} platform */
export function installTelemetry(router, platform) {
  router.post(TELEMETRY_PATH, ingestBatch, {
    maxBytes: MAX_BATCH_BYTES,
    anyCaller: true,
  });
  platform.scheduler.daily(
    "03:30",
    "Asia/Manila",
    "telemetry.retention",
    async (/** @type {any} */ c) => {
      await purgeTelemetry(c.db);
    },
  );
}
