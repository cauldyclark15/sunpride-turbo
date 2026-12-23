# Retest instructions and proof

Each issue can have optional structured How to test content. No instruction or attachment is required to review an issue. Saving instructions never approves it or changes its status.

The client-visible fields follow the entry shape in the lead's RULES.md: summary, where, sign_in, before_you_start[], steps[], expected[], if_fails, tested_on and not_shown. Files are ordered and captioned. Local paths, verdict and internal are not stored with the public content. The website uses existing signed-in issue attachments, with the issue's existing visibility checks and byte-range playback.

The current version is unique per issue. Saving different content keeps the previous version and its files in History. An identical current entry is a no-op. Editors may supply baseVersion to detect concurrent changes. Files referenced by any retained version cannot be deleted through comment attachment removal; remove them from the new version instead.

The team can edit instructions and captions, reorder retained files, and replace files on the issue page, side panel or sprint review. Existing comments beginning “Tested by our team” are not imported or rewritten.

The existing planning/review action is shared by all three views. Its issues.write authority and reporter-only field visibility remain unchanged. A sprint is optional when reviewing outside a sprint. An explicit sprint still requires membership. Pass marks Done and Fail marks Needs fix only after a person chooses and saves a result. The Fail form asks for a note and allows attachments.

## Board command

    bun scripts/board.js proof SP-0429 --file /absolute/entry.json
    bun scripts/board.js proof SP-0429 --file /absolute/entry.json --apply

The file may contain one original manifest object or the original list of entries; the command selects the matching number. It accepts path/name file objects as-is, and ignores verdict/internal. Dry run validates all files and rolls back even system-account initialization. Apply reserves a claim with the board identity, commits it, then sends bytes through the existing authenticated upload-token route on the website. It never claims remote bytes are stored just because a local copy exists. It reuses a stored attachment on the same issue when its content matches. Repeating the same entry does not add files, comments or versions, and never changes status. Changing captions creates a new version without copying the bytes again.

The upload target defaults to the live Sunpride website. Set ISSUE_MEDIA_ORIGIN to the matching test website or API origin for an isolated database. Claims commit before network transfers; proof content commits only after uploads are confirmed, with a fresh authority check. Interrupted uploads leave no partial proof version and can be retried.

## Additive migration

0882_issue_test_proofs.sql adds version and ordered-file tables, optional availability flags, and permits the existing review table's sprint reference to be empty. Existing issue fields, sprint memberships, comments, visibility and statuses remain intact.
