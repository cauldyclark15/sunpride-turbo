# Account-check latency investigation

SP-0325 is not yet a confirmed latency fix. This change supplies correlated timings without weakening authentication, changing retry/time limits, caching permissions or suppressing slow-call telemetry.

## What is measured

Only `GET /api/me` receives:

- `Server-Timing: app;dur=…, auth;dur=…, access;dur=…, profile;dur=…` in milliseconds, measured with the application process's monotonic clock.
- `X-Me-Trace-Id`: a fresh random UUID for this response. Incoming trace headers are not reused. It is unrelated to the person, session, registered phone or key.

`auth` covers context construction, including current session/account/profile checks and the optional activity timestamp. `access` covers the current partner-access boundary. `profile` covers the actual account handler, including phone registration/status, organizational scope, app modes and pending device controls. `app` covers the request inside the application through response construction. The phase durations are included in `app`; do not add them to it.

Application requests taking more than three seconds also produce one JSON `me_timing` line with only the generated request ID, response status and numeric timings. Exceptions, URLs, query strings, identities, headers, keys, bodies and credentials are not included. Refused responses receive timings too. A failing diagnostic log sink does not alter the response.

The Field Android interceptor keeps its existing failed/slow-call threshold and its measured `duration_ms`. For a slow or refused account response carrying valid diagnostics, the same `api_call` event additionally carries `request_id`, `app_ms`, `auth_ms`, `access_ms` and `profile_ms`. Only fixed numeric metrics and a valid random-UUID-shaped trace are accepted. There is still one event, not a second diagnostic event. Fast successful requests are still not recorded. Old responses and no-response connection failures retain the old event format.

These measurements end at response headers on the phone. They are not a measurement of later screen rendering or full response-body consumption.

## How to use the next occurrence

1. Both the API and Field Android diagnostic changes must reach the relevant environment/build through the normal release owner. This lane does not publish them or install a phone build.
2. Retrieve the actual slow `api_call` event. Preserve occurrence `ts`, receipt `received_at`, `app_version`, `build`, status, `duration_ms` and the diagnostic fields. Do not mistake a delayed telemetry upload for the time the request occurred.
3. Compare `duration_ms` with `app_ms` from that SAME event. A large gap is outside the measured application interval; it does not, by itself, identify DNS, TLS, retries, ingress queuing, network transport or phone scheduling as the cause.
4. If the application itself was slow, locate its `me_timing` log by the exact generated `request_id` and identify the large phase. Investigate that phase with current access rules preserved. Do not compare a historical slow phone call with an unrelated fast access-log sample.
5. Match ingress timing by occurrence and available independent request metadata only when that match is reliable. The generated application trace is not the ingress's own request ID. This change does not rewrite ingress logging.
6. Connection failures with no headers still have no application timing/trace. Keep them visible and investigate separately. Absence of a timing header is not proof that the application was fast or that the request reached it.

No new read-only telemetry viewer, direct production write, retention change or scheduled job is introduced.

## Read-only evidence gathered for this lane

On 2026-12-09, a read-only production telemetry query for received events in `[2026-12-08T15:02:09Z, 2026-12-09T15:02:09Z)` returned 15 successful slow `GET /api/me` events across six profiles, with durations 3,314–14,200 ms, p50 5,030 ms and p95 13,446.8 ms. Five additional no-response events took 20,002–26,730 ms. Successful events came from beta builds 91, 92, 93, 94 and 97, on both cellular and Wi-Fi. Some events arrived more than 53 minutes after occurrence. These are source-event observations, not a reproduction of the issue description's exact 16-event/seven-person aggregation; its aggregation/filter population was not recovered.

The existing SP-0286 changes are present at this lane's base. All six source profiles currently have a Field registration row (five currently active); that current snapshot is not historical proof of their phone status during each slow call.

Retained ingress logs available during inspection started at 2026-12-09T15:03:04Z, after the last successful slow source occurrence at 13:53:03.548Z. The current API log contained startup lines, not matching request phase timings. Consequently the historic delays cannot be attributed to a particular SQL query, lock or network phase from those logs.

Local sample-account HTTP, controlled clocks, MockWebServer tests and build/unit/lint results verify diagnostic behavior and preserve the earlier contention regressions. They do not prove that a live user's wait is fixed. The remaining work is to collect a correlated occurrence after publication, fix its measured cause and verify that latency improvement.
