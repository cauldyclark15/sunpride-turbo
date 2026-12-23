import { domainInstallers } from "../domains/index.js";
import { enforcePartnerHttp } from "../domains/partners/boundary.js";
import { installAuth } from "./auth.js";
import { buildCtx, passwordChangeBlocks } from "./context.js";
import { installDevices } from "./devices.js";
import { installPhoneChecks } from "./phone-commands.js";
import { ApiError } from "./errors.js";
import { registerTopic } from "./hooks.js";
import { createScheduler, enqueue, registerJob } from "./jobs.js";
import { installMedia } from "./media.js";
import { MeTiming, timeMe } from "./me-timing.js";
import { installOpRefusals } from "./op-refusals.js";
import { installPhoneWorkReview } from "./phone-work-review.js";
import { createRealtime, publish } from "./realtime.js";
import {
  TELEMETRY_PATH,
  createServerErrorRecorder,
  installTelemetry,
} from "./telemetry.js";
import {
  MAX_JSON_BYTES,
  Reply,
  Router,
  errorResponse,
  json,
  parseJson,
  readCapped,
} from "./router.js";
import {
  installSync,
  recordChange,
  registerOp,
  registerProjection,
} from "./sync.js";

/** Seconds a request may run before Bun drops the socket. Bun's default is 10 s,
 * which cut slow management reads (admin Today) while the web proxy still waited
 * 60 s, so the browser saw "socket hang up". Keep it at least the proxy timeout. */
export const SERVER_IDLE_TIMEOUT_S = 75;
/**
 * Compose the API: core routes + domain installers + realtime hub + scheduler.
 * @param {{ db: any, dbUrl: string, env?: Record<string,string|undefined>, installers?: Array<(router: Router, ctx: any) => void>,
 *   schedulerPollMs?: number }} opts
 */
export function createApp(opts) {
  const db = opts.db;
  const env = opts.env ?? process.env;
  const router = new Router();
  installAuth(router);
  installDevices(router);
  installPhoneChecks(router);
  installSync(router);
  installMedia(router);
  installOpRefusals(router);
  installPhoneWorkReview(router);

  const realtime = createRealtime({ db, url: opts.dbUrl });
  const scheduler = createScheduler({
    db,
    dbUrl: opts.dbUrl,
    pollMs: opts.schedulerPollMs,
  });
  installTelemetry(router, { scheduler });
  const serverErrors = createServerErrorRecorder(db);
  const installCtx = {
    db,
    env,
    scheduler,
    registerOp,
    registerProjection,
    registerJob,
    registerTopic,
    recordChange,
    publish: (/** @type {string} */ topic) => publish(db, topic),
  };
  for (const install of opts.installers ?? domainInstallers)
    install(router, installCtx);

  /** @type {any} */
  let server = null;

  /** @param {Request} req @param {any} srv */
  async function fetch(req, srv) {
    const now = Date.now();
    const url = new URL(req.url);
    const meTiming =
      req.method !== "GET"
        ? null
        : url.pathname === "/api/me"
          ? new MeTiming()
          : url.pathname === "/api/v1/masters/census/my-changes"
            ? new MeTiming({ kind: "census" })
            : null;
    let v2 = Boolean(
      req.headers.get("authorization") || req.headers.get("x-app"),
    );
    /** @type {import('./context.js').Ctx|null} */
    let ctx = null;
    /** @type {string|null} route template, for server-error telemetry */
    let routePath = null;
    /** SP-0275: an unhandled exception or 5xx becomes an app='api' telemetry row (never bodies). @param {number} status @param {unknown} [error] */
    const noteServerError = (status, error) => {
      if (status < 500 || !routePath || routePath === TELEMETRY_PATH) return;
      serverErrors.record({
        method: req.method,
        route: routePath,
        status,
        durationMs: Date.now() - now,
        error,
        actor: ctx?.actor,
      });
    };
    try {
      if (
        url.pathname === "/healthz" &&
        (req.method === "GET" || req.method === "HEAD")
      ) {
        try {
          await db`select 1`;
          return json({ ok: true, db: true });
        } catch {
          return json({ ok: false, db: false }, 503);
        }
      }
      if (url.pathname === "/ws") return await realtime.upgrade(req, srv);
      const match = router.match(req.method, url.pathname);
      if (!match)
        throw new ApiError("not_found", 404, "Not found", false, {
          action: "none",
        });
      if ("methodNotAllowed" in match)
        throw new ApiError(
          "method_not_allowed",
          405,
          "Method not allowed",
          false,
          { action: "none" },
        );
      const { route, params } = match;
      routePath = route.path;
      v2 ||= Boolean(route.options.v2);
      /** @type {Uint8Array} */
      let rawBody = new Uint8Array(0);
      /** @type {any} */
      let body = null;
      if (!route.options.raw && req.method !== "GET" && req.method !== "HEAD") {
        // A route may raise the JSON cap (e.g. a 5,000-row upload); never above the server limit.
        rawBody = await readCapped(
          req,
          route.options.maxBytes ?? MAX_JSON_BYTES,
        );
        body = parseJson(rawBody);
        // The web client sends the per-intent key as the `idempotency-key` header; many
        // commands read `body.idempotencyKey`. One contract for both, body wins.
        const headerKey = req.headers.get("idempotency-key");
        if (
          headerKey &&
          body &&
          typeof body === "object" &&
          !Array.isArray(body) &&
          body.idempotencyKey == null
        )
          body.idempotencyKey = headerKey;
      }
      ctx = await timeMe(meTiming, "auth", () =>
        buildCtx({
          db,
          req,
          url,
          params,
          rawBody,
          body,
          env,
          server: srv,
          v2,
          publish,
          enqueue,
        }),
      );
      ctx.timing = meTiming;
      // Routes open to every caller (telemetry) skip the signed-in person's restrictions.
      if (!route.options.anyCaller) {
        if (passwordChangeBlocks(ctx.user, url.pathname))
          throw new ApiError(
            "password_change_required",
            403,
            "Set a new password first.",
          );
        const accessCtx = ctx;
        await timeMe(meTiming, "access", () => enforcePartnerHttp(accessCtx));
      }
      const handlerCtx = ctx;
      const result = await timeMe(meTiming, "profile", () =>
        route.handler(handlerCtx),
      );
      /** @type {Response} */
      let res;
      if (result instanceof Response) res = result;
      else if (result instanceof Reply)
        res = json(result.body, result.status, result.headers);
      else res = json(result ?? null);
      for (const c of ctx.cookies) res.headers.append("set-cookie", c);
      if (ctx.actor) res.headers.set("cache-control", "private, no-store");
      noteServerError(res.status);
      return meTiming ? meTiming.finish(res) : res;
    } catch (error) {
      const res = errorResponse(error, ctx ? ctx.v2 : v2, now, url.pathname);
      noteServerError(res.status, error);
      if (ctx) for (const c of ctx.cookies) res.headers.append("set-cookie", c);
      return meTiming ? meTiming.finish(res) : res;
    }
  }

  return {
    router,
    realtime,
    scheduler,
    serverErrors,
    fetch,
    /** @param {{ port?: number, hostname?: string, listen?: boolean, schedule?: boolean }} [o] */
    async start(o = {}) {
      server = Bun.serve({
        port: o.port ?? 4310,
        hostname: o.hostname ?? "127.0.0.1",
        maxRequestBodySize: 25 * 1024 * 1024,
        idleTimeout: SERVER_IDLE_TIMEOUT_S,
        fetch: (req, srv) => fetch(req, srv),
        websocket: /** @type {any} */ (realtime.websocket),
      });
      realtime.attach(server);
      if (o.listen !== false) await realtime.start();
      if (o.schedule !== false) scheduler.start();
      return server;
    },
    /**
     * Graceful stop for rolling releases: stop background work, stop accepting connections,
     * let in-flight requests finish (up to `drainMs`), then close what is left (websockets
     * reconnect to the new pod). drainMs 0 = close at once (tests).
     * @param {{ drainMs?: number }} [o]
     */
    async stop(o = {}) {
      // A long scheduled task must not use up the drain time: stop both at once.
      const scheduled = scheduler.stop();
      const s = server;
      server = null;
      if (s) {
        void Promise.resolve(s.stop(false)).catch(() => {});
        const deadline = Date.now() + (o.drainMs ?? 0);
        while (s.pendingRequests > 0 && Date.now() < deadline)
          await Bun.sleep(25);
        s.stop(true);
      }
      await scheduled;
      // Save queued server-error telemetry, but never hold up a stop for it.
      await Promise.race([serverErrors.flush(), Bun.sleep(1000)]);
      await realtime.stop();
    },
    get server() {
      return server;
    },
  };
}
