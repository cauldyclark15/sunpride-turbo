import { ApiError, invalid } from "../../core/errors.js";
import * as S from "./service.js";
import { issueDto } from "./queries.js";
import { historySummaries } from "./history.js";
import { readProofs } from "./proof.js";
import { testSignsJoin } from "./test-signs.js";

/** @typedef {import('@sunpride/db/client').Db} Db */
/** @typedef {S.Actor} Actor */
const DAY = 86400000;
/** @param {number} [now] */
export function manilaDay(now = Date.now()) {
  return new Date(now + 8 * 3600000).toISOString().slice(0, 10);
}
/** @param {string} day @param {number} days */
export function addDays(day, days) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY)
    .toISOString()
    .slice(0, 10);
}
/** @param {unknown} value */
function date(value) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(Date.parse(`${value}T00:00:00Z`)) ||
    addDays(value, 0) !== value
  )
    throw invalid("Choose a valid date");
  return value;
}
/** @param {Db} db @param {unknown} id */
async function sprint(db, id) {
  const [row] =
    await db`select *,to_char(start_date,'YYYY-MM-DD') as start,to_char(end_date,'YYYY-MM-DD') as end from issue_sprints where id=${S.uuid(id, "sprint")}`;
  if (!row) throw new ApiError("not_found", 404, "Sprint not found");
  return row;
}
/** @param {Db} db @param {any} b @param {Actor} a */
export async function saveSprint(db, b, a) {
  const old = b.sprintId ? await sprint(db, b.sprintId) : null;
  const [count] = await db`select count(*)::int as n from issue_sprints`;
  const start = date(b.startDate ?? old?.start ?? manilaDay());
  const end = date(b.endDate ?? old?.end ?? addDays(start, 20));
  if (end < start) throw invalid("End date must be on or after start date");
  const name = S.text(b.name, 200) ?? old?.name ?? `Sprint ${count.n + 1}`;
  const goal =
    b.goal === undefined ? (old?.goal ?? "") : (S.text(b.goal) ?? "");
  const description =
    b.description === undefined
      ? (old?.description ?? "")
      : (S.text(b.description) ?? "");
  const id = old?.id ?? crypto.randomUUID();
  await db`insert into issue_sprints(id,name,start_date,end_date,goal,description) values(${id},${name},${start}::date,${end}::date,${goal},${description}) on conflict(id) do update set name=excluded.name,start_date=excluded.start_date,end_date=excluded.end_date,goal=excluded.goal,description=excluded.description,updated_at=now()`;
  return { sprintId: id, name, actor: a.profileId };
}
/** @param {Db} db @param {any} b */
export async function saveWave(db, b) {
  const id = b.waveId ? S.uuid(b.waveId, "wave") : crypto.randomUUID();
  const [old] = await db`select * from issue_waves where id=${id}`;
  const [count] = await db`select count(*)::int as n from issue_waves`;
  const name = S.text(b.name, 200) ?? old?.name ?? `Wave ${count.n}`;
  const goal =
    b.goal === undefined ? (old?.goal ?? "") : (S.text(b.goal) ?? "");
  await db`insert into issue_waves(id,name,goal,position) values(${id},${name},${goal},${old?.position ?? count.n}) on conflict(id) do update set name=excluded.name,goal=excluded.goal,updated_at=now()`;
  return { waveId: id };
}
/** Under the existing board lock/transaction. Metadata is optional, including explicit clear.
 * @param {Db} db @param {any} issue @param {any} b @param {Actor} a */
export async function assign(db, issue, b, a) {
  S.requireIssueAccess(issue, a);
  let changed = false;
  if (b.waveId !== undefined) {
    const id =
      b.waveId === null || b.waveId === "" ? null : S.uuid(b.waveId, "wave");
    if (id && !(await db`select id from issue_waves where id=${id}`).length)
      throw invalid("Wave not found");
    if (id !== issue.wave_id) {
      changed = true;
      await db`update issues set wave_id=${id},updated_by=${a.profileId} where id=${issue.id}`;
      await S.activity(db, a, issue.id, "updated", { note: "Wave changed" });
    }
  }
  if (b.sprintId !== undefined) {
    const id =
      b.sprintId === null || b.sprintId === ""
        ? null
        : S.uuid(b.sprintId, "sprint");
    if (id) {
      const target = await sprint(db, id);
      if (target.closed_at)
        throw invalid(
          "This sprint has finished. Choose another sprint or the backlog.",
        );
    }
    if (id !== issue.sprint_id) {
      changed = true;
      await db`update issue_sprint_items set left_at=now(),exit_status=${issue.status},outcome='removed',destination_id=${id} where issue_id=${issue.id} and left_at is null`;
      if (id)
        await db`insert into issue_sprint_items(sprint_id,issue_id,entry_status) values(${id},${issue.id},${issue.status})`;
      await db`update issues set sprint_id=${id},updated_by=${a.profileId} where id=${issue.id}`;
      let targetName = null;
      let sourceName = null;
      if (id) targetName = (await sprint(db, id)).name;
      if (issue.sprint_id)
        sourceName = (await sprint(db, issue.sprint_id)).name;
      await S.activity(db, a, issue.id, "updated", {
        note: `${sourceName ?? "Backlog"} → ${targetName ?? "Backlog"}`,
        changes: [
          { field: "sprintId", from: issue.sprint_id, to: id },
          { field: "sprintName", from: sourceName, to: targetName },
        ],
      });
    }
  }
  return { issueId: issue.id, number: issue.number, changed };
}
/** @param {Db} db @param {any} b @param {Actor} a */
export async function closeSprint(db, b, a) {
  const source = await sprint(db, b.sprintId);
  if (source.closed_at)
    return { sprintId: source.id, changed: false, numbers: [] };
  let destination = b.destinationId ?? null;
  if (b.destination === "next") {
    const [next] =
      await db`select id from issue_sprints where closed_at is null and start_date>${source.end}::date order by start_date,id limit 1`;
    destination =
      next?.id ??
      (await saveSprint(db, { startDate: addDays(source.end, 1) }, a)).sprintId;
  }
  if (destination) {
    const target = await sprint(db, destination);
    if (target.closed_at || target.id === source.id)
      throw invalid("Choose a different unfinished sprint");
  }
  const destinationName = destination
    ? (await sprint(db, destination)).name
    : null;
  const rows =
    await db`select * from issues where sprint_id=${source.id} order by number`;
  for (const issue of rows) {
    const finished = issue.status === "completed";
    await db`update issue_sprint_items set left_at=now(),exit_status=${issue.status},outcome=${finished ? "finished" : "rolled_over"},destination_id=${finished ? null : destination} where issue_id=${issue.id} and left_at is null`;
    if (!finished && destination)
      await db`insert into issue_sprint_items(sprint_id,issue_id,entry_status) values(${destination},${issue.id},${issue.status})`;
    await db`update issues set sprint_id=${finished ? null : destination},updated_by=${a.profileId} where id=${issue.id}`;
    await S.activity(db, a, issue.id, "updated", {
      note: finished
        ? `Finished in ${source.name}`
        : `Rolled over from ${source.name}${destinationName ? ` to ${destinationName}` : " to the backlog"}`,
      changes: [
        {
          field: "sprintId",
          from: source.id,
          to: finished ? null : destination,
        },
        {
          field: "sprintName",
          from: source.name,
          to: finished ? null : destinationName,
        },
      ],
    });
  }
  await db`update issue_sprints set closed_at=now(),updated_at=now() where id=${source.id}`;
  return {
    sprintId: source.id,
    changed: true,
    destinationId: destination,
    numbers: rows.map((/** @type {any} */ i) => i.number),
    issueIds: rows.map((/** @type {any} */ i) => i.id),
  };
}
/** @param {Db} db @param {any} b @param {Actor} a */
export async function review(db, b, a) {
  const issue = await S.findIssue(db, b.issueId ?? b.number);
  S.requireIssueAccess(issue, a);
  const s =
    b.sprintId || issue.sprint_id
      ? await sprint(db, b.sprintId || issue.sprint_id)
      : null;
  if (
    s &&
    !(
      await db`select id from issue_sprint_items where sprint_id=${s.id} and issue_id=${issue.id}`
    ).length
  )
    throw invalid("This issue is not part of this sprint");
  const result = S.enumValue(b.result, ["pass", "fail"], "review result");
  const note = S.text(b.comment) ?? "";
  const c = await S.addComment(
    db,
    {
      issueId: issue.id,
      body: `${s ? `${s.name} review` : "Test review"}: ${result === "pass" ? "Pass" : "Fail"}${note ? `\n${note}` : ""}`,
      uploads: b.uploads,
    },
    a,
  );
  await db`insert into issue_sprint_reviews(sprint_id,issue_id,result,comment_id) values(${s?.id ?? null},${issue.id},${result},${c.commentId})`;
  await S.moveIssue(
    db,
    issue,
    { status: result === "pass" ? "completed" : "need_to_rectify" },
    a,
  );
  return { issueId: issue.id, number: issue.number, commentId: c.commentId };
}
/** Complete authorized lightweight rows; unlike the legacy board this planning read has no display cap.
 * @param {Db} db @param {Actor} actor */
export async function planning(db, actor) {
  const rows =
    await db`select i.*,evidence.*,coalesce(i.reporter_label,r.name,'Agent') as reporter_name,a.name as assignee_name from issues i left join profiles r on r.id=i.reporter_id left join profiles a on a.id=i.assignee_id ${testSignsJoin(db)} where not i.archived and (${actor.role !== "sales"} or i.reporter_id=${actor.profileId}) order by case i.priority when 'critical' then 0 when 'high' then 1 when 'medium' then 2 else 3 end,i.number`;
  const sprints =
    await db`select id,name,goal,description,to_char(start_date,'YYYY-MM-DD') as "startDate",to_char(end_date,'YYYY-MM-DD') as "endDate",closed_at as "closedAt" from issue_sprints order by start_date,id`;
  const waves =
    await db`select id,name,goal,source from issue_waves order by position,name,id`;
  const features =
    await db`select code,name,wave_id as "waveId" from issue_wave_features order by code`;
  const memberships =
    await db`select m.*,i.wave_id from issue_sprint_items m join issues i on i.id=m.issue_id where (${actor.role !== "sales"} or i.reporter_id=${actor.profileId}) order by m.joined_at,m.id`;
  const summaries = await historySummaries(
    db,
    rows.map((/** @type {any} */ r) => r.id),
  );
  return {
    today: manilaDay(),
    issues: rows.map((/** @type {any} */ r) => ({
      ...issueDto(r),
      historySummary: summaries.get(r.id),
      reporterName: r.reporter_name,
      assigneeName: r.assignee_name ?? undefined,
    })),
    sprints,
    waves,
    features,
    memberships,
  };
}
/** Reconstruct unique completed issues, not counts of moves to Done; reopening reduces done.
 * @param {any} s @param {any[]} members @param {any[]} events @param {string} today */
export function burnup(s, members, events, today) {
  const end = [
    s.end,
    today,
    s.closed_at ? manilaDay(new Date(s.closed_at).getTime()) : today,
  ].sort()[0];
  const points = [];
  for (let day = s.start; day <= end; day = addDays(day, 1)) {
    const at = Date.parse(`${day}T23:59:59.999+08:00`);
    const active = new Map();
    for (const m of members) {
      if (new Date(m.joined_at).getTime() > at) continue;
      if (m.outcome === "removed" && new Date(m.left_at).getTime() <= at)
        continue;
      const until = Math.min(
        at,
        m.left_at ? new Date(m.left_at).getTime() : at,
      );
      let status = m.entry_status;
      for (const e of events)
        if (
          e.issue_id === m.issue_id &&
          new Date(e.created_at).getTime() >= new Date(m.joined_at).getTime() &&
          new Date(e.created_at).getTime() <= until
        )
          status = e.to_status;
      if (m.left_at && new Date(m.left_at).getTime() <= at)
        status = m.exit_status;
      active.set(m.issue_id, status);
    }
    points.push({
      date: day,
      total: active.size,
      done: [...active.values()].filter((s) => s === "completed").length,
    });
  }
  return points;
}
/** @param {Db} db @param {unknown} id @param {Actor} actor */
export async function sprintDetail(db, id, actor) {
  const s = await sprint(db, id);
  const members =
    await db`select m.*,i.*,evidence.*,m.id as membership_id,m.sprint_id as membership_sprint_id,coalesce(i.reporter_label,p.name,'Agent') as reporter_name from issue_sprint_items m join issues i on i.id=m.issue_id left join profiles p on p.id=i.reporter_id ${testSignsJoin(db)} where m.sprint_id=${s.id} and (${actor.role !== "sales"} or i.reporter_id=${actor.profileId}) order by m.joined_at,m.id`;
  const history =
    await db`select a.* from issue_activity a join issues i on i.id=a.issue_id where a.kind='status_changed' and exists(select 1 from issue_sprint_items m where m.sprint_id=${s.id} and m.issue_id=i.id) and (${actor.role !== "sales"} or i.reporter_id=${actor.profileId}) order by a.created_at,a.id`;
  const reviews =
    await db`select r.*,c.body,c.deleted_at,coalesce(c.author_label,p.name,'Former user') as author from issue_sprint_reviews r join issues i on i.id=r.issue_id join issue_comments c on c.id=r.comment_id left join profiles p on p.id=c.author_id where r.sprint_id=${s.id} and (${actor.role !== "sales"} or i.reporter_id=${actor.profileId}) order by r.sequence desc`;
  const attachments =
    await db`select a.*,f.status from issue_attachments a join files f on f.id=a.storage_id join issue_comments c on c.id=a.comment_id join issues i on i.id=a.issue_id where c.deleted_at is null and (${actor.role !== "sales"} or i.reporter_id=${actor.profileId}) and exists(select 1 from issue_sprint_reviews r where r.sprint_id=${s.id} and r.comment_id=c.id)`;
  const latest = new Map();
  for (const m of members) latest.set(m.issue_id, m);
  const summaries = await historySummaries(db, [...latest.keys()]);
  const proofs = await readProofs(db, [...latest.keys()]);
  return {
    sprint: {
      id: s.id,
      name: s.name,
      goal: s.goal,
      description: s.description,
      startDate: s.start,
      endDate: s.end,
      closedAt: s.closed_at,
    },
    issues: [...latest.values()].map((m) => ({
      ...issueDto(m),
      proof: proofs.get(m.issue_id)?.[0] ?? null,
      historySummary: summaries.get(m.issue_id),
      reporterName: m.reporter_name,
      outcome: m.outcome,
      exitStatus: m.exit_status,
      destinationId: m.destination_id,
      reviews: reviews
        .filter((/** @type {any} */ r) => r.issue_id === m.issue_id)
        .map((/** @type {any} */ r) => ({
          id: r.id,
          result: r.result,
          comment: r.deleted_at ? "Comment removed" : r.body,
          author: r.author,
          createdAt: new Date(r.created_at).getTime(),
          attachments: attachments
            .filter((/** @type {any} */ f) => f.comment_id === r.comment_id)
            .map((/** @type {any} */ f) => ({
              _id: f.id,
              fileName: f.file_name,
              fileType: f.file_type,
              fileSize: Number(f.file_size),
              kind: f.file_type.startsWith("image/")
                ? "image"
                : f.file_type.startsWith("video/")
                  ? "video"
                  : "document",
              url:
                f.status === "stored"
                  ? `/api/v1/issues/attachments/${f.id}/content`
                  : null,
            })),
        })),
    })),
    burnup: burnup(
      s,
      members.map((/** @type {any} */ m) => ({
        ...m,
        sprint_id: m.membership_sprint_id,
      })),
      history,
      manilaDay(),
    ),
    recordedFrom: members[0]?.joined_at ?? null,
  };
}
