"use client";
import { formatStatus } from "../lib/format";
import { Button, Input } from "@heroui/react";
import { Card, FormField, WorkspaceIcon } from "@sunpride/ui";
import { api } from "./master-data/api";
import type { Id } from "./master-data/model";
import { useMutation, useQuery } from "./master-data/api";
import type { FunctionArgs } from "./master-data/api";
import { useEffect, useState, type FormEvent } from "react";
import { formatManilaDate, futureManilaDateToUtcMs } from "../lib/manila-date";
import { SetupTable, setupColumn } from "./list-page/setup-table";
import { readSetupRows, readSetupValue } from "./list-page/setup-reader";
import { SetupRecords } from "./list-page/setup-records";
import { useSetupParam } from "./master-data/location";
import { setTableLocation } from "./list-page/table-location";
import { Drawer } from "./cockpit/kit/drawer";
import { useFormTelemetry } from "../lib/telemetry";

type Action =
  "create" | "edit" | "move" | "duplicate" | "assign" | "end" | "deactivate";
type Mutations = {
  create: (
    args: FunctionArgs<typeof api.territories.routes.create>,
  ) => Promise<unknown>;
  edit: (
    args: FunctionArgs<typeof api.territories.routes.edit>,
  ) => Promise<unknown>;
  move: (
    args: FunctionArgs<typeof api.territories.routes.move>,
  ) => Promise<unknown>;
  duplicateTemplate: (
    args: FunctionArgs<typeof api.territories.routes.duplicateTemplate>,
  ) => Promise<unknown>;
  assignSalesperson: (
    args: FunctionArgs<typeof api.territories.routes.assignSalesperson>,
  ) => Promise<unknown>;
  endSalespersonAssignment: (
    args: FunctionArgs<typeof api.territories.routes.endSalespersonAssignment>,
  ) => Promise<unknown>;
  deactivate: (
    args: FunctionArgs<typeof api.territories.routes.deactivate>,
  ) => Promise<unknown>;
};
export async function performRouteAction(
  action: Action,
  data: Pick<FormData, "get" | "getAll">,
  mutations: Mutations,
  routeId?: Id<"routes">,
  territoryId?: Id<"territories">,
) {
  const get = (key: string) => String(data.get(key) ?? "").trim();
  const reason = get("reason");
  const selectedTerritory = (get("territoryId") || territoryId) as
    Id<"territories"> | undefined;
  if (action === "edit") {
    if (!routeId) throw new Error("Select a route");
    return mutations.edit({
      routeId,
      name: get("name"),
      weekdayTemplate: data.getAll("weekday").map(Number),
      cycleDays: get("cycleDays") ? Number(get("cycleDays")) : undefined,
      reason,
    });
  }
  const date = futureManilaDateToUtcMs(get("effectiveDate"));
  if (action === "create") {
    if (!selectedTerritory) throw new Error("Select a territory");
    return mutations.create({
      territoryId: selectedTerritory,
      code: get("code"),
      name: get("name"),
      effectiveFrom: date,
      ...(get("endDate")
        ? { effectiveTo: futureManilaDateToUtcMs(get("endDate")) }
        : {}),
      weekdayTemplate: data.getAll("weekday").map(Number),
      cycleDays: get("cycleDays") ? Number(get("cycleDays")) : undefined,
      reason,
    });
  }
  if (!routeId) throw new Error("Select a route");
  if (action === "move" || action === "duplicate") {
    if (!selectedTerritory) throw new Error("Select a territory");
    return action === "move"
      ? mutations.move({
          routeId,
          territoryId: selectedTerritory,
          effectiveFrom: date,
          reason,
        })
      : mutations.duplicateTemplate({
          routeId,
          territoryId: selectedTerritory,
          code: get("code"),
          name: get("name"),
          effectiveFrom: date,
          reason,
        });
  }
  if (action === "assign")
    return mutations.assignSalesperson({
      routeId,
      profileId: get("profileId") as Id<"profiles">,
      primary: get("primary") === "on",
      effectiveFrom: date,
      reason,
    });
  if (action === "end") {
    const assignmentId = get("assignmentId");
    if (!assignmentId) throw new Error("Select a salesperson to remove.");
    return mutations.endSalespersonAssignment({
      assignmentId: assignmentId as Id<"routeSalespeople">,
      effectiveTo: date,
      reason,
    });
  }
  return mutations.deactivate({ routeId, effectiveTo: date, reason });
}
const routeActionLabel: Record<Action, string> = {
  create: "Add route",
  edit: "Edit route",
  move: "Move to another territory",
  duplicate: "Copy route",
  assign: "Add salesperson",
  end: "Remove salesperson",
  deactivate: "Remove route",
};
export function RouteAdmin() {
  const unassigned = useSetupParam("unassigned") === "true";
  useEffect(() => {
    if (unassigned)
      setTableLocation({
        unassigned: null,
        "routes.territory": "No territory",
        "routes.page": null,
      });
  }, [unassigned]);
  const permissions = useQuery(api.lib.capabilities.currentPermissions, {});
  const canRead = permissions?.capabilities.includes("route.read") ?? false;
  const canManage = permissions?.capabilities.includes("route.manage") ?? false;
  const [territoryId] = useState<Id<"territories"> | null>(null);
  const [selected, setSelected] = useState<Id<"routes"> | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [removal, setRemoval] = useState({ assignmentId: "", name: "" });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  // SP-0276: one tracker per drawer form; closing the drawer counts as leaving it.
  const formTelemetry = useFormTelemetry(
    `route_${action === "create" ? "add" : (action ?? "none")}`,
    { mode: action === "create" ? "new" : "edit" },
  );
  const territories = useQuery(
    api.territories.queries.list,
    canRead ? { paginationOpts: { numItems: 100, cursor: null } } : "skip",
  );
  const routes = useQuery(
    api.territories.routes.list,
    canRead ? { allPages: true } : "skip",
  );
  const detail = useQuery(
    api.territories.routes.detail,
    canRead && selected ? { routeId: selected } : "skip",
  );
  const history = useQuery(
    api.territories.routes.history,
    canRead && selected ? { routeId: selected } : "skip",
  );
  const people = useQuery(
    api.people.queries.list,
    canManage ? { paginationOpts: { numItems: 50, cursor: null } } : "skip",
  );
  const mutations = {
    create: useMutation(api.territories.routes.create),
    edit: useMutation(api.territories.routes.edit),
    move: useMutation(api.territories.routes.move),
    duplicateTemplate: useMutation(api.territories.routes.duplicateTemplate),
    assignSalesperson: useMutation(api.territories.routes.assignSalesperson),
    endSalespersonAssignment: useMutation(
      api.territories.routes.endSalespersonAssignment,
    ),
    deactivate: useMutation(api.territories.routes.deactivate),
  };
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!action || !canManage || pending) return;
    setError("");
    setPending(true);
    try {
      await formTelemetry.run(() =>
        performRouteAction(
          action,
          new FormData(event.currentTarget),
          mutations,
          selected ?? undefined,
          territoryId ?? undefined,
        ),
      );
      setAction(null);
      setNotice("Saved.");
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
    <Card label="Routes" icon={<WorkspaceIcon name="field" />}>
      <div className="grid gap-4">
        {!canRead ? (
          <p>Route access required.</p>
        ) : (
          <>
            <SetupTable<NonNullable<typeof routes>["page"][number]>
              id="routes"
              noun={{ one: "route", many: "routes" }}
              rows={routes?.page ?? null}
              rowKey={(r) => r._id}
              load={(signal) =>
                readSetupRows(api.territories.routes.list, {}, signal)
              }
              scope={JSON.stringify(permissions)}
              columns={[
                setupColumn("name", "Route", (r) => r.name, { primary: true }),
                setupColumn("code", "Code", (r) => r.code),
                setupColumn(
                  "territory",
                  "Territory",
                  (r) => r.territoryName ?? "No territory",
                  { filter: true },
                ),
                setupColumn("branch", "Branch", (r) => r.branchName, {
                  filter: true,
                }),
                setupColumn(
                  "salesperson",
                  "Salesperson",
                  (r) => r.salespersonNames ?? "No salesperson",
                  { filter: true },
                ),
                setupColumn("stores", "Stores", (r) => r.storeCount),
                setupColumn("cycle", "Cycle days", (r) => r.cycleDays),
                setupColumn("status", "Status", (r) => formatStatus(r.status), {
                  filter: true,
                }),
                setupColumn("effective", "Effective", (r) => r.effectiveFrom, {
                  filter: "date",
                }),
                setupColumn("next", "Next step", (r) =>
                  !r.salespersonNames ? "Assign salesperson" : "Review stops",
                ),
              ]}
              onRow={(r) => {
                setSelected(r._id);
                setAction(null);
              }}
              onAdd={
                canManage
                  ? () => {
                      setAction("create");
                      setError("");
                    }
                  : undefined
              }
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
            {detail && (
              <aside className="grid gap-2 rounded border p-3">
                <h3>
                  {detail.route.name} · {detail.route.code}
                </h3>
                <p>
                  Territory:{" "}
                  {territories?.page.find(
                    (t) => t._id === detail.territory?.territoryId,
                  )?.name ?? "Territory unavailable"}
                </p>
                <p>
                  Effective {formatManilaDate(detail.route.effectiveFrom)}
                  {detail.route.effectiveTo
                    ? ` – ${formatManilaDate(detail.route.effectiveTo)}`
                    : " onward"}
                </p>
                <p>
                  Weekdays: {detail.route.weekdayTemplate?.join(", ") || "none"}{" "}
                  · Cycle: {detail.route.cycleDays ?? "none"} days
                </p>
                <h4>Association history</h4>
                <SetupRecords
                  id="route-territories"
                  noun="Association history"
                  rows={history?.territories ?? null}
                  rowKey={(r) => r._id}
                  scope={selected ?? ""}
                  load={async (signal) =>
                    (
                      await readSetupValue(
                        "territories/routes/history",
                        { routeId: selected },
                        signal,
                      )
                    ).territories
                  }
                  facts={[
                    [
                      "Territory",
                      (r) => r.territoryName ?? "Territory unavailable",
                      true,
                    ],
                    ["Effective", (r) => r.effectiveFrom, "date"],
                    ["Ends", (r) => r.effectiveTo, "date"],
                    ["Reason", (r) => r.reason],
                    ["Next step", () => "Review association"],
                  ]}
                />
                <h4>Salespeople</h4>
                <SetupRecords
                  id="route-salespeople"
                  noun="Route salespeople"
                  rows={detail.salespeople}
                  rowKey={(r) => r._id}
                  scope={selected ?? ""}
                  load={async (signal) =>
                    (
                      await readSetupValue(
                        "territories/routes/detail",
                        { routeId: selected },
                        signal,
                      )
                    ).salespeople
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
                      (r) => (r.primary ? "Primary" : "Secondary"),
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
                  {(
                    [
                      "edit",
                      "move",
                      "duplicate",
                      "assign",
                      "deactivate",
                    ] as const
                  ).map((choice) => (
                    <Button
                      variant="outline"
                      className="h-10"
                      key={choice}
                      isDisabled={!canManage}
                      onPress={() => setAction(choice)}
                    >
                      {routeActionLabel[choice]}
                    </Button>
                  ))}
                </div>
              </aside>
            )}
            <Drawer
              open={!!action && canManage}
              title={action ? routeActionLabel[action] : "Route"}
              onClose={() => setAction(null)}
              wide
            >
              {action === "edit" && detail?.route._id !== selected && (
                <p role="status">Loading saved details…</p>
              )}
              {action &&
                canManage &&
                (action !== "edit" || detail?.route._id === selected) && (
                  <form
                    key={`${action}:${selected ?? "new"}`}
                    {...formTelemetry.bind}
                    onSubmit={submit}
                    className="grid gap-3 sm:grid-cols-2"
                  >
                    <h3 className="sr-only">{routeActionLabel[action]}</h3>
                    {action === "create" && (
                      <FormField label="Territory">
                        <select
                          name="territoryId"
                          required
                          defaultValue={territoryId ?? ""}
                        >
                          <option value="">Pick a territory</option>
                          {territories?.page.map((t) => (
                            <option key={t._id} value={t._id}>
                              {t.name} · {t.code}
                            </option>
                          ))}
                        </select>
                      </FormField>
                    )}
                    {(action === "create" || action === "duplicate") && (
                      <FormField label="Code">
                        <Input name="code" required />
                      </FormField>
                    )}
                    {(["create", "edit", "duplicate"] as Action[]).includes(
                      action,
                    ) && (
                      <FormField label="Name">
                        <Input
                          name="name"
                          required
                          defaultValue={
                            action === "edit" ? detail?.route.name : ""
                          }
                        />
                      </FormField>
                    )}
                    {(action === "create" || action === "edit") && (
                      <>
                        <fieldset>
                          <legend>Weekday template (Monday=1)</legend>
                          {[1, 2, 3, 4, 5, 6, 7].map((day) => (
                            <label key={day} className="mr-3">
                              <input
                                type="checkbox"
                                name="weekday"
                                value={day}
                                defaultChecked={
                                  action === "edit" &&
                                  detail?.route.weekdayTemplate?.includes(day)
                                }
                              />{" "}
                              {day}
                            </label>
                          ))}
                        </fieldset>
                        <FormField label="Cycle days (optional, 1–366)">
                          <input
                            name="cycleDays"
                            type="number"
                            min="1"
                            max="366"
                            defaultValue={
                              action === "edit"
                                ? detail?.route.cycleDays
                                : undefined
                            }
                          />
                        </FormField>
                      </>
                    )}
                    {(action === "move" || action === "duplicate") && (
                      <FormField label="Destination territory">
                        <select name="territoryId" required>
                          <option value="">Select territory</option>
                          {territories?.page.map((t) => (
                            <option key={t._id} value={t._id}>
                              {t.name} · {t.code}
                            </option>
                          ))}
                        </select>
                      </FormField>
                    )}
                    {action === "assign" && (
                      <>
                        <FormField label="Salesperson">
                          <select name="profileId" required>
                            <option value="">Select person</option>
                            {people?.page
                              .filter(
                                (p) =>
                                  p.status === "active" &&
                                  p.orgUnitId &&
                                  permissions?.scopeUnitIds.includes(
                                    p.orgUnitId,
                                  ),
                              )
                              .map((p) => (
                                <option key={p._id} value={p._id}>
                                  {p.name}
                                </option>
                              ))}
                          </select>
                        </FormField>
                        <label>
                          <input
                            type="checkbox"
                            name="primary"
                            defaultChecked
                          />{" "}
                          Primary owner
                        </label>
                      </>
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
                    {action !== "edit" && (
                      <FormField label="Effective date">
                        <input type="date" name="effectiveDate" required />
                      </FormField>
                    )}
                    {action === "create" && (
                      <FormField label="End date">
                        <input type="date" name="endDate" />
                      </FormField>
                    )}
                    <FormField label="Reason (optional)">
                      <textarea name="reason" />
                    </FormField>
                    {error && (
                      <p role="alert" className="text-danger">
                        {error}
                      </p>
                    )}
                    <Button
                      type="submit"
                      variant="primary"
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
                )}
            </Drawer>
            {notice && <p role="status">{notice}</p>}
            {error && !action && <p role="alert">{error}</p>}
          </>
        )}
      </div>
    </Card>
  );
}
