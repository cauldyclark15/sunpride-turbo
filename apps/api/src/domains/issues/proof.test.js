import { afterAll, beforeAll, expect, test } from "bun:test";
import { startHarness } from "../../../test/harness.js";
import { install } from "./index.js";
import { randomToken, sha256Hex } from "../../core/util.js";
import { runBoard } from "../../../../../scripts/board/commands.js";
import { parseCommand } from "../../../../../scripts/board/args.js";
import { join } from "node:path";
/** @type {import('../../../test/harness.js').Harness} */ let h;
/** @type {Record<string,{cookie:string,id:string}>} */ const users = {};
beforeAll(async () => {
  h = await startHarness({ installers: [install], listen: true });
  h.env.ISSUE_MEDIA_ORIGIN = h.origin;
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
  for (const role of ["admin", "sales", "viewer"]) {
    const email = `${role}@proof.example.test`;
    const [u] =
      await h.db`insert into users(email,password_hash) values(${email},'fixture') returning id`;
    const [p] =
      await h.db`insert into profiles(user_id,name,email,role,status) values(${u.id},${role},${email},${role},'active') returning id`;
    const token = randomToken("sps_");
    await h.db`insert into sessions(user_id,token_hash,app,expires_at) values(${u.id},${sha256Hex(token)},'web',now()+interval '1 hour')`;
    users[role] = { cookie: `sp_session=${token}`, id: p.id };
  }
});
afterAll(async () => {
  await h?.close();
});
/** @param {string} path @param {any} [body] @param {string|null} [role] */
async function req(path, body, role = "admin") {
  const r = await h.fetch(`/api/v1/issues/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      ...(role ? { cookie: users[role].cookie } : {}),
      "content-type": "application/json",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: r.status, body: await r.json() };
}
/** @param {string} path @param {any} [body] @param {string} [role] */
async function ok(path, body, role = "admin") {
  const r = await req(path, body, role);
  expect(r.status).toBe(200);
  return /** @type {any} */ (r.body);
}
const entry = {
  summary: "You can read the steps and see our pictures.",
  where: "Website",
  sign_in: "Office admin",
  before_you_start: [],
  steps: ["Open Issues.", "Open the sample issue."],
  expected: ["The steps and pictures appear."],
  if_fails: "Send a picture and the time.",
  tested_on: "Sample records, 23 December 2026",
  not_shown: "Not a live customer test.",
  verdict: "works",
  internal: "PRIVATE NEVER STORE",
  files: [],
};
test("optional proof versions are public-only, replay-safe, current once and retain old comments", async () => {
  const i = await ok("create", { title: "Proof sample" });
  await ok("addComment", {
    issueId: i.issueId,
    body: "Tested by our team — leave this alone",
  });
  expect((await ok(`detail?number=${i.number}`)).proof).toBeNull();
  const b = { issueId: i.issueId, entry: { ...entry, number: i.number } };
  expect((await ok("proof/save", b)).version).toBe(1);
  expect((await ok("proof/save", b)).changed).toBe(false);
  expect(
    (
      await ok("proof/save", {
        ...b,
        baseVersion: 1,
        entry: { ...b.entry, summary: "Updated steps" },
      })
    ).version,
  ).toBe(2);
  expect((await req("proof/save", { ...b, baseVersion: 1 })).status).toBe(409);
  const d = await ok(`detail?number=${i.number}`);
  expect(d.proof.version).toBe(2);
  expect(d.proofHistory).toHaveLength(1);
  expect(d.proofHistory[0].summary).toBe(entry.summary);
  expect(
    d.activity.some(
      (/** @type {any} */ event) =>
        event.note === "How to test updated · saved copy 2",
    ),
  ).toBe(true);
  expect(d.comments[0].body).toBe("Tested by our team — leave this alone");
  expect(d.issue.status).toBe("draft");
  const rows =
    await h.db`select content from issue_test_proofs where issue_id=${i.issueId}`;
  expect(JSON.stringify(rows)).not.toContain("PRIVATE");
  expect(JSON.stringify(d)).not.toContain("verdict");
  expect(JSON.stringify(d)).not.toContain("internal");
  expect(
    (
      await h.db`select count(*)::int n from issue_test_proofs where issue_id=${i.issueId} and current`
    )[0].n,
  ).toBe(1);
});
test("proof editing, reading and filtering preserve existing visibility and status counts", async () => {
  const mine = await ok("create", { title: "Sales proof" }, "sales");
  const foreign = await ok("create", { title: "Foreign proof" });
  expect(
    (await req("proof/save", { issueId: mine.issueId, entry }, "sales")).status,
  ).toBe(403);
  await ok("proof/save", { issueId: foreign.issueId, entry });
  expect(
    (await req(`detail?number=${foreign.number}`, undefined, "sales")).status,
  ).toBe(404);
  expect(
    (await ok("board?proof=steps", undefined, "sales")).issues,
  ).toHaveLength(0);
  const ready = await ok("board?proof=steps");
  expect(ready.issues.length).toBeGreaterThan(0);
  expect(
    ready.issues.every(
      (/** @type {any} */ i) => i.hasTestSteps && !i.hasTestProof,
    ),
  ).toBe(true);
  expect(
    Object.values(ready.counts).reduce((a, b) => Number(a) + Number(b), 0),
  ).toBe(ready.total);
  expect((await ok("board?proof=both")).total).toBe(0);
  expect((await req("board?proof=bad")).status).toBe(400);
});
test("same review authority works outside sprint, without proof, and records human Pass and Fail", async () => {
  const i = await ok("create", { title: "No steps needed to test" }, "sales");
  await ok(
    "planning/review",
    { issueId: i.issueId, result: "fail", comment: "The button is missing" },
    "sales",
  );
  expect(
    (await ok(`detail?number=${i.number}`, undefined, "sales")).issue.status,
  ).toBe("need_to_rectify");
  await ok("planning/review", { issueId: i.issueId, result: "pass" }, "sales");
  expect(
    (await ok(`detail?number=${i.number}`, undefined, "sales")).issue.status,
  ).toBe("completed");
  const rows =
    await h.db`select * from issue_sprint_reviews where issue_id=${i.issueId}`;
  expect(rows).toHaveLength(2);
  expect(rows[0].sprint_id).toBeNull();
  const foreign = await ok("create", { title: "Cannot review foreign" });
  expect(
    (
      await req(
        "planning/review",
        { issueId: foreign.issueId, result: "pass" },
        "sales",
      )
    ).status,
  ).toBe(404);
});
test("CLI exact manifest dry run writes nothing, reuses attachments and versions; signed-in media and range", async () => {
  const i = await ok("create", { title: "CLI sample" });
  const picture = join(h.filesDir, "proof.png");
  await Bun.write(
    picture,
    Bun.file(
      new URL(
        "../../../../../docs/guides/site/img/w-issues.png",
        import.meta.url,
      ),
    ),
  );
  const path = join(h.filesDir, "entry.json");
  await Bun.write(
    path,
    JSON.stringify({
      ...entry,
      number: i.number,
      files: [{ path: picture, name: "1 The issue list" }],
    }),
  );
  const args = ["proof", i.key, "--file", path];
  const before = (await h.db`select count(*)::int n from users`)[0].n;
  expect((await runBoard(h.db, parseCommand(args), h.env)).ready).toBe(true);
  expect((await h.db`select count(*)::int n from users`)[0].n).toBe(before);
  expect(
    (
      await h.db`select count(*)::int n from issue_test_proofs where issue_id=${i.issueId}`
    )[0].n,
  ).toBe(0);
  const applied = await runBoard(
    h.db,
    parseCommand([...args, "--apply"]),
    h.env,
  );
  expect(applied.version).toBe(1);
  expect(
    (await runBoard(h.db, parseCommand([...args, "--apply"]), h.env)).changed,
  ).toBe(false);
  let d = await ok(`detail?number=${i.number}`);
  expect(d.proof.files[0].fileName).toBe("1 The issue list");
  expect(d.comments).toHaveLength(1);
  const url = d.proof.files[0].url;
  expect((await h.fetch(url)).status).toBe(401);
  expect(
    (await h.fetch(url, { headers: { cookie: users.sales.cookie } })).status,
  ).toBe(404);
  const range = await h.fetch(url, {
    headers: { cookie: users.admin.cookie, range: "bytes=0-19" },
  });
  expect(range.status).toBe(206);
  expect((await range.arrayBuffer()).byteLength).toBe(20);
  await Bun.write(
    path,
    JSON.stringify({
      ...entry,
      number: i.number,
      summary: "New caption and version",
      files: [{ path: picture, name: "1 Same picture, new caption" }],
    }),
  );
  await runBoard(h.db, parseCommand([...args, "--apply"]), h.env);
  d = await ok(`detail?number=${i.number}`);
  expect(d.proofHistory[0].files[0].fileName).toBe("1 The issue list");
  expect(d.comments).toHaveLength(1);
  expect(d.issue.attachmentCount).toBe(1);
  expect(
    (await req("removeAttachment", { attachmentId: d.proof.files[0]._id }))
      .status,
  ).toBe(403);
  expect(
    (await ok("board?proof=both")).issues.map((/** @type {any} */ r) => r._id),
  ).toContain(i.issueId);
  const s = await ok("planning/saveSprint", { name: "Proof sprint" });
  await ok("planning/assign", { issueId: i.issueId, sprintId: s.sprintId });
  expect((await ok(`sprint?id=${s.sprintId}`)).issues[0].proof.version).toBe(2);
});

test("CLI upload failure leaves no partial instructions and retries through the website store; original list shape works", async () => {
  const i = await ok("create", { title: "Recoverable proof upload" });
  const picture = new URL(
    "../../../../../docs/guides/site/img/w-issues.png",
    import.meta.url,
  ).pathname;
  const file = join(h.filesDir, "list-entry.json");
  await Bun.write(
    file,
    JSON.stringify([
      { ...entry, number: i.number + 1, files: [] },
      {
        ...entry,
        number: i.number,
        files: [{ path: picture, name: "1 Recovered picture" }],
      },
    ]),
  );
  const args = parseCommand(["proof", i.key, "--file", file, "--apply"]);
  await expect(
    runBoard(h.db, args, {
      ...h.env,
      ISSUE_MEDIA_ORIGIN: "http://127.0.0.1:5069",
    }),
  ).rejects.toThrow("could not reach the website");
  let d = await ok(`detail?number=${i.number}`);
  expect(d.proof).toBeNull();
  expect(d.comments).toHaveLength(0);
  expect(d.issue.status).toBe("draft");
  await runBoard(h.db, args, h.env);
  expect((await runBoard(h.db, args, h.env)).changed).toBe(false);
  d = await ok(`detail?number=${i.number}`);
  expect(d.proof.version).toBe(1);
  expect(d.issue.attachmentCount).toBe(1);
  const response = await h.fetch(d.proof.files[0].url, {
    headers: { cookie: users.admin.cookie },
  });
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(
    new Uint8Array(await Bun.file(picture).arrayBuffer()),
  );
});
