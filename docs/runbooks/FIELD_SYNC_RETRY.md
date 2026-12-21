# Field sending recovery (SP-0390)

The Field app saves work before attempting delivery. If an account check,
upload or download receives no reply, the result stays pending and retries
automatically. The phone says “Saved here. Will try sending again automatically.”
It does not ask the user to enter the same work again.

Recovery also runs when no upload rows remain: an unfinished download is
still work to do. An overlapping attempt leaves delivery with the active
attempt instead of reporting its old failure again. Saved request identifiers,
operation bytes and acknowledgements are retained across retries and reopening
the encrypted store.

A missing reply is not proof of a broken connection, a refused save or a
failed office service. The original failed HTTP-call evidence is retained.
Malformed replies, unknown conflicts and access refusals are not reclassified
as waiting for signal. Existing device, account and scope checks still apply.
Cancellation propagates without certifying success.

The background worker uses the existing connected-network constraint,
coalescing and exponential backoff. No exact delivery time is promised under
Android battery management, and this correction adds no offline time limit.

## Focused verification

- JVM: `SyncRetryTest`, `VisitSyncTest`, `SyncRefreshTest`,
  `SyncPullRecoveryTest` and `FieldControllerTest`.
- DEV-only USB instrumentation: `RoomVisitSyncTest`, `SyncWorkTest` and
  `SyncRetryBackendTest`.
- The encrypted-store checks inject lost replies, reopen Room/SQLCipher and
  verify exact replay, retained acknowledgements and recovery of an empty
  download. They replace the transport; they are not a real-route or
  production-connection acceptance run.
- The account-check check enters the actual `LiveFieldBackend.today` body
  with isolated preferences/storage and an intentionally unreachable localhost
  origin. No real account or live app data is used.
