import { ApiError, invalid, forbidden } from "../../core/errors.js";
import { canonicalJson, isPlainObject } from "../../core/util.js";
import * as S from "./service.js";
import { attachmentKind } from "./constants.js";

/** Only these public fields cross the persistence boundary. Never persist the raw manifest.
 * @param {any} entry */
export function proofContent(entry) {
  if (!isPlainObject(entry)) throw invalid("Send the how-to-test entry");
  /** @type {Record<string,any>} */
  const content = {};
  for (const key of [
    "summary",
    "where",
    "sign_in",
    "if_fails",
    "tested_on",
    "not_shown",
  ]) {
    content[key] = S.text(entry[key]) ?? "";
  }
  if (
    content.where &&
    !["Website", "Field app", "Website and Field app"].includes(content.where)
  )
    throw invalid("Choose Website or Field app");
  for (const key of ["before_you_start", "steps", "expected"]) {
    if (entry[key] !== undefined && !Array.isArray(entry[key]))
      throw invalid(`${key} must be a list`);
    content[key] = (entry[key] ?? [])
      .map((/** @type {any} */ line) => S.text(line) ?? "")
      .filter(Boolean);
  }
  return content;
}

/** Called under the board transaction/lock by both website and CLI.
 * @param {import('@sunpride/db/client').Db} db @param {any} b @param {S.Actor} actor */
export async function saveProof(db, b, actor) {
  const issue = await S.findIssue(db, b.issueId ?? b.number);
  S.requireIssueAccess(issue, actor);
  const content = proofContent(b.entry);
  if (b.entry.number !== undefined && b.entry.number !== issue.number)
    throw invalid("The entry belongs to a different issue");
  const input = b.entry.files ?? [];
  if (!Array.isArray(input) || input.length > 5)
    throw invalid("Choose up to five proof files");
  /** @type {{attachmentId:string,name:string}[]} */
  const files = [];
  for (const f of input) {
    const name = S.text(f.name, 200) ?? "";
    let attachment;
    if (f.attachmentId) {
      [attachment] =
        await db`select a.* from issue_attachments a join issue_comments c on c.id=a.comment_id where a.id=${S.uuid(f.attachmentId)} and a.issue_id=${issue.id} and c.deleted_at is null`;
      if (!attachment) throw invalid("Choose a file attached to this issue");
    } else {
      const storageId = S.uuid(f.storageId, "file");
      [attachment] =
        await db`select a.* from issue_attachments a join issue_comments c on c.id=a.comment_id where a.storage_id=${storageId} and a.issue_id=${issue.id} and c.deleted_at is null`;
      if (!attachment) {
        const c = await S.addComment(
          db,
          {
            issueId: issue.id,
            body: "How to test pictures and recordings",
            uploads: [{ storageId, fileName: name || "Proof" }],
          },
          actor,
        );
        [attachment] =
          await db`select * from issue_attachments where comment_id=${c.commentId}`;
      }
    }
    files.push({
      attachmentId: attachment.id,
      name: name || attachment.file_name,
    });
  }
  const [old] =
    await db`select * from issue_test_proofs where issue_id=${issue.id} and current for update`;
  const oldFiles = old
    ? await db`select attachment_id as "attachmentId",caption as name from issue_test_proof_files where proof_id=${old.id} order by position`
    : [];
  if (
    old &&
    canonicalJson(old.content) === canonicalJson(content) &&
    canonicalJson(oldFiles) === canonicalJson(files)
  )
    return {
      issueId: issue.id,
      number: issue.number,
      version: old.version,
      changed: false,
    };
  if (b.baseVersion !== undefined && b.baseVersion !== (old?.version ?? 0))
    throw new ApiError(
      "conflict",
      409,
      "These steps changed. Refresh before editing again.",
    );
  if (old)
    await db`update issue_test_proofs set current=false where id=${old.id}`;
  const [row] =
    await db`insert into issue_test_proofs(issue_id,version,content,created_by) values(${issue.id},${(old?.version ?? 0) + 1},${content},${actor.profileId}) returning *`;
  for (const [position, f] of files.entries())
    await db`insert into issue_test_proof_files(proof_id,position,attachment_id,caption) values(${row.id},${position},${f.attachmentId},${f.name})`;
  await db`update issues set test_steps_available=${content.steps.length > 0},test_proof_available=${files.length > 0},updated_by=${actor.profileId} where id=${issue.id}`;
  await S.activity(db, actor, issue.id, "updated", {
    note: `How to test updated · saved copy ${row.version}`,
  });
  return {
    issueId: issue.id,
    number: issue.number,
    version: row.version,
    changed: true,
  };
}

/** Public projections only; local paths, internal notes and verdicts never enter this table or response.
 * @param {import('@sunpride/db/client').Db} db @param {string[]} ids @param {boolean} [history] */
export async function readProofs(db, ids, history = false) {
  if (!ids.length) return new Map();
  const rows =
    await db`select p.*,coalesce(a.name,'Former user') as author from issue_test_proofs p left join profiles a on a.id=p.created_by where p.issue_id in ${db(ids)} and (${history} or p.current) order by p.version desc`;
  const files =
    await db`select pf.*,a.file_name,a.file_type,a.file_size,s.status,c.deleted_at from issue_test_proof_files pf join issue_test_proofs p on p.id=pf.proof_id join issue_attachments a on a.id=pf.attachment_id join files s on s.id=a.storage_id join issue_comments c on c.id=a.comment_id where p.issue_id in ${db(ids)} and (${history} or p.current) order by pf.position`;
  /** @type {Map<string,any[]>} */ const out = new Map();
  for (const row of rows) {
    const entry = {
      ...proofContent(row.content),
      id: row.id,
      version: row.version,
      current: row.current,
      author: row.author,
      createdAt: new Date(row.created_at).getTime(),
      files: files
        .filter((/** @type {any} */ f) => f.proof_id === row.id)
        .map((/** @type {any} */ f) => ({
          _id: f.attachment_id,
          name: f.caption,
          fileName: f.caption || f.file_name,
          fileType: f.file_type,
          fileSize: Number(f.file_size),
          kind: attachmentKind(f.file_type) ?? "document",
          url:
            f.status === "stored" && !f.deleted_at
              ? `/api/v1/issues/attachments/${f.attachment_id}/content`
              : null,
        })),
    };
    out.set(row.issue_id, [...(out.get(row.issue_id) ?? []), entry]);
  }
  return out;
}

/** Retained versions must keep their signed-in attachments readable.
 * @param {import('@sunpride/db/client').Db} db @param {string} id @param {boolean} [comment] */
export async function retainProofFiles(db, id, comment = false) {
  const rows =
    await db`select pf.proof_id from issue_test_proof_files pf join issue_attachments a on a.id=pf.attachment_id where (${comment} and a.comment_id=${id}) or (not ${comment} and a.id=${id}) limit 1`;
  if (rows.length)
    throw forbidden(
      "This file is kept in How to test history. Replace it in How to test instead.",
    );
}
