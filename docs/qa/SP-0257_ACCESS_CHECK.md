# SP-0257: access report follow-up

Status: unresolved; waiting for the affected person's details. No account or phone settings have been changed.

## Information needed

The report says "Di ako Maka pasok sa apps" and identifies `/today`, but supplies no steps, message, screenshot or affected email address. The page reference alone does not establish whether the failure is in the website or an Android app.

Ask the affected person for:

- The app being opened: Sunpride in a browser, Sunpride Field Android, or Sunpride Van/Store Android.
- The email address used to sign in. Never request a password or verification code.
- The exact message or a screenshot from Today or Sign in, with unrelated confidential information hidden.

Keep any unsent work intact. Do not recommend reinstalling, clearing app storage, removing a phone registration or resetting credentials merely to investigate this report.

## Checks completed on November 26, 2026

Read-only checks against the public website in a signed-out browser:

- `/login` rendered the Sign in form, email and password fields, Forgot password, Create account and Help for testers. No alert was displayed.
- Opening `/today` redirected to `/login?next=%2Ftoday` and rendered the Sign in form.
- `/healthz` returned HTTP 200 with `{"ok":true,"db":true}`.
- `/api/me` without credentials returned HTTP 401 with "Sign in required", as expected for a signed-out browser.

The existing web sign-in and session unit suites passed: 2 files, 15 tests. They use controlled responses and do not prove that the affected person can sign in.

These checks establish public availability and the signed-out route only. They do not establish successful sign-in, working access for the reported account, Android behavior or resolution of the issue. No credentials were submitted and no phone was accessed.

## Follow-up after the reply

1. Identify the failing screen and exact message before choosing a recovery path.
2. Reproduce the reported behavior using an owned account with the relevant role and app; keep local work confined to the designated issue environment.
3. Fix a reproduced software defect, if present, and verify the smallest affected flow. Do not bypass invitations, active-profile checks or phone approval to make access appear successful.
4. Ask the affected person to repeat the original steps after the correction is available. Record that result separately from sample-account checks.
