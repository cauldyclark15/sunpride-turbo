"use client";
import { Card, FormField, WorkspaceIcon } from "@sunpride/ui";
import { Button } from "@heroui/react";
import { api } from "./master-data/api";
import type { Id } from "./master-data/model";
import { useMutation, useQuery } from "./master-data/api";
import type { FunctionArgs } from "./master-data/api";
import { useEffect, useState, type FormEvent } from "react";
import { SetupTable, setupColumn } from "./list-page/setup-table";
import { readSetupRows } from "./list-page/setup-reader";
import { setTableLocation } from "./list-page/table-location";
import { useSetupParam } from "./master-data/location";
import {
  formatManilaDate,
  futureManilaDateToUtcMs,
  manilaDateToUtcMs,
} from "../lib/manila-date";

type Choice = Omit<
  FunctionArgs<typeof api.outlets.assignments.assign>,
  "effectiveFrom" | "reason"
>;
type Actions = {
  assign: (
    args: FunctionArgs<typeof api.outlets.assignments.assign>,
  ) => Promise<unknown>;
  batchAssign: (
    args: FunctionArgs<typeof api.outlets.assignments.batchAssign>,
  ) => Promise<unknown>;
  reorder: (
    args: FunctionArgs<typeof api.outlets.assignments.reorder>,
  ) => Promise<unknown>;
};
export async function performAssignmentAction(
  action: "assign" | "bulk" | "reorder",
  data: Pick<FormData, "get">,
  actions: Actions,
  selection: Id<"outlets">[],
  routeOrder: Id<"outlets">[],
) {
  const get = (key: string) => String(data.get(key) ?? "").trim();
  const reason = get("reason");
  const effectiveFrom = futureManilaDateToUtcMs(get("effectiveDate"));
  if (action === "reorder") {
    if (!get("routeId") || !routeOrder.length)
      throw new Error("Select a route with stops");
    return actions.reorder({
      routeId: get("routeId") as Id<"routes">,
      outletIds: routeOrder,
      effectiveFrom,
      reason,
    });
  }
  if (!get("territoryId")) throw new Error("Select a territory");
  const routeId = get("routeId") as Id<"routes">;
  const sequence = get("sequence") ? Number(get("sequence")) : undefined;
  const target: Omit<Choice, "outletId"> = {
    territoryId: get("territoryId") as Id<"territories">,
    ...(routeId ? { routeId, sequence } : {}),
  };
  if (action === "bulk") {
    if (!selection.length)
      throw new Error("Select outlets for bulk reassignment");
    if (routeId && sequence === undefined)
      throw new Error("Starting sequence required");
    return actions.batchAssign({
      assignments: selection.map((outletId, i) => ({
        ...target,
        outletId,
        ...(routeId ? { sequence: sequence! + i } : {}),
      })),
      effectiveFrom,
      reason,
    });
  }
  if (!selection.length) throw new Error("Select an outlet");
  return actions.assign({
    ...target,
    outletId: selection[0]!,
    effectiveFrom,
    reason,
  });
}
export function OutletAssignments() {
  const onlyUnassigned = useSetupParam("unassigned") === "true";
  useEffect(() => {
    if (onlyUnassigned)
      setTableLocation({
        unassigned: null,
        "assignments.territory": "Unassigned",
        "assignments.page": null,
      });
  }, [onlyUnassigned]);
  const permissions = useQuery(api.lib.capabilities.currentPermissions, {});
  const canRead = permissions?.capabilities.includes("outlet.read") ?? false;
  const canRoute = permissions?.capabilities.includes("route.read") ?? false;
  const canAssign =
    permissions?.capabilities.includes("outlet.assign") ?? false;
  const [territoryId, setTerritoryId] = useState<Id<"territories"> | null>(
    null,
  );
  const [routeId, setRouteId] = useState<Id<"routes"> | null>(null);
  const [selected, setSelected] = useState<Id<"outlets">[]>([]);
  const [outletId, setOutletId] = useState<Id<"outlets"> | null>(null);
  const [order, setOrder] = useState<Id<"outlets">[] | null>(null);
  const [previewDate, setPreviewDate] = useState("");
  const asOf = previewDate ? manilaDateToUtcMs(previewDate) : undefined;
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const territories = useQuery(
    api.territories.queries.list,
    canRead ? { allPages: true } : "skip",
  );
  const routes = useQuery(
    api.territories.routes.list,
    canRoute && territoryId ? { territoryId, allPages: true } : "skip",
  );
  const outlets = useQuery(
    api.outlets.queries.list,
    canRead ? { allPages: true } : "skip",
  );
  const stops = useQuery(
    api.outlets.assignments.routeStops,
    canRead && canRoute && routeId ? { routeId, asOf } : "skip",
  );
  const roster = useQuery(
    api.outlets.assignments.territoryRoster,
    canRead && territoryId ? { territoryId, asOf } : "skip",
  );
  const history = useQuery(
    api.outlets.assignments.history,
    canRead && outletId ? { outletId } : "skip",
  );
  const assign = useMutation(api.outlets.assignments.assign);
  const batchAssign = useMutation(api.outlets.assignments.batchAssign);
  const reorder = useMutation(api.outlets.assignments.reorder);
  const currentOrder = order ?? stops?.map((row) => row.outletId) ?? [];
  async function submit(
    event: FormEvent<HTMLFormElement>,
    action: "assign" | "bulk" | "reorder",
  ) {
    event.preventDefault();
    if (!canAssign || pending) return;
    setPending(true);
    setError("");
    setNotice("");
    try {
      await performAssignmentAction(
        action,
        new FormData(event.currentTarget),
        { assign, batchAssign, reorder },
        action === "assign" ? (outletId ? [outletId] : []) : selected,
        currentOrder,
      );
      setOrder(null);
      setNotice("Assignment saved.");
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
    <Card label="Assignments" icon={<WorkspaceIcon name="field" />}>
      <div className="grid gap-4">
        {!canRead ? (
          <p>Outlet read access required.</p>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <FormField label="Preview date">
                <input
                  type="date"
                  value={previewDate}
                  onChange={(event) => {
                    setPreviewDate(event.target.value);
                    setOrder(null);
                  }}
                />
              </FormField>
              <FormField label="Territory">
                <select
                  aria-label="Assignment territory"
                  value={territoryId ?? ""}
                  onChange={(e) => {
                    setTerritoryId(
                      (e.target.value as Id<"territories">) || null,
                    );
                    setRouteId(null);
                    setOrder(null);
                  }}
                >
                  <option value="">Select territory</option>
                  {territories?.page.map((t) => (
                    <option key={t._id} value={t._id}>
                      {t.name} · {t.code}
                    </option>
                  ))}
                </select>
              </FormField>
              {canRoute && (
                <FormField label="Route">
                  <select
                    aria-label="Assignment route"
                    value={routeId ?? ""}
                    onChange={(e) => {
                      setRouteId((e.target.value as Id<"routes">) || null);
                      setOrder(null);
                    }}
                  >
                    <option value="">No route (territory only)</option>
                    {routes?.page.map((r) => (
                      <option key={r._id} value={r._id}>
                        {r.name} · {r.code}
                      </option>
                    ))}
                  </select>
                </FormField>
              )}
            </div>
            <h3 className="text-[11px] font-medium uppercase tracking-wide text-muted">
              Outlets
            </h3>
            <SetupTable<NonNullable<typeof outlets>["page"][number]>
              id="assignments"
              noun={{ one: "store", many: "stores" }}
              rows={outlets?.page ?? null}
              rowKey={(r) => r._id}
              load={(signal) =>
                readSetupRows(api.outlets.queries.list, {}, signal)
              }
              scope={JSON.stringify(permissions)}
              columns={[
                setupColumn("name", "Store", (r) => r.name, { primary: true }),
                setupColumn("code", "Code", (r) => r.code),
                setupColumn(
                  "territory",
                  "Territory",
                  (r) => r.territoryName ?? "Unassigned",
                  { filter: true },
                ),
                setupColumn(
                  "route",
                  "Route",
                  (r) => r.routeName ?? "No route",
                  { filter: true },
                ),
                setupColumn("channel", "Channel", (r) => r.channel, {
                  filter: true,
                }),
                setupColumn(
                  "status",
                  "Status",
                  (r) => r.status.replace(/^./, (v) => v.toUpperCase()),
                  { filter: true },
                ),
                setupColumn("address", "Address", (r) => r.address),
                setupColumn("next", "Next step", (r) =>
                  !r.territoryName
                    ? "Assign territory"
                    : !r.routeName
                      ? "Choose route"
                      : "Review assignment",
                ),
              ]}
              onRow={(r) => setOutletId(r._id)}
              rowEnd={
                canAssign
                  ? (r) => (
                      <Button
                        variant="outline"
                        onPress={() => {
                          setOutletId(r._id);
                          setSelected([r._id]);
                          document
                            .getElementById("assignment-form")
                            ?.scrollIntoView({ block: "center" });
                        }}
                      >
                        Assign
                      </Button>
                    )
                  : undefined
              }
              bulkActions={
                canAssign
                  ? [
                      {
                        label: "Assign stores",
                        run: (rows) => {
                          setSelected(rows.map((r) => r._id));
                          setOutletId(rows[0]?._id ?? null);
                          document
                            .getElementById("assignment-form")
                            ?.scrollIntoView({ block: "center" });
                        },
                      },
                    ]
                  : []
              }
            />
            {outletId && (
              <>
                <h3 className="text-[11px] font-medium uppercase tracking-wide text-muted">
                  Assignment history
                </h3>
                <ol className="grid gap-1 text-[13px] text-muted">
                  {history?.map((row) => (
                    <li key={row._id}>
                      {formatManilaDate(row.effectiveFrom)} –{" "}
                      {row.effectiveTo
                        ? formatManilaDate(row.effectiveTo)
                        : "Current"}{" "}
                      · {row.territoryName ?? "Territory unavailable"} /{" "}
                      {row.routeName ?? "no route"} · {row.sequence ?? "—"} ·{" "}
                      {row.actorName ?? "Office user"}: {row.reason}
                    </li>
                  ))}
                </ol>
              </>
            )}
            {territoryId && (
              <>
                <h3 className="text-[11px] font-medium uppercase tracking-wide text-muted">
                  Territory roster
                </h3>
                <ul>
                  {roster?.map((row) => (
                    <li key={row._id}>
                      {row.outletName ?? "Store unavailable"} ·{" "}
                      {row.routeName ?? "no route"} · {row.sequence ?? "—"}
                    </li>
                  ))}
                </ul>
              </>
            )}
            {routeId && (
              <>
                <h3 className="text-[11px] font-medium uppercase tracking-wide text-muted">
                  Route stops
                </h3>
                <ol>
                  {currentOrder.map((id, i) => (
                    <li key={id}>
                      {i + 1}.{" "}
                      {outlets?.page.find((o) => o._id === id)?.name ??
                        stops?.find((row) => row.outletId === id)?.outletName ??
                        "Store unavailable"}{" "}
                      <Button
                        variant="outline"
                        className="h-10"
                        isDisabled={!canAssign || i === 0}
                        onPress={() =>
                          setOrder((old) => {
                            const next = [
                              ...(old ??
                                stops?.map((row) => row.outletId) ??
                                []),
                            ];
                            [next[i - 1], next[i]] = [next[i]!, next[i - 1]!];
                            return next;
                          })
                        }
                      >
                        Up
                      </Button>{" "}
                      <Button
                        variant="outline"
                        className="h-10"
                        isDisabled={!canAssign || i === currentOrder.length - 1}
                        onPress={() =>
                          setOrder((old) => {
                            const next = [
                              ...(old ??
                                stops?.map((row) => row.outletId) ??
                                []),
                            ];
                            [next[i + 1], next[i]] = [next[i]!, next[i + 1]!];
                            return next;
                          })
                        }
                      >
                        Down
                      </Button>
                    </li>
                  ))}
                </ol>
              </>
            )}
            {canAssign && (
              <form
                data-telemetry-id="outlet_assignments"
                id="assignment-form"
                className="grid gap-3 border-t border-separator pt-4"
                onSubmit={(e) =>
                  void submit(
                    e,
                    ((e.nativeEvent as SubmitEvent).submitter?.getAttribute(
                      "data-action",
                    ) as "assign" | "bulk" | "reorder") || "assign",
                  )
                }
              >
                <input
                  type="hidden"
                  name="territoryId"
                  value={territoryId ?? ""}
                />
                <input type="hidden" name="routeId" value={routeId ?? ""} />
                <h3 className="text-[11px] font-medium uppercase tracking-wide text-muted">
                  Assign outlets
                </h3>
                <p>{selected.length} stores chosen</p>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <FormField label="Starting sequence">
                    <input name="sequence" type="number" min="1" />
                  </FormField>
                  <FormField label="Effective date">
                    <input name="effectiveDate" type="date" required />
                  </FormField>
                  <FormField label="Reason">
                    <input name="reason" />
                  </FormField>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="submit"
                    variant="primary"
                    data-action="assign"
                    isDisabled={!outletId || !territoryId || pending}
                  >
                    Assign selected
                  </Button>
                  <Button
                    type="submit"
                    variant="outline"
                    data-action="bulk"
                    isDisabled={!selected.length || !territoryId || pending}
                  >
                    Reassign selected
                  </Button>
                  <Button
                    type="submit"
                    variant="outline"
                    data-action="reorder"
                    isDisabled={!routeId || !currentOrder.length || pending}
                  >
                    Save stop order
                  </Button>
                  {!outletId && !selected.length && (
                    <span className="text-[13px] text-muted">
                      Select outlets to assign
                    </span>
                  )}
                </div>
              </form>
            )}
            {error && <p role="alert">{error}</p>}
            {notice && <p role="status">{notice}</p>}
          </>
        )}
      </div>
    </Card>
  );
}
