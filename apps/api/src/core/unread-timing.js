const ROUTE = "/api/v1/messaging/unread";
const SLOW_MS = 3000;

/** Separate authenticated request work from transport time without recording a
 * person's identity, credentials or message content. Only this unread route is
 * instrumented; its existing client-side slow-call reporting stays unchanged.
 * @param {string} method @param {string} path
 * @param {{ clock?: ()=>number, log?: (line:string)=>void }} [options]
 */
export function unreadTiming(method, path, options = {}) {
  if (method !== "GET" || path !== ROUTE) return null;
  const clock = options.clock ?? (() => performance.now());
  const log = options.log ?? ((line) => console.warn(line));
  const started = clock();
  let previous = started;
  /** @type {"context"|"policy"|"handler"} */
  let current = "context";
  const durations = { context: 0, policy: 0, handler: 0 };
  let finished = false;
  /** @param {number} now */
  const checkpoint = (now) => {
    durations[current] += Math.max(0, now - previous);
    previous = now;
  };
  return {
    /** @param {"policy"|"handler"} next */
    phase(next) {
      checkpoint(clock());
      current = next;
    },
    /** Finish refusals and exceptions too, attributing time to the active phase.
     * @param {Response} response */
    finish(response) {
      if (finished) return response;
      finished = true;
      const now = clock();
      checkpoint(now);
      const total = Math.max(0, now - started);
      response.headers.set(
        "server-timing",
        [...Object.entries(durations), ["total", total]]
          .map(([name, ms]) => `${name};dur=${Number(ms).toFixed(2)}`)
          .join(", "),
      );
      if (total > SLOW_MS) {
        // Diagnostics must never change a response, even if a log sink fails.
        try {
          log(
            `[api] slow unread ${JSON.stringify({
              method: "GET",
              route: ROUTE,
              status: response.status,
              context_ms: Math.round(durations.context),
              policy_ms: Math.round(durations.policy),
              handler_ms: Math.round(durations.handler),
              total_ms: Math.round(total),
            })}`,
          );
        } catch {
          // The caller still receives the original response.
        }
      }
      return response;
    },
  };
}
