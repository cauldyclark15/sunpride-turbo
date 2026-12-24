"use client";

import type { EndpointResult } from "./report-api";

import { Card, MetricCard, StatusPill, WorkspaceIcon } from "@sunpride/ui";
import { DataTable, type DataColumn } from "../list-page/data-table";
import { useReport } from "./report-api";
import {
  formatTime,
  type SupervisionFilters,
  groupBy,
  percent,
  personStatus,
} from "./supervision-model";

type TeamDay = EndpointResult<"supervision.team.day">;
type Person = TeamDay["people"][number] & { id: string };

function flags(person: Person) {
  return [
    person.openExceptions
      ? {
          key: "exceptions",
          label: `${person.openExceptions} to review`,
          tone: "danger" as const,
        }
      : null,
    person.outOfSequence
      ? {
          key: "order",
          label: `${person.outOfSequence} out of order`,
          tone: "warning" as const,
        }
      : null,
    person.lateSync
      ? {
          key: "sync",
          label: `${person.lateSync} sent late`,
          tone: "warning" as const,
        }
      : null,
    person.unplanned
      ? {
          key: "unplanned",
          label: `${person.unplanned} unplanned`,
          tone: "neutral" as const,
        }
      : null,
  ].filter((flag) => flag !== null);
}

export function TeamExecutionView({
  data,
  now,
}: {
  data: TeamDay;
  now: number;
}) {
  const people: Person[] = data.people.map((person) => ({
    ...person,
    id: person.profileId,
  }));
  const totals = people.reduce(
    (sum, person) => ({
      planned: sum.planned + person.planned,
      done: sum.done + person.done,
      productive: sum.productive + person.productive,
      open: sum.open + person.openExceptions,
    }),
    { planned: 0, done: 0, productive: 0, open: 0 },
  );
  const statuses = new Map(
    people.map((person) => [
      person.id,
      personStatus(person, data.serviceDate, data.dayCloseAt, now),
    ]),
  );
  const notStarted = people.filter((person) =>
    ["Not started", "No calls"].includes(statuses.get(person.id)!.label),
  ).length;
  const columns: DataColumn<Person>[] = [
    {
      key: "person",
      label: "Person",
      primary: true,
      render: (person) => person.name,
    },
    {
      key: "code",
      label: "Employee code",
      render: (person) => person.employeeCode ?? "Not set",
    },
    {
      key: "position",
      label: "Position",
      filter: true,
      render: (person) => person.positionLabel ?? "Not set",
    },
    {
      key: "channel",
      label: "Channel",
      filter: true,
      render: (person) => person.channel,
    },
    {
      key: "calls",
      label: "Calls done",
      align: "right",
      render: (person) => person.done,
    },
    {
      key: "planned",
      label: "Calls planned",
      align: "right",
      render: (person) => person.planned,
    },
    {
      key: "productive",
      label: "Productive",
      align: "right",
      render: (person) => person.productive,
    },
    {
      key: "productiveRate",
      label: "Productive rate",
      align: "right",
      sortValue: (person) =>
        person.done ? person.productive / person.done : null,
      render: (person) => percent(person.productive, person.done),
    },
    {
      key: "first",
      label: "First in",
      align: "right",
      render: (person) => (
        <span className="font-mono text-[13px]">
          {formatTime(person.firstCheckInAt)}
        </span>
      ),
    },
    {
      key: "last",
      label: "Last out",
      align: "right",
      render: (person) => (
        <span className="font-mono text-[13px]">
          {formatTime(person.lastCheckOutAt)}
        </span>
      ),
    },
    {
      key: "sync",
      label: "Last received",
      align: "right",
      render: (person) => (
        <span className="font-mono text-[13px]">
          {formatTime(person.lastActivityAt)}
        </span>
      ),
    },
    {
      key: "flags",
      label: "Flags",
      render: (person) => {
        const list = flags(person);
        return list.length ? (
          <span className="flex flex-wrap gap-1">
            {list.map((flag) => (
              <StatusPill key={flag.key} tone={flag.tone}>
                {flag.label}
              </StatusPill>
            ))}
          </span>
        ) : (
          <span className="text-muted">—</span>
        );
      },
    },
    {
      key: "status",
      label: "Status",
      filter: true,
      text: (person) => statuses.get(person.id)!.label,
      render: (person) => {
        const status = statuses.get(person.id)!;
        return <StatusPill tone={status.tone}>{status.label}</StatusPill>;
      },
    },
  ];
  return (
    <div className="grid gap-4">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="Calls"
          value={`${totals.done}/${totals.planned}`}
          detail={percent(totals.done, totals.planned)}
        />
        <MetricCard
          label="Productive"
          value={String(totals.productive)}
          detail={percent(totals.productive, totals.done)}
        />
        <MetricCard
          label="Not started"
          value={String(notStarted)}
          detail={`of ${people.length}`}
        />
        <MetricCard
          label="To review"
          value={String(totals.open)}
          detail="exceptions"
        />
      </div>
      {data.truncated && (
        <p className="text-[13px] text-muted">
          First {people.length} shown. Pick a branch.
        </p>
      )}
      {people.length === 0 ? (
        <Card label="Team" icon={<WorkspaceIcon name="user" />}>
          <p className="text-[13px] text-muted">No field people here</p>
        </Card>
      ) : (
        <DataTable
          id="team-day"
          truncated={data.truncated}
          noun="person"
          many="people"
          rows={people}
          columns={columns}
          totals={
            <ul className="text-[13px] tabular-nums text-muted">
              {groupBy(people, (person) => person.channel).map(
                ([channel, rows]) => {
                  const done = rows.reduce((n, row) => n + row.done, 0);
                  const planned = rows.reduce((n, row) => n + row.planned, 0);
                  const productive = rows.reduce(
                    (n, row) => n + row.productive,
                    0,
                  );
                  return (
                    <li key={channel}>
                      {channel}: {done}/{planned} calls ·{" "}
                      {percent(productive, done)} productive
                    </li>
                  );
                },
              )}
            </ul>
          }
        />
      )}
    </div>
  );
}

export function TeamExecution({
  filters,
  now,
}: {
  filters: SupervisionFilters;
  now: number;
}) {
  const data = useReport("supervision.team.day", filters);
  if (data === undefined)
    return <span className="text-[13px] text-muted">Loading team…</span>;
  return <TeamExecutionView data={data} now={now} />;
}
