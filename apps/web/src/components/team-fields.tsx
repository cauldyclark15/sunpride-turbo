"use client";

import { useState } from "react";
import { Input } from "@heroui/react";
import { FormField, Pager } from "@sunpride/ui";
import { api, useQuery } from "./master-data/api";
import type { Team, Unit } from "./master-data/model";
import { AdminSelectField } from "./org-admin";
import { SetupSearch } from "./master-data/setup-health";

/** Own the picker state per opened editor so changing branch cannot retain a hidden supervisor. */
export function TeamFields({ team, units }: { team?: Team; units: Unit[] }) {
  const [branch, setBranch] = useState(team?.orgUnitId ?? "");
  const [supervisor, setSupervisor] = useState(team?.supervisorProfileId ?? "");
  const [search, setSearch] = useState("");
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const people = useQuery(
    api.teams.queries.supervisorOptions,
    branch
      ? {
          orgUnitId: branch,
          q: search,
          paginationOpts: { numItems: 25, cursor: cursors.at(-1) ?? null },
        }
      : "skip",
  );
  const [selectedLabel, setSelectedLabel] = useState(
    team?.supervisorName ?? "Selected supervisor",
  );
  const options = people?.page ?? [];
  return (
    <>
      {!team ? (
        <FormField label="Code">
          <Input name="code" required />
        </FormField>
      ) : null}
      <FormField label="Name">
        <Input name="name" defaultValue={team?.name ?? ""} required />
      </FormField>
      {!team ? (
        <AdminSelectField
          name="orgUnitId"
          label="Branch"
          required
          value={branch}
          onChange={(id) => {
            setBranch(id);
            setSupervisor("");
            setSearch("");
            setCursors([null]);
          }}
          options={[
            { id: "", label: "Select a branch" },
            ...units.map((unit) => ({
              id: unit._id,
              label: `${unit.code} · ${unit.name}`,
            })),
          ]}
        />
      ) : null}
      <div className="grid gap-2">
        <AdminSelectField
          name="supervisorProfileId"
          label="Supervisor"
          value={supervisor}
          onChange={(id) => {
            setSupervisor(id);
            setSelectedLabel(
              options.find((person) => person._id === id)?.name ??
                "Selected supervisor",
            );
          }}
          options={[
            { id: "", label: "No supervisor" },
            ...(supervisor &&
            !options.some((person) => person._id === supervisor)
              ? [{ id: supervisor, label: selectedLabel }]
              : []),
            ...options.map((person) => ({
              id: person._id,
              label: `${person.name} · ${person.email}`,
            })),
          ]}
        />
        {branch ? (
          <>
            <SetupSearch
              label="Search supervisors"
              value={search}
              onChange={(value) => {
                setSearch(value);
                setCursors([null]);
              }}
            />
            {people === undefined ? (
              <p className="text-sm text-muted">Loading supervisors…</p>
            ) : !options.length ? (
              <p className="text-sm text-muted">
                No active people match in this branch.
              </p>
            ) : null}
            <Pager
              label="Supervisor pages"
              page={cursors.length}
              canPrevious={cursors.length > 1}
              canNext={!!people && !people.isDone}
              onPrevious={() => setCursors((old) => old.slice(0, -1))}
              onNext={() => {
                if (people && !people.isDone)
                  setCursors((old) => [...old, people.continueCursor]);
              }}
            />
          </>
        ) : (
          <p className="text-sm text-muted">
            Select a branch to choose its supervisor.
          </p>
        )}
        <p className="text-sm text-muted">
          Active people in the team's branch. The supervisor sees its members in
          My team only from the effective date.
        </p>
      </div>
    </>
  );
}
