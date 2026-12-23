import { afterAll, beforeAll, expect, test } from "bun:test";
import { startHarness } from "../../../test/harness.js";
import { install } from "./index.js";
import { randomToken, sha256Hex } from "../../core/util.js";
import { board } from "./queries.js";
/** @type {import('../../../test/harness.js').Harness} */ let h;
/** @type {Record<string,any>} */ const users = {};
/** @type {any[]} */ const samples = [];
let sprintId = "";
beforeAll(async () => {
  h = await startHarness({ installers: [install], listen: true });
  h.setHooks({
    loadProfile: async (db, userId) => {
      const [p] = await db`select * from profiles where user_id=${userId}`;
      return p
        ? {
            id: p.id,
            userId,
            name: p.name,
            role: p.role,
            status: p.status,
            orgUnitId: p.org_unit_id,
          }
        : null;
    },
  });
  for (const role of ["admin", "sales"]) {
    const [u] =
      await h.db`insert into users(email,password_hash) values(${role + "@signs.example.test"},'fixture') returning id`;
    const [p] =
      await h.db`insert into profiles(user_id,name,email,role,status) values(${u.id},${role},${role + "@signs.example.test"},${role},'active') returning id`;
    const token = randomToken("sps_");
    await h.db`insert into sessions(user_id,token_hash,app,expires_at) values(${u.id},${sha256Hex(token)},'web',now()+interval '1 hour')`;
    users[role] = {
      id: p.id,
      userId: u.id,
      role,
      cookie: `sp_session=${token}`,
    };
  }
  sprintId = (await ok("planning/saveSprint", { name: "Signs sample sprint" }))
    .sprintId;
  for (const title of [
    "Guide only",
    "Screenshots only",
    "Recording only",
    "All three",
    "Reporter file only",
    "None",
  ]) {
    const i = await ok("create", { title: "Signs " + title }, "sales");
    await ok("planning/assign", { issueId: i.issueId, sprintId });
    samples.push(i);
  }
  await save(0, true, []);
  await save(1, false, [
    await attachment(1, "image/png"),
    await attachment(1, "image/jpeg"),
  ]);
  await save(2, false, [await attachment(2, "video/webm")]);
  await save(3, true, [
    await attachment(3, "image/png"),
    await attachment(3, "image/jpeg"),
    await attachment(3, "video/mp4"),
  ]);
  await attachment(3, "application/pdf");
  await attachment(4, "image/png");
  await ok("move", { issueId: samples[0].issueId, status: "for_retest" });
  await ok("move", { issueId: samples[5].issueId, status: "for_retest" });
});
afterAll(async () => {
  await h?.close();
});
/** @param {string} path @param {any} [body] @param {string} [role] */
async function ok(path, body, role = "admin") {
  const r = await h.fetch("/api/v1/issues/" + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { cookie: users[role].cookie, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = await r.json();
  expect(r.status, JSON.stringify(data)).toBe(200);
  return /** @type {any} */ (data);
}
/** Metadata fixtures exercise the actual SQL visibility rule, not media decoding.
 * @param {number} index @param {string} mime @param {string} [status] @param {boolean} [deleted] */
async function attachment(index, mime, status = "stored", deleted = false) {
  const i = samples[index];
  const c = await ok("addComment", {
    issueId: i.issueId,
    body: "Sample attachment",
  });
  const [f] =
    await h.db`insert into files(purpose,sha256,mime,size,status,created_by) values('issue_attachment',${sha256Hex(crypto.randomUUID())},${mime},10,${status},${users.admin.userId}) returning id`;
  const [a] =
    await h.db`insert into issue_attachments(issue_id,comment_id,storage_id,file_name,file_type,file_size,uploaded_by) values(${i.issueId},${c.commentId},${f.id},'Sample file',${mime},10,${users.admin.id}) returning id`;
  if (deleted)
    await h.db`update issue_comments set deleted_at=now() where id=${c.commentId}`;
  return { attachmentId: a.id, name: "Sample picture or recording" };
}
/** @param {number} index @param {boolean} guide @param {any[]} files */
async function save(index, guide, files) {
  return ok("proof/save", {
    issueId: samples[index].issueId,
    entry: { steps: guide ? ["Open Issues."] : [], files },
  });
}
const expected = [
  [true, 0, 0, 0],
  [false, 2, 0, 0],
  [false, 0, 1, 0],
  [true, 2, 1, 1],
  [false, 0, 0, 1],
  [false, 0, 0, 0],
];
/** @param {any[]} rows */
function assertSigns(rows) {
  for (const [n, i] of samples.entries()) {
    const r = rows.find((r) => r._id === i.issueId);
    expect(r).toBeDefined();
    expect([
      r.hasTestSteps,
      r.screenshotCount,
      r.recordingCount,
      r.fileCount,
    ]).toEqual(expected[n]);
  }
}
test("six sample kinds agree in board, planning and sprint reads without changing status", async () => {
  assertSigns((await ok("board")).issues);
  assertSigns((await ok("planning")).issues);
  assertSigns((await ok("sprint?id=" + sprintId)).issues);
  expect((await ok("detail?number=" + samples[5].number)).issue.status).toBe(
    "for_retest",
  );
});
test("counted filters cover every authorized match before the row bound and do not collapse when selected", async () => {
  const wanted = {
    ready: 1,
    guide: 2,
    screenshots: 2,
    recording: 2,
    no_guide: 4,
  };
  for (const [proof, total] of Object.entries(wanted)) {
    const r = await ok("board?proof=" + proof);
    expect(r.total).toBe(total);
    expect(r.proofCounts).toEqual(wanted);
  }
  /** @type {any} */ const actor = { profileId: users.admin.id, role: "admin" };
  const limited = await board(h.db, { limit: 1, proof: "guide" }, actor, true);
  expect(limited.total).toBe(2);
  expect(limited.issues).toHaveLength(1);
  expect(limited.proofCounts).toEqual(wanted);
  const ready = await ok("board?status=for_retest");
  expect(ready.proofCounts).toEqual({
    ready: 1,
    guide: 1,
    screenshots: 0,
    recording: 0,
    no_guide: 1,
  });
});
test("foreign and archived issues cannot leak through signs or facet counts", async () => {
  const foreign = await ok("create", { title: "Foreign signs" });
  await ok("proof/save", {
    issueId: foreign.issueId,
    entry: { steps: ["Open Issues."], files: [] },
  });
  let own = await ok("board", undefined, "sales");
  expect(own.total).toBe(6);
  expect(own.proofCounts.guide).toBe(2);
  expect((await ok("planning", undefined, "sales")).issues).toHaveLength(6);
  await ok("archive", { issueId: foreign.issueId });
  own = await ok("board?archived=true", undefined, "sales");
  expect(own.total).toBe(0);
  expect(own.proofCounts).toEqual({
    ready: 0,
    guide: 0,
    screenshots: 0,
    recording: 0,
    no_guide: 0,
  });
});
test("only current visible proof is counted; history, pending and removed-comment files are not reporter files", async () => {
  const old = /** @type {any[]} */ (
    (await ok("detail?number=" + samples[1].number)).proof.files
  );
  const fresh = await attachment(1, "video/webm");
  await save(1, false, [fresh, fresh]); // One attachment used twice is still one recording.
  const pending = await attachment(1, "image/png", "pending");
  const deleted = await attachment(1, "image/png", "stored", true);
  // Simulate historical unavailable media: public save cannot select a removed comment.
  const [p] =
    await h.db`select id from issue_test_proofs where issue_id=${samples[1].issueId} and current`;
  await h.db`insert into issue_test_proof_files(proof_id,position,attachment_id) values(${p.id},2,${pending.attachmentId}),(${p.id},3,${deleted.attachmentId})`;
  const r = (await ok("board")).issues.find(
    (/** @type {any} */ r) => r._id === samples[1].issueId,
  );
  expect([r.screenshotCount, r.recordingCount, r.fileCount]).toEqual([0, 1, 0]);
  const d = await ok("detail?number=" + samples[1].number);
  expect(d.proofHistory[0].files.map((/** @type {any} */ f) => f._id)).toEqual(
    old.map((f) => f._id),
  );
});
