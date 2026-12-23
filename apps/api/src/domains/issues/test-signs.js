/** Counts use the same stored-file/live-comment rule as attachment downloads.
 * Kept history is not relabelled as a reporter's file. The lateral aggregate is
 * part of each list statement, never an extra request or statement per issue.
 * @param {import('@sunpride/db/client').Db} db */
export function testSignsJoin(db) {
  return db`left join lateral (
    select
      count(*) filter (where proof.current_proof and a.file_type like 'image/%')::int as test_screenshot_count,
      count(*) filter (where proof.current_proof and a.file_type like 'video/%')::int as test_recording_count,
      count(*) filter (where proof.current_proof is null)::int as other_file_count
    from issue_attachments a
    join issue_comments c on c.id=a.comment_id and c.deleted_at is null
    join files f on f.id=a.storage_id and f.status='stored'
    left join lateral (
      select bool_or(p.current) as current_proof
      from issue_test_proof_files pf join issue_test_proofs p on p.id=pf.proof_id
      where pf.attachment_id=a.id and p.issue_id=i.id
    ) proof on true
    where a.issue_id=i.id
  ) evidence on true`;
}

export const TEST_HELP_FILTERS = [
  "ready",
  "guide",
  "screenshots",
  "recording",
  "no_guide",
];
/** Retain old API values for existing automation; only the new choices are shown.
 * @param {any} row @param {string|null} filter */
export function matchesTestHelp(row, filter) {
  switch (filter) {
    case "ready":
      return row.status === "for_retest" && row.test_steps_available;
    case "guide":
    case "steps":
      return row.test_steps_available;
    case "screenshots":
      return row.test_screenshot_count > 0;
    case "recording":
      return row.test_recording_count > 0;
    case "no_guide":
    case "missing_steps":
      return !row.test_steps_available;
    case "proof":
      return row.test_proof_available;
    case "both":
      return row.test_steps_available && row.test_proof_available;
    case "missing_proof":
      return !row.test_proof_available;
    default:
      return true;
  }
}
/** @param {any[]} rows */
export function testHelpCounts(rows) {
  return Object.fromEntries(
    TEST_HELP_FILTERS.map((filter) => [
      filter,
      rows.filter((row) => matchesTestHelp(row, filter)).length,
    ]),
  );
}
