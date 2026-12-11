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

## Rollout prerequisite found on continuation

The 12 December attempt did not deliver these diagnostics. The rollout log's statement that the replacement API "did not start" is not evidence of an application crash:

- The attempted image was `cauldyclark15/sunpride-api:ee0b06cfbf`; its replacement pod was `sunpride-api-5c6c8f6cd9-tc9jc`.
- Read-only cluster events for that exact pod show `FailedScheduling` at `2026-12-11T16:17:18.083912Z` and `2026-12-11T16:22:43.308534Z`. Kubernetes reported zero of 14 nodes available: 12 did not match pod affinity, two lacked CPU and one lacked memory. These reason counts overlap; do not sum them as distinct nodes. The pod also did not trigger scale-up.
- `deploy/k8s/30-api.yaml` deliberately requires the replacement beside the existing API pod because both persistent volumes are ReadWriteOnce, while `maxUnavailable: 0` keeps the old pod serving. Do not remove that constraint, weaken requests or switch to a stop-first update as a speculative application fix.
- After rollback, the running API and web still use `c177d4962b`; the API has one ready replica. This identifies an internal delivery obstacle, not the cause of the earlier slow customer calls.
- The exact already-built image was exercised locally on port 5012 against only `sunpride_lane_sp338`, with its complete application installers but scheduling and realtime listening disabled. It started, returned HTTP 200 with `ok: true, db: true`, and returned the expected HTTP 401 plus the census trace/timing headers without a session. This verifies image imports/startup and the refusal path, not cluster readiness, the production entrypoint's background jobs or live phone speed.

The authorized operations owner must make room for the overlapping pod on the permitted node, or approve a different capacity/storage/availability approach, before retrying delivery. This investigation does not stop other services, change cluster resources, incur costs or modify the live checkout. After successful delivery of both the application and Field build, resume the same-response investigation above; neither a successful rollout nor a fast local check closes the latency issue.

### Re-dispatch check

Read-only checks at approximately `2026-12-11T21:03Z` found the same serving image (`c177d4962b`) and one ready API replica. The required node `lke495913-987872-g7g4c` has 2,000m allocatable CPU and 1,965m already requested; the overlapping replacement requests another 120m. The deployment still requires same-node affinity and `maxUnavailable: 0`. No replacement was attempted and no resource or availability setting was changed. The earlier scheduling events have expired; current capacity inspection is separate evidence, not a newly observed scheduling failure.

A fresh read-only telemetry query reproduced the original 11 successful slow calls and 10 no-response calls. Neither group contains application timings or request IDs. No additional slow event for this endpoint was received between issue creation (`2026-12-11T15:02:07.893Z`) and the query snapshot (`2026-12-11T21:03:12.514Z`). That absence does not establish improvement: the diagnostics remain unpublished and historical waits remain unexplained. Re-dispatching the unchanged worktree without resolving delivery supplies no new same-response latency evidence.
