"use client";
import { formatStatus } from "../lib/format";

import { Button } from "@heroui/react";
import { TeamFields } from "./team-fields";
import { api } from "./master-data/api";
import type { Id } from "./master-data/model";
import {
  Card,
  FormField,
  Pager,
  StatusPill,
  WorkspaceIcon,
} from "@sunpride/ui";
import type { DataColumn } from "./list-page/data-table";
import { useMutation, useQuery } from "./master-data/api";
import type { FunctionArgs } from "./master-data/api";
import { useState, type FormEvent } from "react";
import { AdminSelectField } from "./org-admin";
import { formatManilaDate, futureManilaDateToUtcMs } from "../lib/manila-date";
import { SetupTable, setupColumn } from "./list-page/setup-table";
import { readSetupRows, readSetupValue } from "./list-page/setup-reader";
import { SetupRecords } from "./list-page/setup-records";

type TeamAction = "create" | "edit" | "add" | "remove" | "deactivate";
type TeamMutations = {
  create: (
    args: FunctionArgs<typeof api.teams.mutations.create>,
  ) => Promise<unknown>;
  edit: (
    args: FunctionArgs<typeof api.teams.mutations.edit>,
  ) => Promise<unknown>;
  addMember: (
    args: FunctionArgs<typeof api.teams.mutations.addMember>,
  ) => Promise<unknown>;
  removeMember: (
    args: FunctionArgs<typeof api.teams.mutations.removeMember>,
  ) => Promise<unknown>;
  deactivate: (
    args: FunctionArgs<typeof api.teams.mutations.deactivate>,
  ) => Promise<unknown>;
};

export async function performTeamAction(
  action: TeamAction,
  data: Pick<FormData, "get">,
  mutations: TeamMutations,
  teamId?: Id<"teams">,
) {
  const reason = String(data.get("reason") ?? "").trim();
  const date = futureManilaDateToUtcMs(String(data.get("effectiveDate") ?? ""));
  if (action === "create")
    return mutations.create({
      code: String(data.get("code") ?? "").trim(),
      name: String(data.get("name") ?? "").trim(),
      orgUnitId: String(data.get("orgUnitId") ?? "") as Id<"orgUnits">,
      supervisorProfileId:
        String(data.get("supervisorProfileId") ?? "") || null,
      effectiveFrom: date,
      reason,
    });
  if (!teamId) throw new Error("Select a team");
  if (action === "edit")
    return mutations.edit({
      teamId,
      name: String(data.get("name") ?? "").trim(),
      supervisorProfileId:
        String(data.get("supervisorProfileId") ?? "") || null,
      effectiveFrom: date,
      reason,
    });
  if (action === "deactivate")
    return mutations.deactivate({ teamId, effectiveTo: date, reason });
  const profileId = String(data.get("profileId") ?? "") as Id<"profiles">;
  if (!profileId) throw new Error("Select a person");
  if (action === "add")
    return mutations.addMember({
      teamId,
      profileId,
      effectiveFrom: date,
      reason,
    });
  return mutations.removeMember({
    teamId,
    profileId,
    effectiveTo: date,
    reason,
  });
}

export function TeamsAdmin() {
  const permissions = useQuery(api.lib.capabilities.currentPermissions, {});
  const canManage = permissions?.capabilities.includes("admin.manage") ?? false;
  const teams = useQuery(api.teams.queries.list, { allPages: true });
  const [selectedId, setSelectedId] = useState<Id<"teams"> | null>(null);
  const detail = useQuery(
    api.teams.queries.detail,
    selectedId ? { teamId: selectedId } : "skip",
  );
  const [asOf] = useState(() => Date.now());
  const units = useQuery(api.org.queries.tree, { asOf });
  const [peopleCursors, setPeopleCursors] = useState<(string | null)[]>([null]);
  const people = useQuery(api.people.queries.list, {
    paginationOpts: {
      numItems: 50,
      cursor: peopleCursors[peopleCursors.length - 1] ?? null,
    },
  });
  const [historyProfileId, setHistoryProfileId] =
    useState<Id<"profiles"> | null>(null);
  const history = useQuery(
    api.teams.queries.memberHistory,
    selectedId && historyProfileId
      ? { teamId: selectedId, profileId: historyProfileId }
      : "skip",
  );
  const edit = useMutation(api.teams.mutations.edit);
  const changes = useQuery(
    api.teams.queries.changeHistory,
    selectedId ? { teamId: selectedId } : "skip",
  );
  const create = useMutation(api.teams.mutations.create);
  const addMember = useMutation(api.teams.mutations.addMember);
  const removeMember = useMutation(api.teams.mutations.removeMember);
  const deactivate = useMutation(api.teams.mutations.deactivate);
  const [action, setAction] = useState<TeamAction | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const activeTeam =
    detail?.team.status === "active" &&
    (detail.team.effectiveTo === undefined || detail.team.effectiveTo > asOf);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManage || !action || pending) return;
    setError("");
    setNotice("");
    setPending(true);
    try {
      await performTeamAction(
        action,
        new FormData(event.currentTarget),
        { create, edit, addMember, removeMember, deactivate },
        selectedId ?? undefined,
      );
      setAction(null);
      setNotice("Team saved");
    } catch (cause) {
      setError(
        cause instanceof Error
          ? "userMessage" in cause
            ? String(cause.userMessage)
            : cause.message
          : String(cause),
      );
    } finally {
      setPending(false);
    }
  }

  const columns: DataColumn<
    NonNullable<typeof teams>["page"][number] & { id: string }
  >[] = [
    {
      key: "name",
      label: "Team",
      render: (row) => (
        <span className="block">
          <span className="block text-sm font-medium">{row.name}</span>
          <span className="block font-mono text-xs text-muted">{row.code}</span>
        </span>
      ),
    },
    {
      key: "unit",
      label: "Branch",
      render: (row) =>
        units?.find((unit) => unit._id === row.orgUnitId)?.name ??
        "Branch unavailable",
    },
    {
      key: "supervisor",
      label: "Supervisor",
      render: (row) => row.supervisorName ?? "No supervisor",
    },
    {
      key: "status",
      label: "Status",
      render: (row) => (
        <span className="whitespace-nowrap">
          <StatusPill tone={row.status === "active" ? "success" : "neutral"}>
            {formatStatus(row.status)}
          </StatusPill>
        </span>
      ),
    },
    {
      key: "actions",
      label: "Actions",
      align: "right",
      render: (row) => (
        <Button
          size="sm"
          variant="outline"
          className="h-8 whitespace-nowrap"
          onPress={() => {
            setSelectedId(row._id);
            setHistoryProfileId(null);
            setAction(null);
          }}
        >
          Edit
        </Button>
      ),
    },
  ];

  return (
    <div className="grid gap-4">
      <Card
        label="Teams"
        icon={<WorkspaceIcon name="user" />}
        count={teams?.page.length}
        flush
      >
        <SetupTable<NonNullable<typeof teams>["page"][number]>
          id="teams"
          noun={{ one: "team", many: "teams" }}
          rows={teams?.page ?? null}
          rowKey={(r) => r._id}
          load={(signal) => readSetupRows(api.teams.queries.list, {}, signal)}
          scope={JSON.stringify(permissions)}
          columns={[
            setupColumn("name", "Team", (r) => r.name, { primary: true }),
            setupColumn("code", "Code", (r) => r.code),
            setupColumn(
              "branch",
              "Branch",
              (r) => units?.find((u) => u._id === r.orgUnitId)?.name,
              { filter: true },
            ),
            setupColumn("supervisor", "Supervisor", (r) => r.supervisorName, {
              filter: true,
            }),
            setupColumn("members", "Members", (r) => r.memberCount),
            setupColumn("status", "Status", (r) => formatStatus(r.status), {
              filter: true,
            }),
            setupColumn("effective", "Effective", (r) => r.effectiveFrom, {
              filter: "date",
            }),
            setupColumn("next", "Next step", (r) =>
              r.status !== "active"
                ? "Review team"
                : !r.supervisorProfileId
                  ? "Assign supervisor"
                  : "Manage members",
            ),
          ]}
          onRow={(r) => {
            setSelectedId(r._id);
            setHistoryProfileId(null);
            setAction(null);
          }}
          rowEnd={(r) =>
            columns
              .find((c) => c.key === "actions")
              ?.render({ ...r, id: r._id })
          }
          onAdd={
            canManage
              ? () => {
                  setAction("create");
                  setError("");
                }
              : undefined
          }
        />
      </Card>
      {selectedId &&
        (detail === undefined ? (
          <Card label="Team detail">Loading team…</Card>
        ) : (
          <Card label={`${detail.team.name} · ${detail.team.code}`}>
            <aside aria-label="Team detail" className="grid gap-4">
              <p className="text-[13px] text-muted">
                Effective {formatManilaDate(detail.team.effectiveFrom)}
                {detail.team.effectiveTo
                  ? ` – ${formatManilaDate(detail.team.effectiveTo)}`
                  : " onward"}
              </p>
              <p className="text-sm">
                Supervisor: {detail.team.supervisorName ?? "No supervisor"}
              </p>
              <h4 className="text-[11px] font-medium uppercase tracking-wide text-muted">
                Current members
              </h4>
              <SetupRecords
                id="team-members"
                noun="Team members"
                rows={detail.members}
                rowKey={(r) => r.membership._id}
                scope={selectedId ?? ""}
                load={async (signal) =>
                  (
                    await readSetupValue(
                      "org/teams/detail",
                      { teamId: selectedId },
                      signal,
                    )
                  ).members
                }
                facts={[
                  ["Name", (r) => r.profile.name],
                  ["Employee ID", (r) => r.profile.employeeCode],
                  ["Email", (r) => r.profile.email],
                  ["Role", (r) => formatStatus(r.profile.role), true],
                  ["Status", (r) => formatStatus(r.profile.status), true],
                  ["Member since", (r) => r.membership.effectiveFrom, "date"],
                  ["Next step", () => "Review membership"],
                ]}
                onRow={(r) => setHistoryProfileId(r.profile._id)}
                actions={({ profile }) => (
                  <Button
                    variant="outline"
                    isDisabled={!canManage || !activeTeam}
                    onPress={() => {
                      setHistoryProfileId(profile._id);
                      setAction("remove");
                      setError("");
                    }}
                  >
                    Remove member
                  </Button>
                )}
              />
              {canManage && activeTeam ? (
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    onPress={() => {
                      setAction("edit");
                      setError("");
                    }}
                  >
                    Edit team
                  </Button>
                  <Button
                    variant="outline"
                    onPress={() => {
                      setAction("add");
                      setError("");
                    }}
                  >
                    Add member
                  </Button>
                  <Button
                    variant="outline"
                    onPress={() => {
                      setAction("deactivate");
                      setError("");
                    }}
                  >
                    Remove team
                  </Button>
                </div>
              ) : null}
              <section aria-label="Team changes" className="grid gap-2">
                <h4 className="text-sm font-medium">Team changes</h4>
                <SetupRecords
                  id="team-changes"
                  noun="Team changes"
                  rows={changes ?? null}
                  rowKey={(e) => e._id}
                  scope={selectedId ?? ""}
                  load={(signal) =>
                    readSetupValue(
                      "org/teams/change-history",
                      { teamId: selectedId },
                      signal,
                    )
                  }
                  facts={[
                    ["Name", (e) => e.name],
                    [
                      "Supervisor",
                      (e) => e.supervisorName ?? "No supervisor",
                      true,
                    ],
                    ["Changed by", (e) => e.actorName ?? "Former user", true],
                    ["Effective", (e) => e.effectiveFrom, "date"],
                    ["Ends", (e) => e.effectiveTo, "date"],
                    ["Reason", (e) => e.reason],
                    ["Next step", () => "Review reporting history"],
                  ]}
                />
              </section>
              <AdminSelectField
                label="Membership history"
                value={historyProfileId ?? ""}
                onChange={(value) =>
                  setHistoryProfileId(value ? (value as Id<"profiles">) : null)
                }
                options={[
                  { id: "", label: "Select a person" },
                  ...(historyProfileId &&
                  !people?.page.some(
                    (person) => person._id === historyProfileId,
                  )
                    ? [{ id: historyProfileId, label: "Selected person" }]
                    : []),
                  ...(people?.page ?? []).map((person) => ({
                    id: person._id,
                    label: `${person.name} · ${person.email}`,
                  })),
                ]}
              />
              <Pager
                label="People pages"
                page={peopleCursors.length}
                canPrevious={peopleCursors.length > 1}
                canNext={!!people && !people.isDone}
                onPrevious={() => setPeopleCursors((old) => old.slice(0, -1))}
                onNext={() => {
                  if (people && !people.isDone)
                    setPeopleCursors((old) => [...old, people.continueCursor]);
                }}
              />
              {historyProfileId && (
                <SetupRecords
                  id="team-member-history"
                  noun="Membership history"
                  rows={history ?? null}
                  rowKey={(e) => e._id}
                  scope={`${selectedId}:${historyProfileId}`}
                  load={(signal) =>
                    readSetupValue(
                      "org/teams/member-history",
                      { teamId: selectedId, profileId: historyProfileId },
                      signal,
                    )
                  }
                  facts={[
                    ["Reason", (e) => e.reason],
                    ["Effective", (e) => e.effectiveFrom, "date"],
                    ["Ends", (e) => e.effectiveTo, "date"],
                    ["Next step", () => "Review membership"],
                  ]}
                />
              )}
            </aside>
          </Card>
        ))}
      {action && canManage ? (
        <Card
          label={
            action === "create"
              ? "Add team"
              : action === "edit"
                ? "Edit team"
                : action === "add"
                  ? "Add member"
                  : action === "remove"
                    ? "Remove member"
                    : "Remove team"
          }
        >
          <form
            data-telemetry-id="teams"
            onSubmit={submit}
            className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-3 [&_[data-slot=select-value]]:truncate [&_[data-slot=select]]:min-w-0"
          >
            {action === "create" || action === "edit" ? (
              <TeamFields
                key={`${action}:${selectedId ?? "new"}`}
                team={action === "edit" ? detail?.team : undefined}
                units={(units ?? []).filter(
                  (unit) =>
                    unit.status === "active" &&
                    permissions?.scopeUnitIds.includes(unit._id),
                )}
              />
            ) : null}
            {action === "add" ? (
              <AdminSelectField
                name="profileId"
                label="Person"
                required
                options={[
                  { id: "", label: "Select a person" },
                  ...(people?.page ?? [])
                    .filter(
                      (person) =>
                        person.status === "active" &&
                        person.orgUnitId &&
                        permissions?.scopeUnitIds.includes(person.orgUnitId) &&
                        !detail?.members.some(
                          (member) => member.profile._id === person._id,
                        ),
                    )
                    .map((person) => ({
                      id: person._id,
                      label: `${person.name} · ${person.email}`,
                    })),
                ]}
              />
            ) : null}
            {action === "remove" ? (
              <>
                <input
                  type="hidden"
                  name="profileId"
                  value={historyProfileId ?? ""}
                />
                <p className="text-sm">
                  Removing{" "}
                  {detail?.members.find(
                    (m) => m.profile._id === historyProfileId,
                  )?.profile.name ?? "Selected person"}
                </p>
              </>
            ) : null}
            <FormField label="Effective date">
              <input type="date" name="effectiveDate" required />
            </FormField>
            <FormField label="Reason">
              <textarea
                name="reason"
                rows={2}
                className="min-h-20 rounded-[10px] border border-border bg-surface p-3 text-sm"
              />
            </FormField>
            {error ? (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            ) : null}
            <div className="flex gap-2">
              <Button
                type="submit"
                variant="primary"
                isPending={pending}
                isDisabled={!canManage}
              >
                Save
              </Button>
              <Button
                type="button"
                variant="outline"
                onPress={() => setAction(null)}
              >
                Cancel
              </Button>
            </div>
          </form>
        </Card>
      ) : null}
      {notice ? (
        <Card label="Status">
          <p role="status" className="text-sm text-success">
            {notice}
          </p>
        </Card>
      ) : null}
    </div>
  );
}
