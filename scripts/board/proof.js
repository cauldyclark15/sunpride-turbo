import { isAbsolute } from "node:path";
import { tx } from "../../packages/db/src/client.js";
import { invalid } from "../../apps/api/src/core/errors.js";
import { requireCapability } from "../../apps/api/src/core/capabilities.js";
import { randomToken, sha256Hex } from "../../apps/api/src/core/util.js";
import { recordChange } from "../../apps/api/src/core/sync.js";
import { publish } from "../../apps/api/src/core/realtime.js";
import { validateAttachment } from "../../apps/api/src/domains/issues/constants.js";
import { CHUNK_BYTES } from "../../apps/api/src/domains/issues/uploads.js";
import {
  proofContent,
  saveProof,
} from "../../apps/api/src/domains/issues/proof.js";
import * as S from "../../apps/api/src/domains/issues/service.js";

/** Read the original entry shape; never persist the raw manifest or its paths/internal fields.
 * @param {string} path @param {number} number */
export async function loadProof(path, number) {
  let raw;
  try {
    raw = await Bun.file(path).json();
  } catch {
    throw invalid("Cannot read the proof entry");
  }
  const matches = Array.isArray(raw)
    ? raw.filter((e) => e?.number === number)
    : [raw];
  if (matches.length !== 1)
    throw invalid("Choose exactly one entry for this issue");
  const entry = matches[0];
  const content = proofContent(entry);
  if (entry.number !== number)
    throw invalid("The entry belongs to a different issue");
  if (!Array.isArray(entry.files) || entry.files.length > 5)
    throw invalid("Choose up to five proof files");
  const files = [];
  for (const f of entry.files) {
    if (typeof f?.path !== "string" || !isAbsolute(f.path))
      throw invalid("Proof files need absolute paths");
    const file = Bun.file(f.path);
    if (!(await file.exists())) throw invalid("A proof file is missing");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const mime = file.type.split(";")[0];
    const name = S.text(f.name, 200);
    if (!name) throw invalid("Give every proof file a caption");
    files.push({ bytes, mime, name, sha256: sha256Hex(bytes) });
  }
  return { content, files };
}
class DryProofResult extends Error {
  /** @param {any} output */
  constructor(output) {
    super("Proof dry run");
    this.output = output;
  }
}

/** Use the existing issue upload route so bytes reach the website's store, even when
 * this CLI connects to a remote database. Never write a remote file row as 'stored' locally.
 * @param {import('../../packages/db/src/client.js').Db} db
 * @param {ReturnType<import('./args.js').parseCommand>} input
 * @param {(db:import('../../packages/db/src/client.js').Db)=>Promise<S.Actor>} actorFor
 * @param {Record<string,string|undefined>} env */
export async function runProof(db, input, actorFor, env) {
  const number = Number(input.key?.slice(3));
  const { content, files } = await loadProof(input.values.file, number);
  const staged = await tx(db, async (t) => {
    await t`select pg_advisory_xact_lock(hashtext('sunpride:issues'))`;
    const actor = await actorFor(t);
    await requireCapability(
      { db: t, actor },
      input.apply ? "issues.triage" : "issues.read",
    );
    const issue = await S.findIssue(t, input.key);
    S.requireIssueAccess(issue, actor);
    const resolved = [];
    for (const f of files) {
      const problem = validateAttachment({
        fileType: f.mime,
        fileSize: f.bytes.length,
        maxVideoBytes: S.videoLimit(actor),
      });
      if (problem) throw invalid(problem);
      const [attached] =
        await t`select a.id from issue_attachments a join files s on s.id=a.storage_id join issue_comments c on c.id=a.comment_id where a.issue_id=${issue.id} and s.sha256=${f.sha256} and s.status='stored' and c.deleted_at is null order by a.created_at limit 1`;
      resolved.push({ ...f, attachmentId: attached?.id });
    }
    if (!input.apply)
      throw new DryProofResult({
        key: input.key,
        ready: true,
        apply: false,
        changed: false,
        files: resolved.map((f) => ({
          name: f.name,
          reused: Boolean(f.attachmentId),
        })),
      });
    const uploads = [];
    for (const f of resolved) {
      if (f.attachmentId) {
        uploads.push({ ...f, storageId: null, token: null });
        continue;
      }
      const token = randomToken("spu_");
      const [claim] =
        await t`insert into files(owner_id,purpose,sha256,mime,size,created_by,upload_token_hash,upload_expires_at) values(${issue.id},'issue-attachment',${f.sha256},${f.mime},${f.bytes.length},${actor.userId},${sha256Hex(token)},${new Date(Date.now() + 600000)}) on conflict(created_by,purpose,owner_id,sha256) do update set upload_token_hash=excluded.upload_token_hash,upload_expires_at=excluded.upload_expires_at returning id,mime,size`;
      if (claim.mime !== f.mime || Number(claim.size) !== f.bytes.length)
        throw invalid("This file was already claimed with different details");
      uploads.push({ ...f, storageId: claim.id, token });
    }
    return { issueId: issue.id, uploads };
  }).catch((error) => {
    if (error instanceof DryProofResult) return { dry: error.output };
    throw error;
  });
  if ("dry" in staged) return staged.dry;
  // Claims must commit before the existing HTTP uploader reads them. No board lock is held over the network.
  const origin = env.ISSUE_MEDIA_ORIGIN || "https://sunpride.cauldnclark.com";
  let target;
  try {
    target = new URL(origin);
  } catch {
    throw invalid("Invalid issue media origin");
  }
  if (
    !["http:", "https:"].includes(target.protocol) ||
    target.username ||
    target.password
  )
    throw invalid("Invalid issue media origin");
  for (const f of staged.uploads) {
    if (f.attachmentId) continue;
    for (
      let offset = 0, index = 0;
      offset < f.bytes.length;
      offset += CHUNK_BYTES, index++
    ) {
      let response;
      try {
        response = await fetch(
          new URL(
            `/api/v1/issues/uploads/${f.storageId}/chunks/${index}`,
            target,
          ),
          {
            method: "PUT",
            headers: {
              authorization: `Bearer ${f.token}`,
              "content-type": f.mime,
            },
            body: f.bytes.slice(offset, offset + CHUNK_BYTES),
            signal: AbortSignal.timeout(60000),
          },
        );
      } catch {
        throw invalid("Proof upload could not reach the website. Try again.");
      }
      if (!response.ok)
        throw invalid(
          "Proof upload was refused. Check that the website matches the board connection.",
        );
      const body = /** @type {any} */ (await response.json());
      if (
        offset + CHUNK_BYTES >= f.bytes.length &&
        (body.status !== "stored" || body.blobId !== f.storageId)
      )
        throw invalid("Proof upload was not confirmed. Try again.");
    }
  }
  const result = await tx(db, async (t) => {
    await t`select pg_advisory_xact_lock(hashtext('sunpride:issues'))`;
    const actor = await actorFor(t);
    await requireCapability({ db: t, actor }, "issues.triage");
    const output = await saveProof(
      t,
      {
        issueId: staged.issueId,
        entry: {
          ...content,
          number,
          files: staged.uploads.map((f) =>
            f.attachmentId
              ? { attachmentId: f.attachmentId, name: f.name }
              : { storageId: f.storageId, name: f.name },
          ),
        },
      },
      actor,
    );
    if (output.changed)
      await recordChange(t, {
        entity: "issue",
        entityId: output.issueId,
        scopeKey: "issues",
        op: "upsert",
      });
    return { key: input.key, apply: true, ...output };
  });
  await publish(db, "issues");
  await publish(db, `issue:${result.number}`);
  return result;
}
