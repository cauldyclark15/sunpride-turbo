import { afterAll, beforeAll, expect, test } from "bun:test";
import { startHarness } from "../../../test/harness.js";
import { install } from "./index.js";
import { randomToken, sha256Hex } from "../../core/util.js";
import { addDays, burnup } from "./planning.js";

/** @type {import('../../../test/harness.js').Harness} */ let h;
/** @type {Record<string,{id:string,cookie:string,userId:string}>} */ const users =
  {};
beforeAll(async () => {
  h = await startHarness({ installers: [install], listen: true });
  h.setHooks({
    loadProfile: async (db, userId) => {
      const [p] = await db`select * from profiles where user_id=${userId}`;
      return p
        ? {
            id: p.id,
            userId: p.user_id,
            name: p.name,
            role: p.role,
            status: p.status,
            orgUnitId: p.org_unit_id,
          }
        : null;
    },
  });
  for (const role of ["admin", "sales", "viewer"]) {
    const email = `${role}@sprints.example.test`;
    const [u] =
      await h.db`insert into users(email,password_hash) values(${email},'fixture-only') returning id`;
    const [p] =
      await h.db`insert into profiles(user_id,name,email,role,status) values(${u.id},${role},${email},${role},'active') returning id`;
    const token = randomToken("sps_");
    await h.db`insert into sessions(user_id,token_hash,app,expires_at) values(${u.id},${sha256Hex(token)},'web',now()+interval '1 hour')`;
    users[role] = { id: p.id, userId: u.id, cookie: `sp_session=${token}` };
  }
});
afterAll(async () => {
  await h?.close();
});
/** @param {string} path @param {any} [body] @param {string|null} [role] @param {string} [key] */
async function request(path, body, role = "admin", key) {
  const response = await h.fetch(`/api/v1/issues/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      ...(role ? { cookie: users[role].cookie } : {}),
      "content-type": "application/json",
      ...(key ? { "idempotency-key": key } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return {
    status: response.status,
    body: /** @type {any} */ (await response.json()),
  };
}
/** @param {string} path @param {any} [body] @param {string} [role] */
async function ok(path, body, role = "admin") {
  const r = await request(path, body, role);
  expect(r.status).toBe(200);
  return r.body;
}
/** @param {any} [extra] @param {string} [role] */
const issue = (extra = {}, role = "admin") =>
  ok("create", { title: "Sprint sample", ...extra }, role);
/** @param {any} [extra] */
const sprint = (extra = {}) =>
  ok("planning/saveSprint", { startDate: "2027-02-01", ...extra });
const wave1 = "03880000-0000-4000-8000-000000000001";

test("seeds exact wave catalogue and three-week Sprint 1 without requiring issue metadata", async () => {
  const p = await ok("planning");
  expect(p.waves.map((/** @type {any} */ w) => w.name)).toEqual([
    "Wave 0",
    "Wave 1",
    "Wave 2",
  ]);
  expect(p.features).toHaveLength(73);
  expect(p.sprints[0]).toMatchObject({
    name: "Sprint 1",
    startDate: "2026-12-21",
    endDate: "2027-01-10",
  });
  const i = await issue();
  const d = await ok(`detail?number=${i.number}`);
  expect(d.issue.sprintId).toBeUndefined();
  expect(d.issue.waveId).toBeUndefined();
  expect(d.issue.status).toBe("draft");
});
test("sprints have editable dates and goals and sensible defaults; waves can be added", async () => {
  const s = await sprint({ name: "Planning", goal: "Close cash" });
  let d = await ok(`sprint?id=${s.sprintId}`);
  expect(d.sprint.endDate).toBe("2027-02-21");
  await ok("planning/saveSprint", {
    sprintId: s.sprintId,
    endDate: "2027-02-28",
    goal: "Four weeks",
  });
  d = await ok(`sprint?id=${s.sprintId}`);
  expect(d.sprint.goal).toBe("Four weeks");
  expect(d.sprint.name).toBe("Planning");
  expect(
    (await request("planning/saveSprint", { startDate: "2027-02-30" })).status,
  ).toBe(400);
  expect(
    (
      await request("planning/saveSprint", {
        startDate: "2027-02-10",
        endDate: "2027-02-01",
      })
    ).status,
  ).toBe(400);
  const w = await ok("planning/saveWave", {
    name: "Wave 3",
    goal: "Next channels",
  });
  expect(w.waveId).toBeTruthy();
});
test("sprint scope is separate, optional, editable and preserved by older callers", async () => {
  const description =
    "Selling and collections.\nRemittance, stock out and audit come later.";
  const s = await sprint({ goal: "Route sales", description });
  const detail = await ok(`sprint?id=${s.sprintId}`);
  expect(detail.sprint).toMatchObject({ goal: "Route sales", description });
  await ok("planning/saveSprint", {
    sprintId: s.sprintId,
    goal: "Updated goal",
  });
  const p = await ok("planning");
  expect(
    p.sprints.find((/** @type {any} */ row) => row.id === s.sprintId),
  ).toMatchObject({ goal: "Updated goal", description });
  await ok("planning/saveSprint", {
    sprintId: s.sprintId,
    description: "Updated scope",
  });
  expect((await ok(`sprint?id=${s.sprintId}`)).sprint.description).toBe(
    "Updated scope",
  );
  await ok("planning/saveSprint", { sprintId: s.sprintId, description: "" });
  expect((await ok(`sprint?id=${s.sprintId}`)).sprint.description).toBe("");
  expect(
    (await ok(`sprint?id=${(await sprint()).sprintId}`)).sprint.description,
  ).toBe("");
});

test("assign, remove and re-add retain history without changing status or requiring metadata", async () => {
  const s = await sprint();
  const i = await issue({ status: "for_retest" });
  await ok("planning/assign", {
    issueId: i.issueId,
    sprintId: s.sprintId,
    waveId: wave1,
  });
  let d = await ok(`detail?number=${i.number}`);
  expect(d.issue.status).toBe("for_retest");
  expect(d.issue.sprintId).toBe(s.sprintId);
  await ok("update", { issueId: i.issueId, title: "Still in sprint" });
  expect((await ok(`detail?number=${i.number}`)).issue.waveId).toBe(wave1);
  await ok("planning/assign", { issueId: i.issueId, sprintId: null });
  expect((await ok(`sprint?id=${s.sprintId}`)).issues[0].outcome).toBe(
    "removed",
  );
  await ok("planning/assign", { issueId: i.issueId, sprintId: s.sprintId });
  d = await ok(`sprint?id=${s.sprintId}`);
  expect(d.issues).toHaveLength(1);
  expect(d.issues[0].outcome).toBe("active");
  const created = await issue({ sprintId: s.sprintId, waveId: wave1 });
  expect((await ok(`detail?number=${created.number}`)).issue.sprintId).toBe(
    s.sprintId,
  );
});
test("review Pass/Fail keeps notes and proof and moves through the original statuses; replay is one check", async () => {
  const s = await sprint();
  const i = await issue({}, "sales");
  await ok("planning/assign", { issueId: i.issueId, sprintId: s.sprintId });
  const bytes = new Uint8Array(
    await Bun.file(
      new URL(
        "../../../../../docs/guides/site/img/w-issues.png",
        import.meta.url,
      ),
    ).arrayBuffer(),
  );
  const claim = await ok(
    "uploads/claim",
    {
      mime: "image/png",
      size: bytes.length,
      sha256: sha256Hex(bytes),
      ownerId: i.issueId,
    },
    "sales",
  );
  expect(
    (
      await h.fetch(claim.uploadUrl, {
        method: "PUT",
        headers: {
          authorization: `Bearer ${claim.uploadToken}`,
          "content-type": "image/png",
        },
        body: bytes,
      })
    ).status,
  ).toBe(200);
  const b = {
    issueId: i.issueId,
    sprintId: s.sprintId,
    result: "fail",
    comment: "Cash total differs — lane sample",
    uploads: [{ storageId: claim.uploadId, fileName: "sample-screenshot.png" }],
  };
  const key = crypto.randomUUID();
  const r = await request("planning/review", b, "sales", key);
  expect(r.status).toBe(200);
  expect(await request("planning/review", b, "sales", key)).toEqual(r);
  let d = await ok(`sprint?id=${s.sprintId}`);
  expect(d.issues[0].status).toBe("need_to_rectify");
  expect(d.issues[0].reviews).toHaveLength(1);
  expect(d.issues[0].reviews[0].comment).toContain("Cash total differs");
  const proof = d.issues[0].reviews[0].attachments[0];
  expect(proof.kind).toBe("image");
  expect((await h.fetch(proof.url)).status).toBe(401);
  const content = await h.fetch(proof.url, {
    headers: { cookie: users.sales.cookie },
  });
  expect(content.status).toBe(200);
  expect(new Uint8Array(await content.arrayBuffer())).toEqual(bytes);
  await ok(
    "planning/review",
    { issueId: i.issueId, sprintId: s.sprintId, result: "pass" },
    "sales",
  );
  d = await ok(`sprint?id=${s.sprintId}`);
  expect(d.issues[0].status).toBe("completed");
  expect(d.issues[0].reviews[0].result).toBe("pass");
  expect(d.issues[0].reviews).toHaveLength(2);
  const detail = await ok(`detail?number=${i.number}`);
  expect(detail.comments).toHaveLength(2);
  const returned = detail.history.find(
    (/** @type {any} */ e) => e.to === "Needs fix",
  );
  expect(returned).toMatchObject({
    actorName: "sales",
    note: expect.stringContaining("Cash total differs"),
  });
  expect(returned.attachments).toEqual([proof]);
  await ok("deleteComment", { commentId: r.body.commentId }, "sales");
  const removed = (await ok(`detail?number=${i.number}`)).history.find(
    (/** @type {any} */ e) => e.to === "Needs fix",
  );
  expect(removed.note).toBe("Review note removed");
  expect(removed.attachments).toEqual([]);
  expect(
    detail.activity.some(
      (/** @type {any} */ a) => a.toStatus === "need_to_rectify",
    ),
  ).toBe(true);
});
test("video proof and multiline steps are retained; only explicit review choices change status", async () => {
  const s = await sprint();
  const i = await issue({}, "sales");
  await ok("move", { issueId: i.issueId, status: "for_retest" });
  await ok("planning/assign", { issueId: i.issueId, sprintId: s.sprintId });
  // Transport fixture only; browser proof uses an actual recorded WebM.
  const bytes = new TextEncoder().encode("sample recording transport bytes");
  const claim = await ok(
    "uploads/claim",
    {
      mime: "video/webm",
      size: bytes.length,
      sha256: sha256Hex(bytes),
      ownerId: i.issueId,
    },
    "sales",
  );
  expect(
    (
      await h.fetch(claim.uploadUrl, {
        method: "PUT",
        headers: {
          authorization: `Bearer ${claim.uploadToken}`,
          "content-type": "video/webm",
        },
        body: bytes,
      })
    ).status,
  ).toBe(200);
  // Merely reading the sprint or uploading proof must not approve the issue.
  expect((await ok(`sprint?id=${s.sprintId}`)).issues[0].status).toBe(
    "for_retest",
  );
  expect((await ok(`sprint?id=${s.sprintId}`)).issues[0].reviews).toHaveLength(
    0,
  );
  const steps = "1. Open Orders\n2. Save an order\n3. The saved order appears.";
  await ok(
    "planning/review",
    {
      issueId: i.issueId,
      sprintId: s.sprintId,
      result: "pass",
      comment: steps,
      uploads: [
        { storageId: claim.uploadId, fileName: "sample-recording.webm" },
      ],
    },
    "sales",
  );
  const d = await ok(`sprint?id=${s.sprintId}`);
  expect(d.issues[0].status).toBe("completed");
  expect(d.issues[0].reviews[0].comment).toContain(steps);
  const proof = d.issues[0].reviews[0].attachments[0];
  expect(proof).toMatchObject({
    kind: "video",
    fileType: "video/webm",
    fileName: "sample-recording.webm",
  });
  expect((await h.fetch(proof.url)).status).toBe(401);
  const response = await h.fetch(proof.url, {
    headers: { cookie: users.sales.cookie },
  });
  expect(response.status).toBe(200);
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
  const savedHistory = (await ok(`detail?number=${i.number}`)).history;
  expect(
    savedHistory.find((/** @type {any} */ e) => e.to === "Done"),
  ).toMatchObject({
    note: expect.stringContaining(steps),
    attachments: [proof],
  });
  await ok("planning/review", {
    issueId: i.issueId,
    sprintId: s.sprintId,
    result: "fail",
    comment: "1. Try again\n2. The issue persists.",
  });
  await ok("move", { issueId: i.issueId, status: "dev_work_ongoing" });
  await ok("move", { issueId: i.issueId, status: "for_retest" });
  const activity = (await ok(`detail?number=${i.number}`)).activity
    .filter((/** @type {any} */ event) => event.kind === "status_changed")
    .reverse();
  expect(
    activity.map((/** @type {any} */ event) => [
      event.fromStatus,
      event.toStatus,
      event.actorName,
    ]),
  ).toEqual([
    ["draft", "for_retest", "admin"],
    ["for_retest", "completed", "sales"],
    ["completed", "need_to_rectify", "admin"],
    ["need_to_rectify", "dev_work_ongoing", "admin"],
    ["dev_work_ongoing", "for_retest", "admin"],
  ]);
  expect(
    activity.every(
      (/** @type {any} */ event) =>
        Number.isFinite(event.createdAt) && event.createdAt > 0,
    ),
  ).toBe(true);
});

test("a refused proof or non-member review rolls back the note and status", async () => {
  const s = await sprint();
  const i = await issue();
  expect(
    (
      await request("planning/review", {
        issueId: i.issueId,
        sprintId: s.sprintId,
        result: "pass",
      })
    ).status,
  ).toBe(400);
  await ok("planning/assign", { issueId: i.issueId, sprintId: s.sprintId });
  const claim = await ok(
    "uploads/claim",
    { mime: "image/png", size: 2, sha256: sha256Hex("xx"), ownerId: i.issueId },
    "viewer",
  );
  const r = await request("planning/review", {
    issueId: i.issueId,
    sprintId: s.sprintId,
    result: "fail",
    uploads: [{ storageId: claim.uploadId, fileName: "not-yours.png" }],
  });
  expect(r.status).toBe(403);
  const d = await ok(`detail?number=${i.number}`);
  expect(d.issue.status).toBe("draft");
  expect(d.comments).toHaveLength(0);
});
test("sales keeps reporter-only visibility across planning, reviews, burn-up and proof", async () => {
  const s = await sprint();
  const own = await issue({}, "sales");
  const foreign = await issue();
  for (const i of [own, foreign])
    await ok("planning/assign", {
      issueId: i.issueId,
      sprintId: s.sprintId,
      waveId: wave1,
    });
  await ok("planning/review", {
    issueId: foreign.issueId,
    sprintId: s.sprintId,
    result: "fail",
    comment: "Office-private note",
  });
  const p = await ok("planning", undefined, "sales");
  expect(
    p.issues.every((/** @type {any} */ i) => i.reporterId === users.sales.id),
  ).toBe(true);
  expect(
    p.memberships.some(
      (/** @type {any} */ m) => m.issue_id === foreign.issueId,
    ),
  ).toBe(false);
  const d = await ok(`sprint?id=${s.sprintId}`, undefined, "sales");
  expect(d.issues.map((/** @type {any} */ i) => i.number)).toEqual([
    own.number,
  ]);
  expect(JSON.stringify(d)).not.toContain("Office-private note");
  expect(
    (
      await request(
        "planning/review",
        { issueId: foreign.issueId, sprintId: s.sprintId, result: "pass" },
        "sales",
      )
    ).status,
  ).toBe(404);
  for (const path of [
    "planning/saveSprint",
    "planning/saveWave",
    "planning/assign",
    "planning/closeSprint",
  ])
    expect(
      (
        await request(
          path,
          { issueId: own.issueId, sprintId: s.sprintId },
          "sales",
        )
      ).status,
    ).toBe(403);
  expect(
    (
      await request(
        "move",
        { issueId: own.issueId, status: "completed" },
        "sales",
      )
    ).status,
  ).toBe(403);
  expect((await request("planning", undefined, null)).status).toBe(401);
});
test("finish to next sprint is atomic and replay-safe; completed and rolled-over history stays frozen", async () => {
  const s = await sprint({ startDate: "2027-03-01", name: "Close March" });
  const done = await issue({ status: "completed" });
  const left = await issue({ status: "ongoing_test" });
  for (const i of [done, left])
    await ok("planning/assign", { issueId: i.issueId, sprintId: s.sprintId });
  expect(
    (
      await request("planning/closeSprint", {
        sprintId: s.sprintId,
        destinationId: crypto.randomUUID(),
      })
    ).status,
  ).toBe(404);
  expect((await ok(`sprint?id=${s.sprintId}`)).sprint.closedAt).toBeNull();
  const result = await ok("planning/closeSprint", {
    sprintId: s.sprintId,
    destination: "next",
  });
  expect(result.destinationId).toBeTruthy();
  let d = await ok(`sprint?id=${s.sprintId}`);
  expect(
    d.issues.find((/** @type {any} */ i) => i.number === done.number).outcome,
  ).toBe("finished");
  expect(
    d.issues.find((/** @type {any} */ i) => i.number === left.number).outcome,
  ).toBe("rolled_over");
  expect((await ok(`detail?number=${left.number}`)).issue.sprintId).toBe(
    result.destinationId,
  );
  expect(
    (await ok(`detail?number=${done.number}`)).issue.sprintId,
  ).toBeUndefined();
  await ok("move", { issueId: left.issueId, status: "completed" });
  d = await ok(`sprint?id=${s.sprintId}`);
  expect(
    d.issues.find((/** @type {any} */ i) => i.number === left.number)
      .exitStatus,
  ).toBe("ongoing_test");
  expect(
    (
      await ok("planning/closeSprint", {
        sprintId: s.sprintId,
        destination: "next",
      })
    ).changed,
  ).toBe(false);
  expect(
    (
      await request("planning/assign", {
        issueId: left.issueId,
        sprintId: s.sprintId,
      })
    ).status,
  ).toBe(400);
});
test("finish to backlog keeps original open statuses and shows every issue beyond the legacy display cap", async () => {
  const s = await sprint();
  const i = await issue({ status: "need_to_rectify" });
  await ok("planning/assign", { issueId: i.issueId, sprintId: s.sprintId });
  await ok("planning/closeSprint", {
    sprintId: s.sprintId,
    destination: "backlog",
  });
  const d = await ok(`detail?number=${i.number}`);
  expect(d.issue.status).toBe("need_to_rectify");
  expect(d.issue.sprintId).toBeUndefined();
  await h.db`insert into issues(number,title,area,priority,status,sort_order,archived,search_text,comment_count,attachment_count) select 100000+n,'Planning bound '||n,'Issues','medium','draft',n*1024,false,'planning bound '||n,0,0 from generate_series(1,510) n`;
  const p = await ok("planning");
  expect(
    p.issues.filter((/** @type {any} */ i) =>
      i.title.startsWith("Planning bound "),
    ),
  ).toHaveLength(510);
});
test("filtered board placement resolves hidden neighbors while legacy stale-anchor checks remain strict", async () => {
  const hidden = await issue({
    status: "ongoing_test",
    title: "Hidden from sprint filter",
  });
  const target = await issue({
    status: "ongoing_test",
    title: "Visible sprint target",
  });
  const moving = await issue({
    status: "for_retest",
    title: "Visible sprint card",
  });
  const input = {
    issueId: moving.issueId,
    status: "ongoing_test",
    afterId: target.issueId,
  };
  expect((await request("move", input)).status).toBe(409);
  expect(
    (await request("move", { ...input, relativePlacement: true })).status,
  ).toBe(200);
  const rows = (await ok("board?status=ongoing_test")).issues.sort(
    (/** @type {any} */ a, /** @type {any} */ b) => a.order - b.order,
  );
  const index = (/** @type {number} */ number) =>
    rows.findIndex((/** @type {any} */ i) => i.number === number);
  expect(index(hidden.number)).toBeLessThan(index(moving.number));
  expect(index(moving.number)).toBeLessThan(index(target.number));
  expect(
    (
      await request("move", {
        ...input,
        relativePlacement: true,
        afterId: crypto.randomUUID(),
      })
    ).status,
  ).toBe(409);
});

test("burn-up counts unique completions, reopening, scope removal and frozen closure without inventing older history", () => {
  const s = { start: "2026-12-21", end: "2026-12-24", closed_at: null };
  const members = [
    {
      issue_id: "a",
      joined_at: "2026-12-21T02:00:00Z",
      entry_status: "draft",
      left_at: null,
      outcome: "active",
    },
  ];
  const events = [
    {
      issue_id: "a",
      created_at: "2026-12-21T03:00:00Z",
      to_status: "completed",
    },
    {
      issue_id: "a",
      created_at: "2026-12-22T03:00:00Z",
      to_status: "need_to_rectify",
    },
    {
      issue_id: "a",
      created_at: "2026-12-23T03:00:00Z",
      to_status: "completed",
    },
  ];
  expect(burnup(s, members, events, "2026-12-24").map((p) => p.done)).toEqual([
    1, 0, 1, 1,
  ]);
  expect(
    burnup(
      s,
      [{ ...members[0], left_at: "2026-12-22T02:00:00Z", outcome: "removed" }],
      events,
      "2026-12-24",
    ).map((p) => p.total),
  ).toEqual([1, 0, 0, 0]);
  expect(addDays("2026-12-21", 20)).toBe("2027-01-10");
});

test("issue history separates moves, counts real returns and unique sprints, and keeps named transfers", async () => {
  const a = await sprint({ name: "History Sprint 1" });
  const b = await sprint({ name: "History Sprint 2" });
  const i = await issue();
  await ok("planning/assign", { issueId: i.issueId, sprintId: a.sprintId });
  await ok("planning/assign", { issueId: i.issueId, sprintId: null });
  await ok("planning/assign", { issueId: i.issueId, sprintId: a.sprintId });
  await ok("move", { issueId: i.issueId, status: "for_retest" });
  await ok("planning/review", {
    issueId: i.issueId,
    sprintId: a.sprintId,
    result: "fail",
    comment: "The total is still wrong",
  });
  // Another failed check without a move is not another return for fixing.
  await ok("planning/review", {
    issueId: i.issueId,
    sprintId: a.sprintId,
    result: "fail",
    comment: "Same outstanding problem",
  });
  await ok("move", { issueId: i.issueId, status: "dev_work_ongoing" });
  await ok("move", { issueId: i.issueId, status: "for_retest" });
  await ok("agent/update", {
    issueId: i.issueId,
    status: "need_to_rectify",
    comment: "Try saving twice",
  });
  await ok("addComment", { issueId: i.issueId, body: "Unrelated discussion" });
  await ok("update", { issueId: i.issueId, title: "Small edit" });
  await ok("planning/assign", { issueId: i.issueId, sprintId: b.sprintId });
  const d = await ok(`detail?number=${i.number}`);
  expect(d.issue.historySummary).toEqual({ returnedForFix: 2, sprints: 2 });
  const moves = d.history.filter((/** @type {any} */ e) => e.kind === "sprint");
  expect(moves.map((/** @type {any} */ e) => [e.from, e.to])).toEqual([
    ["Backlog", "History Sprint 1"],
    ["History Sprint 1", "Backlog"],
    ["Backlog", "History Sprint 1"],
    ["History Sprint 1", "History Sprint 2"],
  ]);
  expect(
    moves.every(
      (/** @type {any} */ e) => e.actorName === "admin" && e.createdAt > 0,
    ),
  ).toBe(true);
  const returns = d.history.filter(
    (/** @type {any} */ e) => e.to === "Needs fix",
  );
  expect(returns.map((/** @type {any} */ e) => e.note)).toEqual([
    expect.stringContaining("The total is still wrong"),
    "Try saving twice",
  ]);
  expect(JSON.stringify(d.history)).not.toContain("Unrelated discussion");
  expect(JSON.stringify(d.history)).not.toContain("Same outstanding problem");
  expect(d.activity.some((/** @type {any} */ e) => e.kind === "updated")).toBe(
    true,
  );
  for (const p of [await ok("planning"), await ok(`sprint?id=${b.sprintId}`)]) {
    expect(
      p.issues.find((/** @type {any} */ r) => r._id === i.issueId)
        .historySummary,
    ).toEqual(d.issue.historySummary);
  }
  // Future renaming cannot replace the names captured by a new move.
  await ok("planning/saveSprint", {
    sprintId: a.sprintId,
    name: "Renamed sprint",
  });
  expect(
    (await ok(`detail?number=${i.number}`)).history.filter(
      (/** @type {any} */ e) => e.kind === "sprint",
    ),
  ).toEqual(moves);
});

test("legacy sprint membership and generic activity recover joins, removals and rollover without inventing actors", async () => {
  const a = await sprint({ name: "Legacy Sprint 1" });
  const b = await sprint({ name: "Legacy Sprint 2" });
  const i = await issue({ status: "need_to_rectify" });
  // Retained pre-feature rows, including the initial migration's un-attributed membership.
  await h.db`insert into issue_sprint_items(sprint_id,issue_id,entry_status,joined_at,left_at,exit_status,outcome,destination_id)
    values(${a.sprintId},${i.issueId},'draft','2026-12-01T01:00:00Z','2026-12-02T01:00:00Z','for_retest','rolled_over',${b.sprintId})`;
  await h.db`insert into issue_sprint_items(sprint_id,issue_id,entry_status,joined_at,left_at,exit_status,outcome)
    values(${b.sprintId},${i.issueId},'for_retest','2026-12-02T01:00:00Z','2026-12-03T01:00:00Z','for_retest','removed')`;
  await h.db`insert into issue_activity(issue_id,actor_id,kind,note,created_at)
    values(${i.issueId},${users.admin.id},'updated','Rolled over from Legacy Sprint 1 to the next sprint','2026-12-02T01:00:00Z'),
    (${i.issueId},${users.admin.id},'updated','Moved to the backlog','2026-12-03T01:00:00Z')`;
  const d = await ok(`detail?number=${i.number}`);
  expect(d.issue.historySummary).toEqual({ returnedForFix: 0, sprints: 2 });
  expect(
    d.history.map((/** @type {any} */ e) => [e.from, e.to, e.actorName]),
  ).toEqual([
    ["Not recorded", "Legacy Sprint 1", "Not recorded"],
    ["Legacy Sprint 1", "Legacy Sprint 2", "admin"],
    ["Legacy Sprint 2", "Backlog", "admin"],
  ]);
  expect(d.history[1].note).toBe("Carried over");
  const fresh = await issue({ status: "need_to_rectify" });
  const empty = await ok(`detail?number=${fresh.number}`);
  expect(empty.history).toEqual([]);
  expect(empty.issue.historySummary).toEqual({ returnedForFix: 0, sprints: 0 });
});

test("history orders sub-millisecond moves and refuses nearby or ambiguous comments", async () => {
  const i = await issue();
  const first = "ffffffff-ffff-4fff-8fff-ffffffffffff";
  const second = "00000000-0000-4000-8000-000000000001";
  await h.db`insert into issue_activity(id,issue_id,actor_id,kind,from_status,to_status,created_at)
    values(${first},${i.issueId},${users.admin.id},'status_changed','for_retest','need_to_rectify','2026-12-01T01:00:00.000100Z'),
    (${second},${i.issueId},${users.admin.id},'status_changed','need_to_rectify','dev_work_ongoing','2026-12-01T01:00:00.000200Z')`;
  await h.db`insert into issue_comments(issue_id,author_id,body,created_at)
    values(${i.issueId},${users.admin.id},'Nearby is not a reason','2026-12-01T01:00:00.000300Z')`;
  let d = await ok(`detail?number=${i.number}`);
  expect(d.history.map((/** @type {any} */ e) => e._id)).toEqual([
    first,
    second,
  ]);
  expect(d.history.every((/** @type {any} */ e) => !e.note)).toBe(true);
  await h.db`insert into issue_comments(issue_id,author_id,body,created_at)
    values(${i.issueId},${users.admin.id},'Ambiguous A','2026-12-01T01:00:00.000100Z'),
    (${i.issueId},${users.admin.id},'Ambiguous B','2026-12-01T01:00:00.000100Z')`;
  d = await ok(`detail?number=${i.number}`);
  expect(d.history[0].note).toBeUndefined();
  expect(
    (await request(`detail?number=${i.number}`, undefined, "sales")).status,
  ).toBe(404);
});

test("named sprint closure keeps one carryover and a finished-sprint move", async () => {
  const a = await sprint({ name: "Closing sprint" });
  const b = await sprint({ name: "Following sprint" });
  const open = await issue();
  const done = await issue({ status: "completed" });
  for (const i of [open, done])
    await ok("planning/assign", { issueId: i.issueId, sprintId: a.sprintId });
  await ok("planning/closeSprint", {
    sprintId: a.sprintId,
    destinationId: b.sprintId,
  });
  const d = await ok(`detail?number=${open.number}`);
  expect(d.history).toHaveLength(2);
  expect(d.history[1]).toMatchObject({
    kind: "sprint",
    from: "Closing sprint",
    to: "Following sprint",
    note: "Carried over",
    actorName: "admin",
  });
  const finished = await ok(`detail?number=${done.number}`);
  expect(finished.history[1]).toMatchObject({
    from: "Closing sprint",
    to: "Sprint finished",
    actorName: "admin",
  });
  expect(finished.issue.historySummary).toEqual({
    returnedForFix: 0,
    sprints: 1,
  });
});
