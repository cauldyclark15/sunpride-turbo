# Personal customer-change latency investigation (SP-0338)

The recurring wait is confirmed in source telemetry, but its cause is not yet established. This change adds correlated diagnostics; it is not a verified latency fix. It does not change the query plans, response data, authorization, caches, retry/timeout settings or the existing three-second slow-call threshold.

## Read-only production evidence

The source window is received events in `[2026-12-10T15:02:07.893Z, 2026-12-11T15:02:07.893Z)`, for Field Android `api_call` events with endpoint `GET /api/v1/masters/census/my-changes` and `duration_ms > 3000`.

- Successful calls: 11 events across seven profiles, p50 10,388 ms, p95 18,356.5 ms, maximum 19,693 ms. These reproduce the issue's count, people and percentiles. The title/description's approximate maximum is not the actual maximum source value.
- Their builds are 91, 93, 96, 99 and 100, not unknown. Seven successful slow calls used cellular and four used Wi-Fi.
- Ten additional no-response events (`status=0`) occurred in the same received window. They took 6,016–140,533 ms; keep them separate from successful slow calls. They do not establish application execution time.
- One successful event was received 27,691.329314 seconds after its occurrence. Compare occurrence `ts` and receipt `received_at`, not receipt alone.
- The current API image is `c177d4962b`; its ancestry contains the SP-0326 handler changes. The production migration record says `0862_census_my_changes_indexes.sql` was applied at `2026-12-09T15:56:40.680804Z`; all three indexes are present.
- The current data snapshot contains zero census captures/reviews, 1,369 enrolments, 1,386 outlets and 1,537 pins. This is current size evidence, not a historical query-time measurement or proof of a latency cause.
- Available ingress logs start at `2026-12-11T14:25:28Z`, after the latest successful slow source occurrence at `13:18:42.612Z`. The application log contains startup lines, not matching request-phase timings. Later fast ingress requests are not evidence explaining these earlier slow calls.

These observations came from read-only transactions and deployment/log reads. No production business records, credentials, service configuration or services were changed. No production session was created and no live customer's request was replayed.

## Diagnostics

Only `GET /api/v1/masters/census/my-changes` receives the new census diagnostics:

- `Server-Timing: app;dur=…, auth;dur=…, access;dur=…, edits;dur=…, states;dur=…, customers;dur=…` (milliseconds on the application process's monotonic clock).
- `X-Census-Trace-Id`: a fresh unrelated random UUID for that response. Incoming IDs are not reused.
- Application intervals over three seconds produce one `census_timing` JSON line containing only the generated ID, status and fixed numeric durations. No SQL, errors, identity, URLs, query strings, credentials or response content are included. Diagnostic-sink failure does not refuse the response.

`auth` measures context construction, including current session/profile checks and optional activity reporting. `access` measures the partner-access boundary. `edits`, `states` and `customers` measure the existing three query awaits, including pool acquisition and execution, not pure PostgreSQL execution alone. `app` measures the request through response construction. The phases are included within `app`; do not add them to the total. Refused responses retain completed/failed phases and their own trace, without customer data. No census diagnostic headers are added to unrelated routes; existing account-check diagnostics are preserved.

Field Android enriches its existing slow/refused event with these exact response diagnostics: `request_id`, `app_ms`, `auth_ms`, `access_ms`, `edits_ms`, `states_ms`, `customers_ms`. The endpoint stays the census endpoint, never `/api/me`. Fixed phase names and bounded finite numbers are allowed; arbitrary headers, descriptions and query contents are excluded. Invalid/missing headers fall back to ordinary telemetry. No-response failures remain ordinary events, and fast successes still produce no event. The original phone `duration_ms` and reporting frequency are unchanged.

The timing helper retains its existing account-oriented internal name to avoid unrelated call-site changes; it selects the trace header and phase allowlist by one of two exact GET routes. Account metrics cannot become census metrics or vice versa.

## Next occurrence

1. The authorized integration/publication owner must deliver both API and Field Android changes. A source commit or local APK does not make diagnostics available on testers' phones. This issue's worktree does not publish or install anything.
2. Retrieve the actual slow event, retaining occurrence and receipt times, app/build, status and original phone duration. Look for the census-specific diagnostic fields from that same response.
3. Compare `duration_ms` with `app_ms`. A large gap narrows the boundary to outside the measured application interval, but does not identify DNS, TLS, ingress queuing, retries, transport or phone scheduling on its own.
4. If `app_ms` is high, match `request_id` to the application's `census_timing` line and investigate the slow phase, preserving current access rules. Query-phase time includes pool waits. The application UUID is not the ingress request ID.
5. Keep no-response events visible; no timing header is not proof that the application was fast or reached. Measurements end at response headers on the phone, not full body consumption or screen rendering.
6. Correct the measured cause and verify the real loading time on the published version before calling SP-0338 fixed. Synthetic local HTTP, deterministic-clock and MockWebServer checks validate diagnostics, not the historic 18-second wait.

No Sunpride business data, client decision or paid service is needed for this preparation. No new scheduled job, production access credential, retention change or telemetry suppression is introduced.
