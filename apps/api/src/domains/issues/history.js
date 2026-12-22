import * as C from "./constants.js";

/** @typedef {import('@sunpride/db/client').Db} Db */
/** Counts only recorded moves and distinct retained sprint memberships.
 * @param {Db} db @param {string[]} ids */
export async function historySummaries(db, ids) {
  if (!ids.length) return new Map();
  const rows = await db`select i.id,
    (select count(*)::int from issue_activity a where a.issue_id=i.id and a.kind='status_changed' and a.to_status='need_to_rectify' and a.from_status is not null and a.from_status<>a.to_status) as returned,
    (select count(distinct m.sprint_id)::int from issue_sprint_items m where m.issue_id=i.id) as sprints
    from issues i where i.id in ${db(ids)}`;
  return new Map(
    rows.map((/** @type {any} */ r) => [
      r.id,
      {
        returnedForFix: r.returned,
        sprints: r.sprints,
      },
    ]),
  );
}

/** Historical comments and moves used now() in the same transaction. Match the
 * exact PostgreSQL instant AND actor, only when both sides are unambiguous. Never
 * attach a nearby comment, or guess an actor from an issue's current editor.
 * @param {Db} db @param {string} issueId */
export async function issueHistory(db, issueId) {
  const status =
    await db`select a.*,a.created_at::text as exact,coalesce(a.actor_label,p.name,'Not recorded') as actor_name,
    c.id as comment_id,c.body as comment_body,c.deleted_at
    from issue_activity a left join profiles p on p.id=a.actor_id
    left join lateral (
      select c.* from issue_comments c where c.issue_id=a.issue_id
      and c.created_at=a.created_at and c.author_id is not distinct from a.actor_id
      and (select count(*) from issue_comments x where x.issue_id=a.issue_id and x.created_at=a.created_at and x.author_id is not distinct from a.actor_id)=1
      and (select count(*) from issue_activity x where x.issue_id=a.issue_id and x.created_at=a.created_at and x.kind='status_changed')=1
    ) c on true
    where a.issue_id=${issueId} and a.kind='status_changed' order by a.created_at,a.id`;
  const attachments =
    await db`select f.*,s.status from issue_attachments f join files s on s.id=f.storage_id
    join issue_comments c on c.id=f.comment_id where f.issue_id=${issueId} and c.deleted_at is null`;
  const members =
    await db`select m.*,m.joined_at::text as joined_exact,m.left_at::text as left_exact,s.name,d.name as destination_name
    from issue_sprint_items m join issue_sprints s on s.id=m.sprint_id left join issue_sprints d on d.id=m.destination_id
    where m.issue_id=${issueId} order by m.joined_at,m.id`;
  const moves =
    await db`select a.*,a.created_at::text as exact,coalesce(a.actor_label,p.name,'Not recorded') as actor_name
    from issue_activity a left join profiles p on p.id=a.actor_id where a.issue_id=${issueId} and a.kind='updated'
    and (a.note in ('Moved into a sprint','Moved to the backlog') or a.note like 'Rolled over from %' or a.note like 'Finished in %'
      or exists(select 1 from jsonb_array_elements(coalesce(a.changes,'[]'::jsonb)) c where c->>'field'='sprintId'))`;
  const events = status.map((/** @type {any} */ a) => ({
    _id: a.id,
    order: a.exact,
    kind: "status",
    from: a.from_status
      ? /** @type {Record<string,string>} */ (C.ISSUE_STATUS_LABELS)[
          a.from_status
        ]
      : "Not recorded",
    to: a.to_status
      ? /** @type {Record<string,string>} */ (C.ISSUE_STATUS_LABELS)[
          a.to_status
        ]
      : "Not recorded",
    actorName: a.actor_name,
    createdAt: new Date(a.created_at).getTime(),
    note: a.deleted_at
      ? "Review note removed"
      : a.comment_body || a.note || undefined,
    attachments: a.deleted_at
      ? []
      : attachments
          .filter((/** @type {any} */ f) => f.comment_id === a.comment_id)
          .map((/** @type {any} */ f) => ({
            _id: f.id,
            fileName: f.file_name,
            fileType: f.file_type,
            fileSize: Number(f.file_size),
            kind: C.attachmentKind(f.file_type) ?? "document",
            url:
              f.status === "stored"
                ? `/api/v1/issues/attachments/${f.id}/content`
                : null,
          })),
  }));
  /** @param {any} m @param {boolean} leaving */
  function sprintEvent(m, leaving) {
    const exact = leaving ? m.left_exact : m.joined_exact;
    const candidates = moves.filter(
      (/** @type {any} */ a) => a.exact === exact,
    );
    const move = candidates.length === 1 ? candidates[0] : undefined;
    const names = move?.changes?.find(
      (/** @type {any} */ c) => c.field === "sprintName",
    );
    return {
      _id: `${m.id}:${leaving ? "left" : "joined"}`,
      order: exact,
      kind: "sprint",
      from: leaving
        ? (names?.from ?? m.name)
        : move
          ? "Backlog"
          : "Not recorded",
      to: leaving
        ? (names?.to ??
          m.destination_name ??
          (m.outcome === "finished" ? "Sprint finished" : "Backlog"))
        : (names?.to ?? m.name),
      actorName: move?.actor_name ?? "Not recorded",
      createdAt: new Date(leaving ? m.left_at : m.joined_at).getTime(),
      note: leaving && m.outcome === "rolled_over" ? "Carried over" : undefined,
      attachments: [],
    };
  }
  for (const m of members) {
    // A transfer's exit and entry are one move, not a backlog detour.
    const source = members.find(
      (/** @type {any} */ old) =>
        old.id !== m.id &&
        old.destination_id === m.sprint_id &&
        old.left_exact === m.joined_exact,
    );
    if (!source) events.push(sprintEvent(m, false));
    if (m.left_at) events.push(sprintEvent(m, true));
  }
  return events
    .sort(
      (/** @type {any} */ a, /** @type {any} */ b) =>
        a.order.localeCompare(b.order) || a._id.localeCompare(b._id),
    )
    .map((/** @type {any} */ event) => {
      const { order, ...visible } = event;
      return visible;
    });
}
