"use client";
import { formatStatus } from "../lib/format";
import { Card, FormField, Pager, WorkspaceIcon } from "@sunpride/ui";
import { Button, Input } from "@heroui/react";
import { api } from "./master-data/api";
import type { Id } from "./master-data/model";
import { useMutation, useQuery } from "./master-data/api";
import type { FunctionArgs } from "./master-data/api";
import { useState, type FormEvent } from "react";
import {
  formatManilaDate,
  futureManilaDateToUtcMs,
  manilaDateToUtcMs,
  todayOrFutureManilaDateToUtcMs,
} from "../lib/manila-date";
import { TerritoryReasonField } from "./territory-reasons-admin";
import { SetupSearch } from "./master-data/setup-health";
import { SetupTable, setupColumn } from "./list-page/setup-table";
import { readSetupRows, readSetupValue } from "./list-page/setup-reader";
import { SetupRecords } from "./list-page/setup-records";
import { Drawer } from "./cockpit/kit/drawer";
import { TerritoryChannelField } from "./territory-channel-field";
import { TerritoryCreateSalespersonField } from "./territory-create-salesperson-field";
import {
  TerritoryCoverageFields,
  TerritoryStores,
  readCoverageForm,
} from "./territory-coverage-fields";
import { useFormTelemetry } from "../lib/telemetry";
import { manilaToday } from "../lib/outside-calls";

type Action = "create" | "edit" | "transfer" | "assign" | "end" | "deactivate";
type Mutations = {
  create: (
    args: FunctionArgs<typeof api.territories.mutations.create>,
  ) => Promise<unknown>;
  edit: (
    args: FunctionArgs<typeof api.territories.mutations.edit>,
  ) => Promise<unknown>;
  transferOwner: (
    args: FunctionArgs<typeof api.territories.mutations.transferOwner>,
  ) => Promise<unknown>;
  assignSalesperson: (
    args: FunctionArgs<typeof api.territories.mutations.assignSalesperson>,
  ) => Promise<unknown>;
  endSalespersonAssignment: (
    args: FunctionArgs<
      typeof api.territories.mutations.endSalespersonAssignment
    >,
  ) => Promise<unknown>;
  deactivate: (
    args: FunctionArgs<typeof api.territories.mutations.deactivate>,
  ) => Promise<unknown>;
};
export async function performTerritoryAction(
  action: Action,
  data: Pick<FormData, "get">,
  mutations: Mutations,
  territoryId?: Id<"territories">,
) {
  const get = (key: string) => String(data.get(key) ?? "").trim();
  const reason = get("reason");
  if (!reason) throw new Error("Select a reason for this territory change.");
  if (action === "edit") {
    if (!territoryId) throw new Error("Select a territory");
    return mutations.edit({
      territoryId,
      ...readCoverageForm(data),
      name: get("name"),
      channel: get("channel") || undefined,
      boundaryGeoJson: get("boundaryGeoJson") || undefined,
      reason,
    });
  }
  const date =
    action === "create"
      ? todayOrFutureManilaDateToUtcMs(get("effectiveDate"))
      : futureManilaDateToUtcMs(get("effectiveDate"));
  if (action === "create")
    return mutations.create({
      ...readCoverageForm(data),
      name: get("name"),
      orgUnitId: get("orgUnitId") as Id<"orgUnits">,
      ...(get("profileId") ? { profileId: get("profileId") } : {}),
      channel: get("channel") || undefined,
      boundaryGeoJson: get("boundaryGeoJson") || undefined,
      effectiveFrom: date,
      ...(get("endDate")
        ? { effectiveTo: futureManilaDateToUtcMs(get("endDate")) }
        : {}),
      reason,
    });
  if (!territoryId) throw new Error("Select a territory");
  if (action === "transfer")
    return mutations.transferOwner({
      territoryId,
      orgUnitId: get("orgUnitId") as Id<"orgUnits">,
      effectiveFrom: date,
      reason,
    });
  if (action === "assign")
    return mutations.assignSalesperson({
      territoryId,
      profileId: get("profileId") as Id<"profiles">,
      kind: "primary",
      effectiveFrom: date,
      reason,
    });
  if (action === "end") {
    const assignmentId = get("assignmentId");
    if (!assignmentId) throw new Error("Select a salesperson to remove.");
    return mutations.endSalespersonAssignment({
      assignmentId: assignmentId as Id<"territorySalespeople">,
      effectiveTo: date,
      ...(get("replacementProfileId")
        ? { replacementProfileId: get("replacementProfileId") }
        : {}),
      reason,
    });
  }
  return mutations.deactivate({ territoryId, effectiveTo: date, reason });
}

function TerritorySalespersonField({
  territoryId,
  optional = false,
  excludeProfileId,
}: {
  territoryId: string;
  optional?: boolean;
  excludeProfileId?: string;
}) {
  const [search, setSearch] = useState<string | undefined>(undefined);
  const [effectiveDate, setEffectiveDate] = useState("");
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  let asOf: number | undefined;
  try {
    asOf = effectiveDate ? manilaDateToUtcMs(effectiveDate) : undefined;
  } catch {
    // Partial date input is not a valid filter or a submittable date yet.
  }
  const people = useQuery(api.people.queries.list, {
    territoryId,
    ...(asOf === undefined ? {} : { asOf }),
    ...(search ? { q: search } : {}),
    paginationOpts: { numItems: 50, cursor: cursors.at(-1) ?? null },
  });
  return (
    <div className="grid gap-2 sm:col-span-2">
      <FormField label="Effective date">
        <input
          type="date"
          name="effectiveDate"
          required
          value={effectiveDate}
          onChange={(event) => {
            setEffectiveDate(event.target.value);
            setCursors([null]);
          }}
        />
      </FormField>
      <SetupSearch
        label="Search salespeople"
        value={search ?? ""}
        onChange={(value) => {
          setSearch(value);
          setCursors([null]);
        }}
      />
      <FormField
        label={optional ? "New salesperson (optional)" : "Salesperson"}
      >
        <select
          key={`${effectiveDate}:${search ?? ""}:${cursors.at(-1) ?? ""}`}
          name={optional ? "replacementProfileId" : "profileId"}
          required={!optional}
          aria-busy={!people}
          defaultValue=""
        >
          <option value="">
            {optional ? "No new salesperson" : "Select person"}
          </option>
          {people?.page
            .filter((person) => person._id !== excludeProfileId)
            .map((person) => (
              <option key={person._id} value={person._id}>
                {person.name}
              </option>
            ))}
        </select>
      </FormField>
      {optional && (
        <p>Leave blank to remove without assigning a replacement.</p>
      )}
      {!people ? (
        <p>Loading salespeople…</p>
      ) : !people.page.length ? (
        <p>No active people found in this territory’s owning branch.</p>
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

const territoryActionLabel: Record<Action, string> = {
  create: "Add territory",
  edit: "Edit territory",
  transfer: "Move to another branch",
  assign: "Add salesperson",
  end: "Remove salesperson",
  deactivate: "Remove territory",
};
export function TerritoryAdmin() {
  const permissions = useQuery(api.lib.capabilities.currentPermissions, {});
  const canRead = permissions?.capabilities.includes("territory.read") ?? false;
  const canManage =
    permissions?.capabilities.includes("territory.manage") ?? false;
  const [selected, setSelected] = useState<Id<"territories"> | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [removal, setRemoval] = useState({ assignmentId: "", name: "" });
  const [creation, setCreation] = useState<{
    orgUnitId?: string;
    effectiveDate: string;
  }>({ effectiveDate: manilaToday() });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  // SP-0276: one tracker per drawer form; closing the drawer counts as leaving it.
  const formTelemetry = useFormTelemetry(
    `territory_${action === "create" ? "add" : (action ?? "none")}`,
    { mode: action === "create" ? "new" : "edit" },
  );
  const [asOf] = useState(() => Date.now());
  const territories = useQuery(
    api.territories.queries.list,
    canRead ? { allPages: true } : "skip",
  );
  const detail = useQuery(
    api.territories.queries.detail,
    canRead && selected ? { territoryId: selected } : "skip",
  );
  const salespeople = useQuery(
    api.territories.queries.salespeopleAt,
    canRead && selected ? { territoryId: selected, asOf } : "skip",
  );
  const history = useQuery(
    api.territories.queries.ownershipHistory,
    canRead && selected ? { territoryId: selected } : "skip",
  );
  const units = useQuery(api.org.queries.tree, canRead ? { asOf } : "skip");
  const people = useQuery(
    api.people.queries.list,
    canManage ? { paginationOpts: { numItems: 50, cursor: null } } : "skip",
  );
  const availableUnits = units?.filter(
    (unit) =>
      unit.status === "active" && permissions?.scopeUnitIds.includes(unit._id),
  );
  const defaultUnitId =
    availableUnits?.length === 1 ? availableUnits[0]!._id : "";
  const createUnitId = creation.orgUnitId ?? defaultUnitId;
  let createAsOf: number | undefined;
  try {
    createAsOf = manilaDateToUtcMs(creation.effectiveDate);
  } catch {
    // A partial date is not a valid filter yet.
  }
  const mutations = {
    create: useMutation(api.territories.mutations.create),
    edit: useMutation(api.territories.mutations.edit),
    transferOwner: useMutation(api.territories.mutations.transferOwner),
    assignSalesperson: useMutation(api.territories.mutations.assignSalesperson),
    endSalespersonAssignment: useMutation(
      api.territories.mutations.endSalespersonAssignment,
    ),
    deactivate: useMutation(api.territories.mutations.deactivate),
  };
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManage || !action || pending) return;
    setError("");
    setPending(true);
    try {
      await formTelemetry.run(() =>
        performTerritoryAction(
          action,
          new FormData(event.currentTarget),
          mutations,
          selected ?? undefined,
        ),
      );
      setNotice("Saved.");
      setAction(null);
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
  return (
    <Card
      label="Territories"
      count={territories?.page.length}
      icon={<WorkspaceIcon name="field" />}
    >
      <div className="grid min-w-0 grid-cols-1 gap-4">
        {!canRead ? (
          <p>Territory access required.</p>
        ) : (
          <>
            <SetupTable<NonNullable<typeof territories>["page"][number]>
              id="territories"
              noun={{ one: "territory", many: "territories" }}
              rows={territories?.page ?? null}
              rowKey={(r) => r._id}
              load={(signal) =>
                readSetupRows(api.territories.queries.list, {}, signal)
              }
              scope={JSON.stringify(permissions)}
              columns={[
                setupColumn("name", "Territory", (r) => r.name, {
                  primary: true,
                }),
                setupColumn("code", "Code", (r) => r.code),
                setupColumn(
                  "salesperson",
                  "Salesperson",
                  (r) => r.salespersonNames ?? "No salesperson",
                  { filter: true },
                ),
                setupColumn("branch", "Branch", (r) => r.branchName, {
                  filter: true,
                }),
                setupColumn("stores", "Stores", (r) => r.storeCount),
                setupColumn("places", "Places or groups", (r) => r.places),
                setupColumn("channel", "Channel", (r) => r.channel, {
                  filter: true,
                }),
                setupColumn(
                  "type",
                  "Type",
                  (r) =>
                    r.territoryType === "customer_group"
                      ? "Customer group"
                      : "Location",
                  { filter: true },
                ),
                setupColumn("status", "Status", (r) => formatStatus(r.status), {
                  filter: true,
                }),
                setupColumn("effective", "Effective", (r) => r.effectiveFrom, {
                  filter: "date",
                }),
                setupColumn("next", "Next step", (r) =>
                  !r.salespersonNames
                    ? "Assign salesperson"
                    : !r.places
                      ? "Choose places or groups"
                      : "Review stores",
                ),
              ]}
              onRow={(r) => {
                setSelected(r._id);
                setAction(null);
              }}
              onAdd={canManage ? () => setAction("create") : undefined}
              rowEnd={
                canManage
                  ? (r) => (
                      <Button
                        variant="outline"
                        onPress={() => {
                          setSelected(r._id);
                          setAction("edit");
                        }}
                      >
                        Edit
                      </Button>
                    )
                  : undefined
              }
            />
            {detail ? (
              <aside className="grid min-w-0 grid-cols-1 gap-2 break-words rounded border p-3">
                <Button
                  variant="outline"
                  className="min-h-11 justify-self-start"
                  onPress={() => {
                    setSelected(null);
                    setAction(null);
                  }}
                >
                  ← Back to territories
                </Button>
                <h3>{detail.territory.name}</h3>
                <p>
                  Owner:{" "}
                  {units?.find((unit) => unit._id === detail.owner?.orgUnitId)
                    ?.name ?? "Pending"}
                </p>
                <p>
                  Effective {formatManilaDate(detail.territory.effectiveFrom)}
                  {detail.territory.effectiveTo
                    ? ` – ${formatManilaDate(detail.territory.effectiveTo)}`
                    : " onward"}
                </p>
                <p>
                  Channel: {detail.territory.channel || "—"} · Boundary:{" "}
                  {detail.territory.boundaryGeoJson
                    ? "Advisory polygon"
                    : "None"}
                </p>
                <p>
                  Territory type:{" "}
                  {detail.territory.territoryType === "customer_group"
                    ? "Customer group"
                    : "Location"}
                </p>
                <h4>Covered places or groups</h4>
                <SetupRecords
                  id="territory-coverage"
                  noun="Covered places and groups"
                  rows={detail.coverage ?? []}
                  rowKey={(r) => r._id}
                  scope={selected ?? ""}
                  load={async (signal) =>
                    (
                      await readSetupValue(
                        "territories/detail",
                        { territoryId: selected },
                        signal,
                      )
                    ).coverage ?? []
                  }
                  facts={[
                    ["Place or group", (r) => r.name],
                    ["Municipality", (r) => r.municipalityName, true],
                    ["Province", (r) => r.provinceName, true],
                    ["Municipality code", (r) => r.municipalityCode],
                    ["Barangay code", (r) => r.barangayCode],
                    ["Next step", () => "Review coverage"],
                  ]}
                />
                {selected && (
                  <TerritoryStores key={selected} territoryId={selected} />
                )}
                <h4>Ownership history</h4>
                <SetupRecords
                  id="territory-ownership"
                  noun="Ownership history"
                  rows={history ?? null}
                  rowKey={(r) => r._id}
                  scope={selected ?? ""}
                  load={(signal) =>
                    readSetupValue(
                      "territories/ownership-history",
                      { territoryId: selected },
                      signal,
                    )
                  }
                  facts={[
                    [
                      "Branch",
                      (r) => r.orgUnitName ?? "Branch unavailable",
                      true,
                    ],
                    ["Effective", (r) => r.effectiveFrom, "date"],
                    ["Ends", (r) => r.effectiveTo, "date"],
                    ["Reason", (r) => r.reason],
                    ["Next step", () => "Review ownership"],
                  ]}
                />
                <h4>Current salespeople</h4>
                <SetupRecords
                  id="territory-salespeople"
                  noun="Territory salespeople"
                  rows={salespeople ?? null}
                  rowKey={(r) => r._id}
                  scope={selected ?? ""}
                  load={(signal) =>
                    readSetupValue(
                      "territories/salespeople-at",
                      { territoryId: selected },
                      signal,
                    )
                  }
                  facts={[
                    [
                      "Salesperson",
                      (r) =>
                        r.personName ??
                        people?.page.find((p) => p._id === r.profileId)?.name ??
                        "Salesperson unavailable",
                      true,
                    ],
                    [
                      "Assignment",
                      (r) => (r.kind === "secondary" ? "Secondary" : "Primary"),
                      true,
                    ],
                    ["Effective", (r) => r.effectiveFrom, "date"],
                    ["Ends", (r) => r.effectiveTo, "date"],
                    ["Next step", () => "Review assignment"],
                  ]}
                  actions={(row) => (
                    <Button
                      variant="outline"
                      className="h-10"
                      isDisabled={!canManage}
                      onPress={() => {
                        setRemoval({
                          assignmentId: row._id,
                          name:
                            people?.page.find((p) => p._id === row.profileId)
                              ?.name ??
                            row.personName ??
                            "Salesperson unavailable",
                        });
                        setError("");
                        setAction("end");
                      }}
                    >
                      Remove
                    </Button>
                  )}
                />
                <div className="flex flex-wrap gap-2">
                  {(["edit", "transfer", "assign", "deactivate"] as const).map(
                    (choice) => (
                      <Button
                        variant="outline"
                        className="h-10"
                        key={choice}
                        isDisabled={!canManage}
                        onPress={() => setAction(choice)}
                      >
                        {territoryActionLabel[choice]}
                      </Button>
                    ),
                  )}
                </div>
              </aside>
            ) : null}
            <Drawer
              open={!!action && canManage}
              title={action ? territoryActionLabel[action] : "Territory"}
              onClose={() => setAction(null)}
              wide
            >
              {action === "edit" && detail?.territory._id !== selected ? (
                <p role="status">Loading saved details…</p>
              ) : action && canManage ? (
                <form
                  key={`${action}:${selected ?? "new"}`}
                  {...formTelemetry.bind}
                  onSubmit={submit}
                  className="grid gap-3 sm:grid-cols-2"
                >
                  <h3 className="sr-only">{territoryActionLabel[action]}</h3>
                  {(action === "create" || action === "edit") && (
                    <>
                      {action === "create" && (
                        <p className="text-[13px] text-muted sm:col-span-2">
                          The territory reference is generated automatically.
                        </p>
                      )}
                      <FormField label="Name">
                        <Input
                          name="name"
                          required
                          className="border border-border"
                          defaultValue={
                            action === "edit" ? detail?.territory.name : ""
                          }
                        />
                      </FormField>
                      {canManage && (
                        <TerritoryCoverageFields
                          key={`${action}:${selected ?? "new"}`}
                          initial={action === "edit" ? detail : undefined}
                        />
                      )}
                      <TerritoryChannelField
                        key={`channel:${action}:${selected ?? "new"}`}
                        initialValue={
                          action === "edit" ? detail?.territory.channel : ""
                        }
                      />
                      <details className="sm:col-span-2">
                        <summary className="cursor-pointer text-sm font-medium">
                          Map boundary (optional)
                        </summary>
                        <FormField label="Boundary file contents">
                          <textarea
                            name="boundaryGeoJson"
                            defaultValue={
                              action === "edit"
                                ? detail?.territory.boundaryGeoJson
                                : ""
                            }
                          />
                        </FormField>
                      </details>
                    </>
                  )}
                  {(action === "create" || action === "transfer") && (
                    <FormField label="Owning branch">
                      <select
                        name="orgUnitId"
                        required
                        defaultValue={
                          action === "create" ? createUnitId : defaultUnitId
                        }
                        onChange={(event) => {
                          if (action === "create")
                            setCreation((old) => ({
                              ...old,
                              orgUnitId: event.target.value,
                            }));
                        }}
                      >
                        <option value="">Select branch</option>
                        {units
                          ?.filter(
                            (unit) =>
                              unit.status === "active" &&
                              permissions?.scopeUnitIds.includes(unit._id),
                          )
                          .map((unit) => (
                            <option value={unit._id} key={unit._id}>
                              {unit.name} · {unit.code}
                            </option>
                          ))}
                      </select>
                    </FormField>
                  )}
                  {action === "create" && (
                    <TerritoryCreateSalespersonField
                      key={`${createUnitId}:${creation.effectiveDate}`}
                      orgUnitId={createUnitId}
                      asOf={createAsOf}
                    />
                  )}
                  {(action === "assign" || action === "end") && selected && (
                    <TerritorySalespersonField
                      key={`${action}:${selected}:${removal.assignmentId}`}
                      territoryId={selected}
                      optional={action === "end"}
                      excludeProfileId={
                        action === "end"
                          ? salespeople?.find(
                              (row) => row._id === removal.assignmentId,
                            )?.profileId
                          : undefined
                      }
                    />
                  )}
                  {action === "end" && (
                    <div className="grid gap-1">
                      <input
                        type="hidden"
                        name="assignmentId"
                        value={removal.assignmentId}
                      />
                      <p>Remove salesperson: {removal.name}</p>
                    </div>
                  )}
                  {action !== "edit" &&
                    action !== "assign" &&
                    action !== "end" && (
                      <FormField label="Effective date">
                        <input
                          type="date"
                          name="effectiveDate"
                          defaultValue={
                            action === "create"
                              ? creation.effectiveDate
                              : manilaToday()
                          }
                          onChange={(event) => {
                            if (action === "create")
                              setCreation((old) => ({
                                ...old,
                                effectiveDate: event.target.value,
                              }));
                          }}
                          required
                        />
                      </FormField>
                    )}
                  {action === "create" && (
                    <FormField label="End date">
                      <input type="date" name="endDate" />
                    </FormField>
                  )}
                  <TerritoryReasonField />
                  {error && (
                    <p role="alert" className="text-danger">
                      {error}
                    </p>
                  )}
                  <Button
                    type="submit"
                    isPending={pending}
                    isDisabled={action === "end" && !removal.assignmentId}
                  >
                    Save
                  </Button>
                  <Button
                    variant="outline"
                    className="h-10"
                    type="button"
                    onPress={() => setAction(null)}
                  >
                    Cancel
                  </Button>
                </form>
              ) : null}
            </Drawer>
            {notice && <p role="status">{notice}</p>}
            {error && !action && <p role="alert">{error}</p>}
          </>
        )}
      </div>
    </Card>
  );
}
