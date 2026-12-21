# SP-0397 — Equipment readiness and transfer record

Companion to the [readiness brief](../runbooks/SP-0397_ON_PREMISES_READINESS.md). **Unfilled preparation template; not approval, a booked window or evidence of a completed move.** All destination checks below are unverified at creation on 22 December 2026. Record evidence references and outcomes, not passwords, connection URLs, tokens, private keys, raw customer exports or password hashes. Do not contact Sunpride staff or execute a transfer just because this form exists.

## 1. Scope and responsibility

| Item                                                                                         | Value / evidence / owner                                                           |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Requested change                                                                             | One-time hosting transfer preparation; scheduled-copy design remains separate      |
| Current authoritative installation and DB identity                                           | Refresh at execution; do not use the old local development copy as the live source |
| Destination site, equipment owner and inventory reference                                    | UNVERIFIED                                                                         |
| Execution authorization and scope                                                            | NOT APPROVED                                                                       |
| Operational lead, business go/no-go owner and rollback decision owner                        | UNASSIGNED                                                                         |
| IT/access/storage/network/backup contacts and approved support route                         | UNCONFIRMED; Marlon readiness/access discussion mentioned, no contact made         |
| Approved start/end, timezone and notice approval reference                                   | NOT BOOKED; 1–2 hours and Sunday/Monday are meeting estimates only                 |
| Measured task durations and rollback decision deadline                                       | UNMEASURED                                                                         |
| Acceptable data loss (RPO), recovery time (RTO), observation period and retained-copy policy | NOT AGREED                                                                         |
| Standing release and backup schedules                                                        | Unchanged by SP-0397; record any future separately approved coordination           |
| SAP                                                                                          | No live connection; no credentials or firewall allowance requested for it          |
| iPhone/iPad                                                                                  | On hold; no target build/test/install in this work                                 |

## 2. Equipment, access and network evidence

Complete one row per actual host/VM, without assuming a physical-machine count.

| Logical role                       | Host/VM and failure boundary | CPU/RAM available after co-tenants | Architecture/OS/runtime support | Storage used/free, durability, growth and latency evidence | Access/recovery evidence | Result      |
| ---------------------------------- | ---------------------------- | ---------------------------------- | ------------------------------- | ---------------------------------------------------------- | ------------------------ | ----------- |
| Web/front end                      | UNVERIFIED                   | UNMEASURED                         | UNVERIFIED                      | UNMEASURED                                                 | UNVERIFIED               | Not checked |
| Application/jobs/media             | UNVERIFIED                   | UNMEASURED                         | UNVERIFIED                      | UNMEASURED                                                 | UNVERIFIED               | Not checked |
| PostgreSQL                         | UNVERIFIED                   | UNMEASURED                         | UNVERIFIED                      | UNMEASURED                                                 | UNVERIFIED               | Not checked |
| Protected backup destination       | UNVERIFIED                   | UNMEASURED                         | UNVERIFIED                      | UNMEASURED                                                 | UNVERIFIED               | Not checked |
| Docs and retained supporting state | UNVERIFIED                   | UNMEASURED                         | UNVERIFIED                      | UNMEASURED                                                 | UNVERIFIED               | Not checked |

| Check                                                                                        | Evidence reference / operator / date | Pass / fail / not checked |
| -------------------------------------------------------------------------------------------- | ------------------------------------ | ------------------------- |
| Named authorized remote access, MFA and scoped administration; privileged recovery access    | —                                    | Not checked               |
| Power/UPS, cooling, support ownership and recovery after power/network loss                  | —                                    | Not checked               |
| Public DNS/TLS ownership; office and mobile reachability                                     | —                                    | Not checked               |
| Public edge routes web and API correctly; WebSocket reconnect and upload limits work         | —                                    | Not checked               |
| Web has no DB credentials/path; only app and approved maintenance/backup identities reach DB | —                                    | Not checked               |
| Private network/firewall policy actually enforced; no public DB exposure                     | —                                    | Not checked               |
| Registry/provider access, protected secret delivery and recovery custody                     | —                                    | Not checked               |
| Source storage used/growth and destination working/restore/rollback headroom measured        | —                                    | Not checked               |
| API overlap and connection budget, jobs/listener/migration/backup connections included       | —                                    | Not checked               |
| Local mock remains loopback only; no live SAP connectivity                                   | —                                    | Not checked               |

## 3. Artifact and state manifest

Store confidential supporting evidence in its approved restricted location; put only references here.

| Item                                                                          | Source evidence | Destination/rehearsal evidence | Exact match / approved difference |
| ----------------------------------------------------------------------------- | --------------- | ------------------------------ | --------------------------------- |
| API/web/docs/supporting artifact digests and source revision                  | —               | —                              | Unchecked                         |
| Bun/runtime/OS architecture and PostgreSQL/extension versions                 | —               | —                              | Unchecked                         |
| Complete migration filename inventory and applied set                         | —               | —                              | Unchecked                         |
| DB ownership/runtime/migration/backup grants; extension ownership             | —               | —                              | Unchecked                         |
| Server and effective session timezone, collation and business-day behavior    | —               | —                              | Unchecked                         |
| Public origin, web API upstream, TLS/cookies, Android endpoint compatibility  | —               | —                              | Unchecked                         |
| Secret names and protected delivery/recovery reference, never values          | —               | —                              | Unchecked                         |
| DB dump path reference, protected copy, hash and cutoff instant               | —               | —                              | Unchecked                         |
| `/data/files` manifest/count/bytes/hashes and DB linkage                      | —               | —                              | Unchecked                         |
| `/data/sapvol/app-releases` manifest/hashes                                   | —               | —                              | Unchecked                         |
| Consistent local mock SQLite state if retained, not a SAP copy                | —               | —                              | Unchecked                         |
| Accounts/devices/revocations/sessions/cursor continuity and recovery handling | —               | —                              | Unchecked                         |
| Jobs, audit, sync changes, original operation receipts and idempotency keys   | —               | —                              | Unchecked                         |
| All direct/automation/application writers and fencing method                  | —               | —                              | Unchecked                         |

## 4. Scheduled-copy decision record — unresolved

Do not use this table as an implementation specification until its meaning and ownership are explicitly agreed. An isolated restore, mobile queue, or reporting export does not approve a second live transaction store.

| Question                                                                             | Agreed answer / accountable owner / dated approval |
| ------------------------------------------------------------------------------------ | -------------------------------------------------- |
| Does “updates to live” mean software changes, business data, or both?                | UNRESOLVED                                         |
| Is the purpose reporting, backup, disaster recovery, or a second operational site?   | UNRESOLVED                                         |
| Which site is the single authoritative writer for each sales/stock/cash/master fact? | UNRESOLVED                                         |
| Who can read/write which data at each site; is any copy read-only?                   | UNRESOLVED                                         |
| What are transfer direction, included fields, permitted lag and agreed cadence?      | UNRESOLVED                                         |
| How are IDs/receipt series, dependencies, checkpoints and tombstones preserved?      | UNRESOLVED                                         |
| Who resolves concurrent edits, stock/cash disagreement and partial batches?          | UNRESOLVED                                         |
| What happens on outage, uncertain acknowledgement, replay, failover and failback?    | UNRESOLVED                                         |
| How are auth/revocation/scope/media linkage and audit atomicity preserved?           | UNRESOLVED                                         |
| What evidence proves completeness; how is stale reporting marked?                    | UNRESOLVED                                         |

No replication task, cadence or last-write-wins policy is authorized by an unresolved row.

## 5. Restore rehearsal and controls

Rehearsal target isolation, approved data set, disabled/contained jobs and outgoing providers: NOT ESTABLISHED.

Backup manifest/protected copy and key-custodian reference: UNVERIFIED.

Trusted archive inspection, compatibility/ownership plan, restore command review, exit status, warnings/errors and elapsed time: NOT RUN.

Fill controls at the same stated cutoff, with exact query/report definitions and units. Differences must be explained before writes reopen; do not “fix” totals by posting opening stock again. Select the applicable authoritative tables from the installed schema rather than guessing names.

| Control and exact definition/evidence reference                                | Source at freeze | Restored target before opening | Target at any rollback freeze | Failback target | Difference / explanation |
| ------------------------------------------------------------------------------ | ---------------- | ------------------------------ | ----------------------------- | --------------- | ------------------------ |
| Table counts and schema history, including retained issue records              | —                | —                              | —                             | —               | —                        |
| Sales count/value in minor units and original receipt/series identities        | —                | —                              | —                             | —               | —                        |
| Collections, tender, remittance and settlement totals/status                   | —                | —                              | —                             | —               | —                        |
| Product/location/status/lot quantities in base units, balances/ledger versions | —                | —                              | —                             | —               | —                        |
| Returns/voids, original document links and corrections                         | —                | —                              | —                             | —               | —                        |
| Audit, jobs, processed op IDs, receipt counts and sync sequence/checkpoints    | —                | —                              | —                             | —               | —                        |
| Files count/bytes/hashes and referenced-file integrity                         | —                | —                              | —                             | —               | —                        |
| Active/revoked devices and scoped identity continuity                          | —                | —                              | —                             | —               | —                        |

| Rehearsal proof                                                                                                                                       | Evidence / result |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| Sign-in and default-role Today/Reports, scoped read and refusal                                                                                       | NOT RUN           |
| Media and guide/app download links; TLS and same-origin behavior                                                                                      | NOT RUN           |
| Two-client realtime reconnect; phone bootstrap/delta continuity                                                                                       | NOT RUN           |
| Existing pending operation, lost acknowledgement, unchanged replay, one accepted transaction                                                          | NOT RUN           |
| Representative requisition → loading → selling/collections → remittance/count/audit flow, using owned fixtures and reporting sprint groups separately | NOT RUN           |
| Files, signatures, receipt facts, stock/cash controls and no SAP connection                                                                           | NOT RUN           |
| Restore/copy/verification/rollback times and acceptable remaining failures                                                                            | UNMEASURED        |

## 6. Authorized cutover log — no entries yet

Use timestamps with timezone. No source teardown or deletion is approved by this template.

| Step                                                                                    | Operator / timestamp / evidence | Outcome / go-no-go |
| --------------------------------------------------------------------------------------- | ------------------------------- | ------------------ |
| Refresh source baseline/artifacts after routine updates; approve window/notice          | —                               | Not started        |
| Fence and drain source ingress, uploads, jobs and direct writers; preserve phone queues | —                               | Not started        |
| Prove writer fence and record final common DB/files/mock cutoff                         | —                               | Not started        |
| Final protected checkpoint and independently recoverable copy verified                  | —                               | Not started        |
| Restore to isolated target; verify controls and file integrity                          | —                               | Not started        |
| Routing/TLS switch; verify real target handles requests and old source stays fenced     | —                               | Not started        |
| Health, signed-in web, sync, media, realtime and permission checks                      | —                               | Not started        |
| Explicit go/no-go before target writes; record first accepted operation ID              | —                               | Not started        |
| Observe queues/controls/backup; hand over support and retained-copy custody             | —                               | Not started        |

Rollback branch selected: NOT APPLICABLE; no move performed.

- Before target writes: prove no target-only work and return only to the intact source.
- After target writes or uncertain acknowledgement: fence both, preserve latest authoritative data/files/receipts/phone queues, reconcile and choose reviewed full failback or forward fix. Never just return routing to the stale source.
- Record decision owner, both freeze instants, artifact compatibility, latest accepted IDs/totals, backup references, restore result, controls and the sole writer reopened.

## 7. Acceptance record

Readiness reviewer: NOT RECORDED.

Equipment/access approval: NOT RECORDED.

Restore/rollback rehearsal accepted: NOT RECORDED.

Execution approval and window/notice record: NONE.

Post-transfer verification and business acceptance: NOT PERFORMED.

Outstanding items and responsible owner: use sections 1–6; do not mark an unknown as ready. This template being checked into the repository does not complete any of these future approvals.
