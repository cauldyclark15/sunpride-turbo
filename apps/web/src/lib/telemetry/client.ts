/**
 * First-party website telemetry (SP-0276, contract v1:
 * ~/cnc/_plans/telemetry/CONTRACT.md). Events queue in localStorage and go to
 * `POST /api/v1/telemetry/batch` every 10 s, at 50 events, and by
 * `navigator.sendBeacon` when the tab is hidden or closed.
 *
 * Never throws, never blocks the page, sends no typed values: callers pass
 * field NAMES, route templates and redacted errors only. A no-op on the
 * server and in tests unless a test enables it with `configureTelemetry`.
 */
import { EventQueue, type KeyValueStorage, type QueuedEvent } from "./queue";
import { describeError } from "./redact";

export const TELEMETRY_ENDPOINT = "/api/v1/telemetry/batch";
export const FLUSH_INTERVAL_MS = 10_000;
export const FLUSH_AT = 50;
export const BATCH_MAX = 50;
/** A tab hidden longer than this starts a new session when it comes back. */
export const SESSION_IDLE_MS = 30 * 60 * 1000;
export const BACKOFF_BASE_MS = 10_000;
export const BACKOFF_MAX_MS = 10 * 60 * 1000;
const SLOW_API_MS = 3000;

const KEYS = {
  queue: "sp_tel_queue",
  install: "sp_tel_install",
  session: "sp_tel_session",
} as const;

export type EventType =
  | "session_start"
  | "session_end"
  | "screen_view"
  | "screen_leave"
  | "error"
  | "api_call"
  | "form_start"
  | "form_field_error"
  | "form_submit"
  | "form_abandon"
  | "process"
  | "connectivity"
  | "perf"
  | "rage_click";

export type ErrorKind =
  "js" | "unhandled_rejection" | "react_boundary" | "api" | "network";

/** Things the page lifecycle tells forms about. */
export type LifecycleSignal = "close" | "background" | "session_end";

type SessionState = {
  id: string;
  started: number;
  hidden_at?: number;
  ended?: boolean;
  build: string;
};

export type ApiCallInfo = {
  method: string;
  endpoint: string;
  status: number;
  duration_ms: number;
  offline: boolean;
};

export type TelemetryDeps = {
  enabled: boolean;
  fetchImpl?: typeof fetch;
  local?: KeyValueStorage | null;
  session?: KeyValueStorage | null;
  sendBeacon?: ((url: string, data: Blob) => boolean) | null;
  now?: () => number;
  random?: () => number;
  appVersion?: string;
  platform?: Record<string, string>;
  online?: () => boolean;
};

function uuid(): string {
  try {
    if (typeof globalThis.crypto?.randomUUID === "function")
      return globalThis.crypto.randomUUID();
  } catch {
    // fall through
  }
  const bytes = new Uint8Array(16);
  try {
    globalThis.crypto.getRandomValues(bytes);
  } catch {
    for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0"));
  return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex.slice(6, 8).join("")}-${hex.slice(8, 10).join("")}-${hex.slice(10).join("")}`;
}

function safeStorage(kind: "localStorage" | "sessionStorage") {
  try {
    const storage = globalThis[kind];
    return storage ?? null;
  } catch {
    return null;
  }
}

/** The deployed git short sha (set at build time from the image tag). */
export function buildSha(): string {
  try {
    return process.env.NEXT_PUBLIC_SP_COMMIT || "local";
  } catch {
    return "local";
  }
}

function browserName(ua: string) {
  const match =
    /(Edg|OPR|SamsungBrowser|Firefox|Chrome|CriOS|FxiOS)\/(\d+)/.exec(ua) ??
    (/Version\/(\d+).*Safari/.exec(ua)
      ? ["", "Safari", /Version\/(\d+)/.exec(ua)![1]]
      : null);
  if (!match) return "unknown";
  const names: Record<string, string> = {
    Edg: "Edge",
    OPR: "Opera",
    CriOS: "Chrome",
    FxiOS: "Firefox",
    SamsungBrowser: "Samsung Internet",
  };
  return `${names[match[1]!] ?? match[1]} ${match[2]}`;
}

function osName(ua: string) {
  const android = /Android (\d+)/.exec(ua);
  if (android) return ["Android", android[1]!];
  const ios = /(?:iPhone|iPad|iPod).*OS (\d+)/.exec(ua);
  if (ios) return ["iOS", ios[1]!];
  if (/Windows NT/.test(ua))
    return ["Windows", /Windows NT ([\d.]+)/.exec(ua)?.[1] ?? ""];
  if (/Mac OS X/.test(ua))
    return [
      "macOS",
      (/Mac OS X ([\d_]+)/.exec(ua)?.[1] ?? "").replace(/_/g, "."),
    ];
  if (/CrOS/.test(ua)) return ["ChromeOS", ""];
  if (/Linux/.test(ua)) return ["Linux", ""];
  return ["unknown", ""];
}

export function networkState(): string {
  try {
    if (typeof navigator === "undefined") return "unknown";
    if (navigator.onLine === false) return "offline";
    const type = (navigator as Navigator & { connection?: { type?: string } })
      .connection?.type;
    if (type === "wifi" || type === "ethernet") return "wifi";
    if (type === "cellular") return "cellular";
    return "unknown";
  } catch {
    return "unknown";
  }
}

function browserPlatform(): Record<string, string> {
  try {
    const ua = navigator.userAgent ?? "";
    const [os, osVersion] = osName(ua);
    return {
      os: os!,
      os_version: osVersion!,
      browser: browserName(ua),
      locale: navigator.language ?? "",
      screen: `${screen.width}x${screen.height}`,
      network: networkState(),
    };
  } catch {
    return {};
  }
}

export class Telemetry {
  readonly enabled: boolean;
  private readonly queue: EventQueue;
  private readonly local: KeyValueStorage | null;
  private readonly sessionStore: KeyValueStorage | null;
  private readonly fetchImpl: typeof fetch | undefined;
  private readonly sendBeacon: TelemetryDeps["sendBeacon"];
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly online: () => boolean;
  readonly appVersion: string;
  private readonly platformInfo: Record<string, string>;
  private installId = "";
  private session: SessionState | null = null;
  private unloaded: SessionState | null = null;
  private screen: string | null = null;
  private screenSince = 0;
  private failures = 0;
  private nextAttemptAt = 0;
  private flushing = false;
  private readonly lifecycle = new Set<(signal: LifecycleSignal) => void>();
  private readonly apiListeners = new Set<(info: ApiCallInfo) => void>();
  private readonly recentErrors = new Map<string, number>();

  constructor(deps: TelemetryDeps) {
    this.enabled = deps.enabled;
    this.local = deps.local ?? null;
    this.sessionStore = deps.session ?? null;
    this.now = deps.now ?? Date.now;
    this.random = deps.random ?? Math.random;
    this.queue = new EventQueue(this.local, KEYS.queue, this.now);
    this.fetchImpl = deps.fetchImpl;
    this.sendBeacon = deps.sendBeacon ?? null;
    this.online = deps.online ?? (() => true);
    this.appVersion = deps.appVersion ?? buildSha();
    this.platformInfo = deps.platform ?? {};
  }

  // ----- identity -------------------------------------------------------

  install(): string {
    if (this.installId) return this.installId;
    try {
      const saved = this.local?.getItem(KEYS.install);
      if (saved && /^[0-9a-f-]{36}$/i.test(saved))
        return (this.installId = saved);
    } catch {
      // memory only
    }
    this.installId = uuid();
    try {
      this.local?.setItem(KEYS.install, this.installId);
    } catch {
      // memory only
    }
    return this.installId;
  }

  private readSession(): SessionState | null {
    if (this.session) return this.session;
    try {
      const raw = this.sessionStore?.getItem(KEYS.session);
      if (raw) {
        const parsed = JSON.parse(raw) as SessionState;
        if (parsed && typeof parsed.id === "string") return parsed;
      }
    } catch {
      // ignore
    }
    return null;
  }

  private saveSession(state: SessionState) {
    this.session = state;
    try {
      this.sessionStore?.setItem(KEYS.session, JSON.stringify(state));
    } catch {
      // memory only
    }
  }

  sessionId(): string {
    // Late events of an unloading page (web vitals on hide) stay in the session that just ended.
    return this.session?.id ?? this.unloaded?.id ?? this.begin();
  }

  /**
   * Starts (or continues) the tab's session. A tab that was closed/reloaded,
   * or hidden for 30 min, gets a new session; a new build gives reason `update`.
   */
  begin(): string {
    const previous = this.readSession();
    const now = this.now();
    if (previous && !previous.ended) {
      if (previous.hidden_at && now - previous.hidden_at > SESSION_IDLE_MS) {
        this.end(previous, previous.hidden_at);
        return this.fresh("resume");
      }
      this.session = previous;
      return previous.id;
    }
    if (!previous) return this.fresh("launch");
    return this.fresh(previous.build !== this.appVersion ? "update" : "resume");
  }

  private fresh(reason: "launch" | "resume" | "update") {
    const state: SessionState = {
      id: uuid(),
      started: this.now(),
      build: this.appVersion,
    };
    this.saveSession(state);
    this.track("session_start", { reason });
    return state.id;
  }

  private end(state: SessionState, at: number) {
    this.emit(
      "session_end",
      {
        duration_ms: Math.max(0, at - state.started),
        last_screen: this.screen,
      },
      state.id,
      at,
    );
    this.saveSession({ ...state, ended: true });
  }

  // ----- events ---------------------------------------------------------

  currentScreen() {
    return this.screen;
  }

  /** `screen` overrides the current one (a form abandoned by leaving its page belongs to that page). */
  track(
    type: EventType,
    props: Record<string, unknown> = {},
    screen?: string | null,
  ) {
    if (!this.enabled) return;
    try {
      this.emit(type, props, this.sessionId(), this.now(), screen);
    } catch {
      // never break the page
    }
  }

  private emit(
    type: EventType,
    props: Record<string, unknown>,
    sessionId: string,
    at = this.now(),
    screen?: string | null,
  ) {
    const event: QueuedEvent = {
      id: uuid(),
      ts: new Date(at).toISOString(),
      type,
      screen:
        screen !== undefined
          ? screen
          : typeof props.screen === "string" &&
              (type === "screen_view" || type === "screen_leave")
            ? props.screen
            : this.screen,
      props,
      session_id: sessionId,
    };
    this.queue.push(event);
    if (this.queue.size() >= FLUSH_AT) void this.flush();
  }

  /** Route changed: `screen_leave` for the old template, `screen_view` for the new one. */
  setScreen(screen: string, loadMs?: number) {
    if (!this.enabled || screen === this.screen) return;
    const from = this.screen;
    const now = this.now();
    if (from)
      this.track("screen_leave", {
        screen: from,
        dwell_ms: now - this.screenSince,
      });
    this.screen = screen;
    this.screenSince = now;
    this.track("screen_view", {
      screen,
      from_screen: from,
      ...(loadMs !== undefined ? { load_ms: Math.round(loadMs) } : {}),
    });
  }

  /** `error` event with redacted message/frames and a stable signature. Rate-limited per signature. */
  async error(
    kind: ErrorKind,
    error: unknown,
    extra: Record<string, unknown> = {},
  ): Promise<void> {
    if (!this.enabled) return;
    try {
      const details = await describeError("web", error);
      const now = this.now();
      const last = this.recentErrors.get(details.signature) ?? 0;
      if (now - last < 10_000) return;
      this.recentErrors.set(details.signature, now);
      if (this.recentErrors.size > 200) this.recentErrors.clear();
      this.track("error", { kind, fatal: false, ...details, ...extra });
    } catch {
      // never break the page
    }
  }

  /** Called by the API client for every call; records only failed (>=400/network) or slow (>3 s) ones. */
  apiCall(info: ApiCallInfo) {
    if (!this.enabled) return;
    try {
      for (const listener of this.apiListeners) listener(info);
      if (
        info.status === 0 ||
        info.status >= 400 ||
        info.duration_ms > SLOW_API_MS
      )
        this.track("api_call", { ...info });
    } catch {
      // never break the page
    }
  }

  onApiCall(listener: (info: ApiCallInfo) => void) {
    this.apiListeners.add(listener);
    return () => void this.apiListeners.delete(listener);
  }

  onLifecycle(listener: (signal: LifecycleSignal) => void) {
    this.lifecycle.add(listener);
    return () => void this.lifecycle.delete(listener);
  }

  private signal(signal: LifecycleSignal) {
    for (const listener of [...this.lifecycle]) {
      try {
        listener(signal);
      } catch {
        // one listener never stops the others
      }
    }
  }

  // ----- page lifecycle -------------------------------------------------

  /** Tab hidden: remember when, and send what is queued by beacon. */
  hidden() {
    if (!this.enabled) return;
    try {
      const state = this.readSession();
      if (state && !state.ended)
        this.saveSession({ ...state, hidden_at: this.now() });
      this.beacon();
    } catch {
      // ignore
    }
  }

  /** Tab visible again: after 10 min unfinished forms count as abandoned; after 30 min a new session starts. */
  visible() {
    if (!this.enabled) return;
    try {
      const state = this.readSession();
      if (!state?.hidden_at || state.ended) return;
      const away = this.now() - state.hidden_at;
      if (away > 10 * 60 * 1000)
        this.signal(away > SESSION_IDLE_MS ? "session_end" : "background");
      if (away > SESSION_IDLE_MS) {
        this.end(state, state.hidden_at);
        this.session = null;
        this.fresh("resume");
        const screen = this.screen;
        if (screen) {
          this.screen = null;
          this.setScreen(screen);
        }
      } else {
        const { hidden_at: _ignored, ...rest } = state;
        void _ignored;
        this.saveSession(rest);
      }
    } catch {
      // ignore
    }
  }

  /** Tab closed, reloaded or left: forms abandon, the screen and session end, everything goes by beacon. */
  pagehide() {
    if (!this.enabled) return;
    try {
      this.signal("close");
      const state = this.readSession();
      if (state && !state.ended) {
        if (this.screen)
          this.track("screen_leave", {
            screen: this.screen,
            dwell_ms: this.now() - this.screenSince,
          });
        this.end(state, this.now());
        this.unloaded = state;
      }
      this.session = null;
      this.beacon();
    } catch {
      // ignore
    }
  }

  /** Page restored from the back/forward cache: a new session on the same screen. */
  restored() {
    if (!this.enabled) return;
    try {
      this.unloaded = null;
      this.begin();
      const screen = this.screen;
      this.screen = null;
      if (screen) this.setScreen(screen);
    } catch {
      // ignore
    }
  }

  // ----- sending --------------------------------------------------------

  private body(events: QueuedEvent[]) {
    return JSON.stringify({
      app: "web",
      app_version: this.appVersion,
      build: this.appVersion,
      install_id: this.install(),
      session_id: events[0]!.session_id,
      platform: { ...this.platformInfo, network: networkState() },
      events: events.map(({ id, ts, type, screen, props }) => ({
        id,
        ts,
        type,
        screen,
        props,
      })),
    });
  }

  /** Next batch: one session's oldest events, at most 50. */
  private nextBatch(exclude: ReadonlySet<string> = new Set()) {
    const events = this.queue.all().filter((event) => !exclude.has(event.id));
    if (!events.length) return [];
    const session = events[0]!.session_id;
    return events
      .filter((event) => event.session_id === session)
      .slice(0, BATCH_MAX);
  }

  inBackoff() {
    return this.now() < this.nextAttemptAt;
  }

  private backoff() {
    this.failures += 1;
    const delay = Math.min(
      BACKOFF_BASE_MS * 2 ** (this.failures - 1),
      BACKOFF_MAX_MS,
    );
    this.nextAttemptAt = this.now() + delay * (0.75 + this.random() * 0.5);
  }

  /** Sends queued batches with fetch. 2xx removes, 400 drops the batch, 429/5xx/404/offline back off and keep. */
  async flush(): Promise<void> {
    if (!this.enabled || this.flushing || this.inBackoff()) return;
    const doFetch = this.fetchImpl ?? globalThis.fetch;
    if (!doFetch) return;
    if (!this.online()) {
      this.backoff();
      return;
    }
    this.flushing = true;
    try {
      for (let round = 0; round < 10; round++) {
        const batch = this.nextBatch();
        if (!batch.length) break;
        let status = 0;
        try {
          const response = await doFetch(TELEMETRY_ENDPOINT, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: this.body(batch),
            credentials: "same-origin",
            keepalive: true,
          });
          status = response.status;
        } catch {
          status = 0;
        }
        if (status >= 200 && status < 300) {
          this.failures = 0;
          this.nextAttemptAt = 0;
          this.queue.remove(new Set(batch.map((event) => event.id)));
        } else if (status === 400 || status === 413) {
          this.queue.remove(new Set(batch.map((event) => event.id)));
        } else {
          this.backoff();
          break;
        }
      }
    } finally {
      this.flushing = false;
    }
  }

  /**
   * Unload-safe send (text/plain JSON). Sent events leave the queue unless the
   * server has been failing, in which case they stay for the next load.
   */
  beacon() {
    if (!this.enabled) return;
    try {
      const send = this.sendBeacon;
      if (!send) {
        void this.flush();
        return;
      }
      const keep = this.inBackoff() || !this.online();
      const sent = new Set<string>();
      for (let round = 0; round < 10; round++) {
        const batch = this.nextBatch(sent);
        if (!batch.length) break;
        const ok = send(
          TELEMETRY_ENDPOINT,
          new Blob([this.body(batch)], { type: "text/plain;charset=UTF-8" }),
        );
        if (!ok) break;
        for (const event of batch) sent.add(event.id);
      }
      if (!keep) this.queue.remove(sent);
    } catch {
      // ignore
    }
  }

  queued() {
    return this.queue.all();
  }
}

// ----- the page's single instance ---------------------------------------

let instance: Telemetry | null = null;
let override: Partial<TelemetryDeps> | null = null;

function defaultEnabled() {
  if (typeof window === "undefined") return false;
  try {
    // eslint-disable-next-line turbo/no-undeclared-env-vars -- set by Vitest / Next itself.
    if (process.env.VITEST || process.env.NODE_ENV === "test") return false;
  } catch {
    // no process in the browser bundle
  }
  return true;
}

/** Tests: enable (or replace dependencies of) the singleton. Resets it. */
export function configureTelemetry(deps: Partial<TelemetryDeps> | null) {
  override = deps;
  instance = null;
}

export function telemetry(): Telemetry {
  if (instance) return instance;
  const browser = typeof window !== "undefined";
  instance = new Telemetry({
    enabled: defaultEnabled(),
    local: browser ? safeStorage("localStorage") : null,
    session: browser ? safeStorage("sessionStorage") : null,
    sendBeacon:
      browser && typeof navigator !== "undefined" && navigator.sendBeacon
        ? (url, data) => navigator.sendBeacon(url, data)
        : null,
    online: () =>
      typeof navigator === "undefined" ? true : navigator.onLine !== false,
    platform: browser ? browserPlatform() : {},
    ...override,
  });
  return instance;
}

/** Records one contract event (no-op when disabled). Never throws. */
export function track(
  type: EventType,
  props: Record<string, unknown> = {},
  screen?: string | null,
) {
  try {
    telemetry().track(type, props, screen);
  } catch {
    // never break the page
  }
}

export function reportError(
  kind: ErrorKind,
  error: unknown,
  extra: Record<string, unknown> = {},
) {
  try {
    void telemetry().error(kind, error, extra);
  } catch {
    // never break the page
  }
}
