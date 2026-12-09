/** SP-0325: timings for one account check, not cached identity or authorization.
 * Only fixed phase names, durations and a fresh unrelated UUID leave this module.
 * Phone telemetry can compare the application's time with its own elapsed time.
 */
const PHASES = ["auth", "access", "profile"];

export class MeTiming {
  /** @param {{clock?:()=>number, log?:(entry:string)=>void}} [options] */
  constructor(options = {}) {
    this.clock = options.clock ?? (() => performance.now());
    this.log = options.log ?? ((entry) => console.info(entry));
    this.started = this.clock();
    this.id = crypto.randomUUID();
    /** @type {Record<string,number>} */
    this.phases = {};
  }

  /** @template T @param {string} phase @param {()=>T|Promise<T>} work @returns {Promise<T>} */
  async measure(phase, work) {
    const start = this.clock();
    try {
      return await work();
    } finally {
      if (PHASES.includes(phase))
        this.phases[phase] =
          (this.phases[phase] ?? 0) + Math.max(0, this.clock() - start);
    }
  }

  /** @param {Response} response */
  finish(response) {
    const app = Math.max(0, this.clock() - this.started);
    const durations = { app, ...this.phases };
    response.headers.set("x-me-trace-id", this.id);
    response.headers.set(
      "server-timing",
      Object.entries(durations)
        .map(([phase, ms]) => `${phase};dur=${ms.toFixed(1)}`)
        .join(", "),
    );
    // A fast application response can still be a slow phone call. Its timings
    // travel with that SAME response even when it does not need an application log.
    if (app > 3000) {
      try {
        this.log(
          JSON.stringify({
            event: "me_timing",
            request_id: this.id,
            status: response.status,
            ...Object.fromEntries(
              Object.entries(durations).map(([phase, ms]) => [
                `${phase}_ms`,
                Math.round(ms),
              ]),
            ),
          }),
        );
      } catch {
        // Diagnostic output must never refuse an otherwise successful account check.
      }
    }
    return response;
  }
}

/** No tracing overhead/headers on unrelated routes.
 * @template T @param {MeTiming|null|undefined} timing @param {string} phase @param {()=>T|Promise<T>} work
 * @returns {T|Promise<T>} */
export const timeMe = (timing, phase, work) =>
  timing ? timing.measure(phase, work) : work();
