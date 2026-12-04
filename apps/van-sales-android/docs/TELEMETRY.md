# Telemetry (SP-0278)

The Van app records how it is used and where it breaks, so the nightly review can find what is worth fixing. No third-party
SDK; the data goes to `POST /api/v1/telemetry/batch` on the Sunpride server (contract: `~/cnc/_plans/telemetry/CONTRACT.md`).
Code: `app/src/main/java/com/sunpride/van/telemetry/`.

## What it records

| Event | Where it comes from |
|---|---|
| `session_start` / `session_end` | `TelemetryCore`: launch, resume after 30 min away, update, after crash, after kill. `session_end.last_screen` is the stopping point; a process that died is ended at the next launch. |
| `screen_view` / `screen_leave` | `VanApp` reports `TelemetryRoutes.of(...)` (route templates such as `sell/customers/[id]`, never ids). Dwell counts foreground time only. |
| `crash` | `CrashHandler`: written to disk before the previous handler runs; sent next launch. |
| `app_exit` | `ApplicationExitInfo` (API 30+) read at launch for exits since the last read (ANR, low memory, crash, ...). |
| `error` | `Telemetry.caught` (every `command` failure, print and refund failures), `SafeLog` failure codes (`sync`, `gps`, `camera`). No-signal and wrong-password are not errors. |
| `api_call` | Failed (>= 400, no network) or slow (> 3 s) calls from `AuthClient`, `NativeApi`, `LiveVanTransport`. |
| `form_*` | `FormTracker`. A form starts at the first interaction; field NAMES only (`FieldNames.of(test tag)`), never values. |
| `process` | `ProcessTracker`; a process still open when the session ends or the process dies is reported `abandoned`. |
| `sync_health`, `permission`, `connectivity`, `perf` (cold start) | `VanRepository.syncNow`, permission prompts and Settings changes, `ConnectivityManager`, first screen. |

Form ids: see `TelemetryIds.FORMS`. Process ids: see `TelemetryIds.PROCESSES`.

## Rules

- Never a typed value, name, phone, email, TIN, address, photo, coordinate, token or body. Error text goes through `Redactor`
  (300 chars, 30 frames). The server attaches identity from the bearer; the app only sends `install_id`.
- Capture never throws and never blocks: a bounded on-disk queue (2000 events / 2 MB, oldest dropped first, nothing older than
  7 days) and a WorkManager upload with backoff (400 = batch dropped; 404/429/5xx/offline = kept).
- To add a form: wrap its screen or dialog in `FormScope("id")` / `TrackedForm("id")`, add the id and its required field names to
  `TelemetryIds.FORMS`, and report the result with `Telemetry.formSubmit(...)` where it is saved.
