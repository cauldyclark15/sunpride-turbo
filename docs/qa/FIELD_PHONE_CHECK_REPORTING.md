# SP-0364: Field phone-check refusal reporting

## Confirmed defect and scope

SP-0344 already retires a refused current session and stops polling it. Its fix intentionally left HTTP failure reporting unchanged, so even one correctly handled background phone check still becomes the nightly finding “Saving auth phone check is refused.” Six events from six reported people do not establish that the old retry loop returned, or explain why each credential was refused.

The Field app now classifies only a bounded, complete native v2 response from `POST /api/auth/phone-check` with HTTP 401, `unauthenticated`, and `reauthenticate`. Classification waits until the actual phone-control handler returns normally and the credential used for that particular request is no longer the usable stored sign-in. The response itself and all authorization decisions are unchanged.

A handled refusal is retained as a `process` event:

- process: `phone_check`
- step: `session_ended`
- status: `completed`
- error_code: `unauthenticated`

Here “completed” means the ended credential was handled, not that customer data was saved or a remote command was acknowledged. An obsolete receipt or delayed reply can be handled while a newer sign-in remains valid.

Unknown, malformed, oversized or unrelated responses retain the original failed-call event. Unfinished, cancelled or failed teardown also retains it, even if credentials were already removed. Transport failures, rate limits, service failures and real business-save refusals remain visible. No credentials, response bodies, query values or personal data enter telemetry.

## Automated evidence

The regression uses production AuthClient, PhoneCommands and ApiCallInterceptor with local HTTP fixtures and memory vaults. Before the correction, the new current-session and obsolete-receipt assertions both failed because a safely handled refusal was still reported as a failed save.

PhoneCheckSessionTest exercises current-session retirement, no repeat poll, access refusal afterward, old receipt retirement without ending a newer sign-in, a delayed refusal after replacement sign-in, and failed local teardown preserving the original failure.

PhoneCheckRecoveryTest exercises lifecycle recording after handling, unretired and untracked checks, cancellation and exceptions, bounded non-consuming response inspection, unrelated methods/routes/statuses, overlapping attempts, overflow and telemetry callback failure. Existing sign-in classification, sync recovery and command-delivery tests remain part of the Android checks.

These fixtures do not prove Android Keystore/Room behavior, an installed phone, a live account or the cause of the six historical events. No phone, emulator, iOS target or production service is used for this proof.

## Retest after the corrected app is distributed

1. In Field > Home, use the normal sign-in and Sync now flow. A background check must not interrupt a valid session or be presented as a failed customer save.
2. For an intentionally ended sample sign-in, reopen Field > Home. It must return to Sign in once, not repeatedly poll the ended credential. Do not clear app data or use a real user's session for this check.
3. Sign in again with the same sample account. Check that retained unsent work remains available under the existing recovery rules.
4. Review new-build telemetry separately from older builds: a safely handled check must have the lifecycle event above; genuine or unhandled failures must still be reported.

Distribution and installed-phone retesting are outside this issue's no-phone lane. Historical events are not rewritten or retroactively declared harmless.
