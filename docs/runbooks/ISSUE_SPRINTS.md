# Issues: sprints, waves and reviews

The Issues page keeps the same issue numbers, statuses, access rules and board commands. Sprint and wave are optional. The original board, filters and archived issues remain under “More filters and archived issues”.

## What each page does

- Current sprint: goal, editable dates, days left, four-part progress, recorded burn-up and issues. Open a row or card to read the issue in a side panel.
- Backlog: all unfinished, unarchived issues with no sprint, highest priority first. Search as you type and filter by wave, area, priority, reporter or status. Paging does not drop issues beyond the older board's 500-row display bound.
- Upcoming sprint: create or edit a sprint, then use “Add to sprint” beside backlog issues. The issue's status does not change. Sprint and wave can also be changed in the issue side panel.
- Past sprints: finished and rolled-over work, with the status and destination recorded at closure. Later fixes do not rewrite that recorded outcome.
- Waves: one optional wave per issue, issue completion percentage, related sprints, and a separate source-feature catalogue. Catalogue entries are scope references, not completion claims.
- All issues: list or draggable board, filtered by sprint and wave. Filtering an older sprint includes its retained membership, even after rollover.
- Sprint review: write the steps followed and result, attach a screen recording, screenshot or photo, then choose Pass or Fail. Pass marks Done; Fail marks Needs fix. This is always a person's choice, never automatic. Every check is retained; the latest check is shown first, with earlier Pass/Fail results under Earlier checks. Existing issue attachment access and upload validation apply.

“Finish sprint → To backlog” and “To next sprint” move unfinished work once without changing its status. Done work stays in the sprint history. If no later sprint exists, “To next sprint” creates a three-week sprint starting the following day. This is a manual action; no new automatic deadline or approval is added.

Desktop shortcuts: C opens New issue; / focuses search. They do not run while typing, inside the issue panel or with modifier keys.

## Sprint 1 and sources

The original seed set Sprint 1 to 21 December 2026 through 10 January 2027, inclusive (21 calendar days), with a short route-sales closing goal. The newer 21 December checkpoint splits selling/collections and remittance/stock out/audit between two sprints; the 22 December meeting extends the current sprint through 17 January. Scope is entered by the planner, not inferred from a wave or filled automatically. New sprint defaults remain 21 days; dates, goal and scope can be edited. Upcoming planning defaults to the day after the current sprint.

Migrations 0873 and 0874 add the optional metadata, retained membership, reviews, Wave 0–2 and Loren's 73 feature references (25 / 24 / 24). Existing issue statuses and bodies are untouched. Exact F-0xx, F-1xx and F-2xx references receive their source wave. A reviewed explicit set of route-sales and supporting phone/office issues is grouped into Sprint 1; the current flowcharts 2–5 issues are included. Coverage-plan issues 223–226 and 358 remain Wave 2, outside Sprint 1.

Sources read before building:

- Loren's 18 December Reference Documents: `2026-12-18_email_Loren_flowcharts.md` and the Phase 1 delivery-approach PDF, especially Wave 0–2 and their feature lists.
- The 18 December alignment meeting notes, transcript material and screens review, including its `.review.md` reconciliation.
- JC's later 21 December checkpoint decision as recorded in SP-0388: three-to-four-week sprints, planning, review, proof and leftovers returned to backlog.

The older multi-month wave plan is not a sprint calendar. Waves retain their scope; the newer checkpoint decision supplies the shorter sprint cadence. SAP, coverage and other source-plan features listed in the catalogue do not become new route-sales prerequisites.

## Sprint scope and evidence (22 December)

Issues → Current sprint / Upcoming sprint / Past sprints → Edit sprint has a multiline Sprint scope box, separate from the short goal. Describe what belongs in this sprint and what comes later. Scope appears on the sprint page, Sprint review and the printed summary, without truncation. It is optional; editing an existing sprint through older callers preserves it unless explicitly changed or cleared. Migration 0875 adds only this text column and does not alter sprint dates or issue assignments.

In Sprint review, Steps followed and result uses the existing saved review comment, so older notes remain readable. A tester can select an existing MP4, M4V, WebM or MOV recording alongside pictures. Upload, authenticated playback/download and retries reuse the same issue attachments as discussion comments. No new evidence requirement blocks a Pass or Fail choice. Selecting or uploading files, viewing a review or ending a sprint does not approve an issue.

The Activity tab continues to record status moves, their from/to labels, person, date and time, including returns from Done to Needs fix. The separate History tab described below provides the focused view. Earlier restored records without historical activity are not reconstructed or invented.

The 22 December sprint-planning notes and transcript (00:11:42–00:26:09) replace the proposed automatic approval with explicit human decisions and request recordings plus written steps. The earlier 21 December checkpoint's screenshots and shorter sprint cadence remain compatible. The 18 December delivery approach describes wave acceptance, not an automatic sprint approval rule. The original seeded 10 January end date noted above is historical: the 22 December meeting decision extends the current sprint through 17 January 2027; this scope/evidence change does not reschedule it.

## Issue history (22 December planning)

Each issue has a History tab beside Discussion and Activity, on both the full page and the sprint side panel. It lists only recorded status and sprint moves, oldest first, with from/to, person and Manila date/time. Discussion comments and small edits remain in their existing views. The top line counts recorded transitions into Needs fix and distinct retained sprints; leaving and rejoining the same sprint does not increase the sprint count. The sprint issue list and Sprint review show the same counts, omitting each zero count.

Review notes, pictures and recordings appear beside their status move using the existing authenticated attachment reader. Older records are matched only at the exact PostgreSQL transaction timestamp, with the same actor and one unambiguous comment/status move. Nearby or ambiguous comments are not presented as the reason. Removed comments and attachments stay removed. A repeated Fail while already in Needs fix remains a review check, not a new status return.

Existing sprint membership supplies earlier joins, removals and carryovers; a transfer is one Sprint 1 → Sprint 2 move, not a fictional backlog stop. Initial seeded memberships have no recorded actor/source: History says Not recorded rather than naming the latest editor. New moves retain sprint IDs and names in existing activity metadata, including named carryover destinations, so later renames do not rewrite those captured names. No new schema, required input, deadline or approval rule is introduced.

## Management summary

“Print summary” produces an A4 management page with goal, dates, Pass/Fail/unchecked counts, proof count, up to six failed-item highlights and a next step. It explicitly discloses further failures. “Export full review” includes every issue, its latest check, complete comment, checker and authenticated proof links in formula-safe CSV. The print summary is not a substitute for the full review.

## Compatibility and technical notes

- The existing `scripts/board.js` list/show/comments/create/move/comment contracts stay unchanged. No sprint or wave flag becomes required.
- New HTTP routes are under `/api/v1/issues`: `planning`, `sprint?id=…`, and `planning/{saveSprint,saveWave,assign,closeSprint,review}`.
- Reads retain reporter-only access for sales and the existing office visibility. Sprint/wave planning uses existing triage permission. Reviews use existing issue-writing permission, with the same issue-access check as comments; this lets a tester review visible feedback without granting ordinary triage actions.
- Commands use the existing board transaction lock, fresh capability check, idempotency receipt and realtime topics. Review comment, attachment claim consumption, recorded result and status move commit together.
- Filtered drag-and-drop resolves each visible target against its actual global neighbors inside that lock. The optional web placement hint does not change the stricter legacy CLI/API behavior when omitted; hidden cards cannot make a valid sprint-board drop fail.
- Review order uses a database sequence, not timestamp/UUID order. Membership is retained across removal, re-addition and rollover. Burn-up counts unique issues and reverses completion when an issue is reopened; it does not invent pre-membership history.
- Tests use the lane key selected by `SP_LANE`; the board CLI suite also accepts isolated `sp<N>` lanes while preserving all assertions and disposable-database safeguards.

Browser proof and demonstration review choices must run on a restored lane copy, never on the live issue records. Keep actual screenshots, exported CSV and the one-page PDF with the lane report. Demonstration Pass/Fail choices are not Sunpride's acceptance of the underlying features.
