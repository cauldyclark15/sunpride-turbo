# Website password sign-in recovery (SP-0292)

## What is known

The issue contains three `sign_in` / `password` / `invalid_credentials` process events from two people on web version `44fdff5b3d`. It contains no reproduction, account identifiers, or evidence that a correct current password was rejected.

The authentication handler deliberately returns the same refusal for an unknown email, an incorrect password, and a disabled login. The event alone cannot distinguish these cases. Do not infer a password-verification defect, Caps Lock, or a mistyped password from this event.

## Prepared improvement

The sign-in form now explains a confirmed incorrect-credential response, points out Show password, and offers Reset password inside the error message. It warns when the keyboard reports Caps Lock. Other refusals keep their own messages, and a connection failure no longer tells the person to check their credentials.

These changes do not alter password verification, rate limits, session creation, or telemetry. Passwords are sent exactly as entered, including case and surrounding spaces. The failed form/process history remains available.

## Office recovery checklist

1. At Sign in, check the email address and use the eye button to inspect the password privately. Do not share or screenshot a visible password.
2. If the password is not known, choose Forgot password?, enter the sign-in email, and choose Send link. Check the inbox and spam folder.
3. Use the newest reset email, choose a new password, and sign in with that password. An invitation alone does not create an account; first-time users choose Create account with their invited email.
4. If it still fails, report the email address used, approximate time, and the visible message. Never send a password or a reset link.
5. If the message says the temporary password expired, ask the office administrator for a new one. If it says too many attempts, wait before retrying.

## Verification and limits

On the isolated SP-0292 database and ports 5020/5021, a generated sample account exercised the actual browser form, PostgreSQL password verification, session cookie and identity hooks. Wrong password → corrected retry reached the signed-in Issues page. The inline reset action reached Forgot password; a locally captured reset message led through the actual reset endpoint; the old password was refused and the new password succeeded.

The message delivery boundary was replaced by the application's test mail sender, not a real inbox. Caps Lock was exercised with synthetic browser keyboard events. This is local sample proof, not production proof or confirmation from the two affected people. The historical cause remains unconfirmed; ask whether sign-in still fails after resetting the password. No client password changes are authorized by this investigation.
