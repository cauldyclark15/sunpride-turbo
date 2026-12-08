# SP-0303 — Ronnel Osorio: Google Play download

## Verified on 8 December 2026

The issue identifies Ronnel's Google account as `osorioronnel810@gmail.com`.
In the authorized Google Play Console session, that exact address was already
present in **Sunpride users**. Reloading the internal-testing page and reopening
the saved list confirmed it persisted; no tester membership was added or removed.
The list is selected for both Field testing tracks.

| Field track            | Saved eligibility                              | Available build                                                   |
| ---------------------- | ---------------------------------------------- | ----------------------------------------------------------------- |
| Internal testing       | Exact address present; Sunpride users selected | Latest release: 93 (1.0.0-beta.93); Available to internal testers |
| Closed testing - Alpha | Exact address present; Sunpride users selected | Latest release: 93 (1.0.0-beta.93); Available to selected testers |

These are live Console observations, not a simulated installation. No app build,
publishing, app-account changes, phone registration changes, or phone access was
needed or performed. They do not establish which account Ronnel has selected in
Google Play, whether he has accepted the invitation, or whether his phone can
complete the download. The reported failure's cause remains unconfirmed.

## Retry on Ronnel's phone

1. Open **Play Store > profile picture** and select
   **osorioronnel810@gmail.com**.
2. Open the verified Field invitation in the phone's browser using that same
   Google account: https://play.google.com/apps/internaltest/4701513704454726563
3. Accept the testing invitation if offered, then follow **Download it on Google
   Play** and choose **Install** (or **Update** if already installed).
4. Confirm whether the download succeeds. If not, supply a screenshot of the full
   message and confirm the selected Google account in both browser and Play
   Store. Do not send passwords or verification codes.

Do not uninstall or clear an existing app. No account mismatch, propagation
problem, device incompatibility, or Google restriction has been diagnosed.

## Follow-up

Await Ronnel's retry result or failure screenshot before claiming this issue is
resolved. Use [Google Play test-app access](../runbooks/GOOGLE_PLAY_TESTER_ACCESS.md)
for the next account/link check. Console enrollment and track availability alone
are not proof of a successful download on the person's phone.
