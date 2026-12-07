import { afterAll, beforeAll, expect, test } from "bun:test";
import { tx } from "@sunpride/db/client";
import { startHarness } from "./harness.js";
import { install } from "../src/domains/messaging/index.js";
import { ensureRoot, identityHooks } from "../src/domains/org/identity.js";
import { sha256Hex } from "../src/core/util.js";

// Sample identities; real HTTP, native bearer authentication, profile readers
// and PostgreSQL row locks. No physical phone or production request is simulated.
/** @type {import('./harness.js').Harness} */ let h;
/** @type {string} */ let userId;
/** @type {string} */ let profileId;
/** @type {string} */ let sessionId;
/** @type {string} */ let conversationId;
/** @type {Record<string,string>} */ let headers;

beforeAll(async () => {
  h = await startHarness({ installers: [install] });
  h.setHooks(identityHooks(h.env));
  const root = await ensureRoot(h.db);
  const ids = [];
  for (let i = 0; i < 2; i++) {
    const email = `unread-contention-${i}@example.test`;
    const [user] = await h.db`insert into users(email,password_hash)
      values(${email},'unusable') returning id`;
    const [profile] =
      await h.db`insert into profiles(user_id,name,email,role,status,org_unit_id)
      values(${user.id},'SAMPLE unread reader',${email},'sales','active',${root}) returning id`;
    ids.push(String(user.id));
    if (i === 0) {
      userId = user.id;
      profileId = profile.id;
    }
  }
  const [session] =
    await h.db`insert into sessions(user_id,app,token_hash,expires_at)
    values(${userId},'field-android',${sha256Hex(crypto.randomUUID())},now()+interval '1 hour') returning id`;
  sessionId = session.id;
  const access = `spa_${crypto.randomUUID().replaceAll("-", "")}`;
  await h.db`insert into access_tokens(session_id,token_hash,expires_at)
    values(${sessionId},${sha256Hex(access)},now()+interval '1 hour')`;
  headers = { authorization: `Bearer ${access}`, "x-app": "field-android" };
  const [conversation] =
    await h.db`insert into chat_conversations(kind,title,created_by,last_seq)
    values('channel','SAMPLE unread check',${ids[1]},1) returning id`;
  conversationId = conversation.id;
  for (const id of ids)
    await h.db`insert into chat_members(conversation_id,user_id) values(${conversationId},${id})`;
  await h.db`insert into chat_messages(conversation_id,seq,author_user_id,body,client_msg_id)
    values(${conversationId},1,${ids[1]},'SAMPLE message','sample-unread-contention')`;
}, 60000);

afterAll(async () => {
  await h?.close();
});

/** @param {Response} response */
function expectTiming(response) {
  const header = response.headers.get("server-timing");
  expect(header).toMatch(
    /^context;dur=\d+\.\d{2}, policy;dur=\d+\.\d{2}, handler;dur=\d+\.\d{2}, total;dur=\d+\.\d{2}$/,
  );
  return header;
}

for (const mode of ["share", "update"]) {
  test(`unread responds before a busy session ${mode} lock is released`, async () => {
    const stale = new Date(Date.now() - 300_000);
    await h.db`update sessions set last_seen_at=${stale} where id=${sessionId}`;
    let unlock = () => {};
    let locked = () => {};
    const held = new Promise((resolve) => {
      unlock = () => resolve(undefined);
    });
    const ready = new Promise((resolve) => {
      locked = () => resolve(undefined);
    });
    const holder = tx(h.db, async (t) => {
      if (mode === "share")
        await t`select id from sessions where id=${sessionId} for share`;
      else await t`select id from sessions where id=${sessionId} for update`;
      locked();
      await held;
    });
    await Promise.race([ready, holder]);
    const started = performance.now();
    const pending = h
      .fetch("/api/v1/messaging/unread", { headers })
      .then(async (response) => ({
        status: response.status,
        timing: expectTiming(response),
        body: await response.json(),
        ms: performance.now() - started,
      }));
    let early;
    try {
      early = await Promise.race([pending, Bun.sleep(1000).then(() => null)]);
    } finally {
      unlock();
      await holder;
    }
    const result = await pending;
    console.log(
      "UNREAD_SESSION_CONTENTION",
      JSON.stringify({
        mode,
        completedBeforeUnlock: Boolean(early),
        ms: result.ms,
        timing: result.timing,
      }),
    );
    expect(early).not.toBeNull();
    expect(result.status).toBe(200);
    expect(result.body.total).toBe(1);
    expect(result.body.mentions).toBe(0);
    expect(result.body.me.id).toBe(userId);
    expect(result.body.conversations).toEqual([
      { id: conversationId, unread_count: 1, mention_count: 0 },
    ]);
    const [skipped] =
      await h.db`select last_seen_at from sessions where id=${sessionId}`;
    expect(+skipped.last_seen_at).toBe(+stale);
    const retry = await h.fetch("/api/v1/messaging/unread", { headers });
    expect(retry.status).toBe(200);
    expectTiming(retry);
    await retry.text();
    const [updated] =
      await h.db`select last_seen_at from sessions where id=${sessionId}`;
    expect(+updated.last_seen_at).toBeGreaterThan(+stale);
  });
}

test("unread timing preserves authentication refusals and excludes unrelated routes", async () => {
  const anonymous = await h.fetch("/api/v1/messaging/unread");
  expect(anonymous.status).toBe(401);
  expectTiming(anonymous);
  await anonymous.text();
  for (const kind of ["session", "user", "profile"]) {
    if (kind === "session")
      await h.db`update sessions set revoked_at=now(),last_seen_at=null where id=${sessionId}`;
    if (kind === "user")
      await h.db`update users set disabled_at=now() where id=${userId}`;
    if (kind === "profile")
      await h.db`update profiles set status='disabled' where id=${profileId}`;
    try {
      const response = await h.fetch("/api/v1/messaging/unread", { headers });
      // Messaging's existing gate treats an unavailable actor as signed out.
      expect(response.status).toBe(401);
      expectTiming(response);
      const body = await response.json();
      expect(body.total).toBeUndefined();
      expect(body.conversations).toBeUndefined();
    } finally {
      if (kind === "session")
        await h.db`update sessions set revoked_at=null where id=${sessionId}`;
      if (kind === "user")
        await h.db`update users set disabled_at=null where id=${userId}`;
      if (kind === "profile")
        await h.db`update profiles set status='active' where id=${profileId}`;
    }
  }
  const health = await h.fetch("/healthz");
  expect(health.status).toBe(200);
  expect(health.headers.has("server-timing")).toBe(false);
  await health.text();
});
