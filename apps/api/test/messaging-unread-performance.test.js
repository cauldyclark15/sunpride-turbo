import { afterAll, beforeAll, expect, test } from "bun:test";
import { startHarness } from "./harness.js";
import { install } from "../src/domains/messaging/index.js";
import { unreadCounts } from "../src/domains/messaging/model.js";
import { ensureRoot, identityHooks } from "../src/domains/org/identity.js";
import { sha256Hex } from "../src/core/util.js";

/** @type {Awaited<ReturnType<typeof startHarness>>} */ let h;
/** @type {{ id: string, access: string }[]} */ const people = [];

/** Native bearer through the real HTTP/auth/profile path, without a phone.
 * @param {number} who @param {string} path @param {string} [method] @param {any} [body] */
async function request(who, path, method = "GET", body = undefined) {
  const res = await h.fetch(`/api/v1/messaging${path}`, {
    method,
    headers: {
      authorization: `Bearer ${people[who].access}`,
      "x-app": "field-android",
      "content-type": "application/json",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: await res.json() };
}

/** @param {string} title @param {boolean} [joined] */
async function conversation(title, joined = true) {
  const [c] = await h.db`insert into chat_conversations(kind,title,created_by)
    values('channel',${title},${people[1].id}) returning id`;
  await h.db`insert into chat_members(conversation_id,user_id,role)
    values(${c.id},${people[1].id},'owner')`;
  if (joined)
    await h.db`insert into chat_members(conversation_id,user_id) values(${c.id},${people[0].id})`;
  return String(c.id);
}

/** Explain the exact production statement, not a separately maintained query.
 * @param {string|null} [conv] */
async function planFor(conv = null) {
  /** @type {any[]} */ const plans = [];
  const db = new Proxy(h.db, {
    apply(target, self, args) {
      const [parts, ...params] = args;
      if (!Array.isArray(parts) || !("raw" in parts))
        return Reflect.apply(target, self, args);
      const sql = parts.reduce((q, s, i) => q + (i ? `$${i}` : "") + s, "");
      return target
        .unsafe(`explain (analyze,buffers,format json) ${sql}`, params)
        .then((rows) => {
          plans.push(rows[0]["QUERY PLAN"][0]);
          return [];
        });
    },
    get(target, key) {
      const value = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  await unreadCounts(db, people[0].id, conv);
  expect(plans).toHaveLength(1);
  return plans[0];
}

/** @param {any} plan @returns {any[]} */
function nodes(plan) {
  return [plan, ...(plan.Plans ?? []).flatMap(nodes)];
}

beforeAll(async () => {
  h = await startHarness({ installers: [install] });
  h.setHooks(identityHooks(h.env));
  const root = await ensureRoot(h.db);
  for (let i = 0; i < 2; i++) {
    const email = `unread${i}@example.test`;
    const [u] = await h.db`insert into users(email,password_hash)
      values(${email},'unusable') returning id`;
    await h.db`insert into profiles(user_id,name,email,role,status,org_unit_id)
      values(${u.id},${`Reader ${i}`},${email},'sales','active',${root})`;
    const [s] =
      await h.db`insert into sessions(user_id,app,token_hash,expires_at)
      values(${u.id},'field-android',${sha256Hex(crypto.randomUUID())},now()+interval '1 hour') returning id`;
    const access = `spa_${crypto.randomUUID().replaceAll("-", "")}`;
    await h.db`insert into access_tokens(session_id,token_hash,expires_at)
      values(${s.id},${sha256Hex(access)},now()+interval '15 minutes')`;
    people.push({ id: u.id, access });
  }
}, 60000);
afterAll(async () => {
  await h?.close();
});

test("unread keeps exact counts, threads, mentions and current membership", async () => {
  const conv = await conversation("Counts");
  const empty = await conversation("Empty");
  const hidden = await conversation("Not a member", false);
  const left = await conversation("Left");
  await h.db`update chat_members set left_at=now() where conversation_id=${left} and user_id=${people[0].id}`;
  for (const id of [conv, hidden, left]) {
    await h.db`insert into chat_messages(conversation_id,seq,author_user_id,body,client_msg_id,deleted_at)
      select ${id},g,case when g=5 then ${people[0].id}::uuid else ${people[1].id}::uuid end,
        case when g in (4,8) then '<!channel>' else 'Fixture message' end,
        ${id}||':'||g,case when g=6 then now() else null end from generate_series(1,8) g`;
    await h.db`update chat_conversations set last_seq=8 where id=${id}`;
  }
  const messages =
    await h.db`select id,seq from chat_messages where conversation_id=${conv} order by seq`;
  // A reply is unread too; duplicate explicit mentions and channel+user count once.
  await h.db`update chat_messages set parent_message_id=${messages[1].id} where id=${messages[6].id}`;
  for (const seq of [1, 3, 3, 5, 6, 7, 8])
    await h.db`insert into chat_mentions(message_id,kind,user_id)
      values(${messages[seq - 1].id},'user',${people[0].id})`;
  expect(
    (await request(0, `/conversations/${conv}/read`, "POST", { seq: 1 }))
      .status,
  ).toBe(200);
  const summary = await request(0, "/unread");
  expect(summary.status).toBe(200);
  expect(summary.body.me).toEqual({
    id: people[0].id,
    display_name: "Reader 0",
  });
  expect(summary.body.total).toBe(5);
  expect(summary.body.mentions).toBe(4);
  expect(summary.body.conversations).toHaveLength(2);
  expect(summary.body.conversations).toContainEqual({
    id: conv,
    unread_count: 5,
    mention_count: 4,
  });
  expect(summary.body.conversations).toContainEqual({
    id: empty,
    unread_count: 0,
    mention_count: 0,
  });
  for (const id of [hidden, left])
    expect(await unreadCounts(h.db, people[0].id, id)).toEqual([]);
  const detail = await request(0, `/conversations/${conv}`);
  expect(detail.status).toBe(200);
  expect(detail.body.unread_count).toBe(5);
  expect(detail.body.mention_count).toBe(4);
  expect(
    (
      await request(1, `/messages/${messages[1].id}`, "PATCH", {
        body: `Hello <@user:${people[0].id}>`,
      })
    ).status,
  ).toBe(200);
  expect(
    (await request(1, `/messages/${messages[2].id}`, "DELETE")).status,
  ).toBe(200);
  const edited = await request(0, "/unread");
  expect(edited.body.total).toBe(4);
  expect(edited.body.mentions).toBe(4);
  expect(
    (await request(0, `/conversations/${conv}/read`, "POST", { seq: 99 }))
      .status,
  ).toBe(200);
  expect(
    (await request(0, `/conversations/${conv}/read`, "POST", { seq: 0 }))
      .status,
  ).toBe(200);
  expect((await request(0, "/unread")).body.total).toBe(0);
  await h.db`update chat_members set left_at=now() where conversation_id=${conv} and user_id=${people[0].id}`;
  expect((await request(0, "/unread")).body.conversations).toEqual([
    { id: empty, unread_count: 0, mention_count: 0 },
  ]);
});

test("unread seeks only the unread suffix, not read or unrelated message/mention history", async () => {
  const read = await conversation("Already read history");
  const recent = await conversation("One new message");
  const hidden = await conversation("Unrelated history", false);
  // Just enough history to expose the old hash join's whole-table scan.
  for (const id of [read, recent, hidden]) {
    await h.db`insert into chat_messages(conversation_id,seq,author_user_id,body,client_msg_id)
      select ${id},g,${people[1].id},'Fixture history',${id}||':'||g from generate_series(1,2000) g`;
    await h.db`insert into chat_mentions(message_id,kind,user_id)
      select id,'user',${people[0].id} from chat_messages where conversation_id=${id}`;
    await h.db`update chat_conversations set last_seq=2000 where id=${id}`;
  }
  await h.db`update chat_members set last_read_seq=2000 where conversation_id=${read} and user_id=${people[0].id}`;
  await h.db`update chat_members set last_read_seq=1999 where conversation_id=${recent} and user_id=${people[0].id}`;
  await h.db`analyze chat_members`;
  await h.db`analyze chat_messages`;
  await h.db`analyze chat_mentions`;
  for (const conv of [null, recent]) {
    const plan = await planFor(conv);
    const scans = nodes(plan.Plan).filter(
      (n) => n["Relation Name"] === "chat_messages",
    );
    expect(scans.length).toBeGreaterThan(0);
    for (const scan of scans) {
      // Bitmap heap scans put the range condition on their child index scan.
      const index = nodes(scan).find((n) => n["Index Cond"]);
      expect(index?.["Index Cond"]).toContain(
        "conversation_id = cm.conversation_id",
      );
      expect(index?.["Index Cond"]).toContain("seq > cm.last_read_seq");
      expect(scan["Actual Rows"]).toBeLessThanOrEqual(1);
      expect(scan["Rows Removed by Filter"] ?? 0).toBe(0);
    }
    const mentions = nodes(plan.Plan).filter(
      (n) => n["Relation Name"] === "chat_mentions",
    );
    expect(mentions.length).toBeGreaterThan(0);
    for (const scan of mentions) {
      expect(scan["Index Cond"]).toContain("message_id = m.id");
      expect(scan["Actual Rows"]).toBeLessThanOrEqual(1);
    }
    console.log(
      "UNREAD_QUERY_PLAN",
      JSON.stringify({
        conversationOnly: conv !== null,
        executionMs: plan["Execution Time"],
        sharedBlocks:
          plan.Plan["Shared Hit Blocks"] + plan.Plan["Shared Read Blocks"],
        messageScans: scans.map((s) => ({
          index: s["Index Name"],
          rows: s["Actual Rows"],
          loops: s["Actual Loops"],
        })),
      }),
    );
  }
  const times = [];
  for (let i = 0; i < 5; i++) {
    const start = performance.now();
    const summary = await request(0, "/unread");
    times.push(performance.now() - start);
    expect(summary.status).toBe(200);
    expect(summary.body.total).toBe(1);
    expect(summary.body.mentions).toBe(1);
    expect(summary.body.conversations).toContainEqual({
      id: read,
      unread_count: 0,
      mention_count: 0,
    });
    expect(summary.body.conversations).toContainEqual({
      id: recent,
      unread_count: 1,
      mention_count: 1,
    });
    expect(
      summary.body.conversations.some(
        (/** @type {any} */ c) => c.id === hidden,
      ),
    ).toBe(false);
  }
  console.log(
    "UNREAD_LOCAL_HTTP",
    JSON.stringify({ samples: times.length, maxMs: Math.max(...times) }),
  );
  expect(Math.max(...times)).toBeLessThan(3000);
}, 30000);
