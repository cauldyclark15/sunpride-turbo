"use client";

import { useState } from "react";
import { FormField, Pager } from "@sunpride/ui";
import { api, useQuery } from "./master-data/api";
import { SetupSearch } from "./master-data/setup-health";

export function TerritoryCreateSalespersonField() {
  const [search, setSearch] = useState("");
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [selected, setSelected] = useState({ id: "", name: "" });
  const people = useQuery(api.people.queries.list, {
    territorySalesperson: true,
    ...(search ? { q: search } : {}),
    paginationOpts: { numItems: 50, cursor: cursors.at(-1) ?? null },
  });
  return (
    <div className="grid gap-2 sm:col-span-2">
      <SetupSearch
        label="Search salespeople"
        value={search}
        onChange={(value) => {
          setSearch(value);
          setCursors([null]);
        }}
      />
      <FormField label="Assign Salesperson">
        <select
          name="profileId"
          aria-busy={!people}
          value={selected.id}
          onChange={(event) => {
            const id = event.target.value;
            setSelected({
              id,
              name:
                people?.page.find((person) => person._id === id)?.name ?? "",
            });
          }}
        >
          <option value="">No salesperson assigned</option>
          {selected.id &&
            !people?.page.some((person) => person._id === selected.id) && (
              <option value={selected.id}>{selected.name}</option>
            )}
          {people?.page.map((person) => (
            <option key={person._id} value={person._id}>
              {person.name}
            </option>
          ))}
        </select>
      </FormField>
      <p className="text-[13px] text-muted">
        Optional. The salesperson will be primary and use the territory’s
        effective date and end date.
      </p>
      {!people ? (
        <p>Loading salespeople…</p>
      ) : !people.page.length ? (
        <p>No active people found.</p>
      ) : null}
      <Pager
        page={cursors.length}
        canPrevious={cursors.length > 1}
        canNext={!!people && !people.isDone}
        onPrevious={() => setCursors((old) => old.slice(0, -1))}
        onNext={() =>
          people && setCursors((old) => [...old, people.continueCursor])
        }
        label="Salespeople pages"
      />
    </div>
  );
}
