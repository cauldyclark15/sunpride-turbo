# SP-0419 saved phone work: internal handover

Status: incomplete; do not treat these changes as client acceptance or as a published phone fix.

## Implemented foundation

- An office phone pause/removal or person deactivation records an upload-only authorization snapshot and cutoff.
- A restricted push requires the same bound phone key and a fresh ordinary device proof. It issues no login, renewed session, download permission or new binding.
- Operations before the cutoff still use ordinary operation handlers, dependency checks, immutable replay hashes and transaction receipts. Successful recovery adds provenance in the same transaction.
- Setup > People > Phones shows received work from the switched-off phone with a plain label.
- Android remembers the existing encrypted queue before withdrawal ends its session; the saved-work worker can run while signed out and never unholds recording access.
- No saved-work retention duration was added.

## Smallest verified case

The API regression uses an invented private company and a 45-day-old stock request. It applies public office pause, removal and person-deactivation commands, sends a fresh signed push with no bearer, checks concurrent duplicate delivery, checks that a changed replay conflicts, and verifies exactly one request, receipt and provenance marker. A later request and an invalid negative stock quantity do not post. Ordinary reads, binding and refresh remain refused.

This is real signed HTTP/PostgreSQL developer evidence, not a real salesman journey or Sunpride acceptance.

## Prepared USB proof

Use only the shared phone helper, DEV flavor and the SP-0419 lane. Build `assembleDevDebugAndroidTest` after any change to the opt-in `SavedPhoneWorkLiveDeviceTest`. The host runner is `scripts/saved-phone-work-proof.js`; it refuses other lanes and devices, uses port 5020, creates only a disposable lane sample company, and performs the office changes through normal commands.

The opt-in test is intended to exercise actual phone Keystore signing, actual HTTP and encrypted Room queues with programmatic stock-request capture. It is not a replacement for a recorded tap-through route-sales week. The ordinary instrumentation suite skips it unless its explicit private fixture and opt-in argument are present.

For retest after implementation and phone proof are complete:
1. Save a stock request on the DEV phone without sending it.
2. On the office website open Setup > People > Phones, select that phone, and pause it.
3. Save a second request before the phone learns of the pause, then reconnect.
4. Confirm the earlier request arrives once, the later one is refused, and the phone remains unable to use ordinary work or downloads.
5. In the selected phone's received work, confirm the switched-off-phone label.
6. Repeat with phone removal, then with making the person inactive.

## Known remaining work

- Physical execution is blocked: reinstalling DEV reports incompatible signing certificates. Do not uninstall/clear the existing DEV app or copy an old signing key without permission; preserve its queued work. Never target or clear the beta app.
- Saved photo delivery is unfinished. The selling sender conservatively retains damage-photo captures instead of claiming that absent media was uploaded; the regular media uploader still requires active access.
- Retained field-domain coverage beyond the stock-request example and complete selling/cash queues still needs discriminating physical proof, especially dependency resolution and photo-only work.
- The cutoff migration records new withdrawal events. Recovering devices that were already disabled before this migration needs an explicitly verified historical cutoff/authority source; it must not guess one.
- Capture-time eligibility uses the existing signed client-time field. A signature authenticates the reported operation, not an independent trusted measurement of when a compromised phone saved it.
- No full SP-0377 multi-date route-sales week, live publication or client acceptance is claimed.
