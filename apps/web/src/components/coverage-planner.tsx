"use client";

import { StopWorkPlanner, StoreWorkChannelPicker } from "./store-work";
import {
  NonVisitActivityPicker,
  useNonVisitActivities,
} from "./non-visit-activities";
import { countOf, formatStatus } from "../lib/format";

import { Button } from "@heroui/react";
import { Card, FormField, StatusPill, WorkspaceIcon } from "@sunpride/ui";
import { api } from "./coverage-model";
import type { Doc, Id } from "./coverage-model";
import { useCoverageMutation, useCoverageQuery } from "./coverage-data";
import type { FunctionArgs, FunctionReturnType } from "./coverage-model";
import { useEffect, useState } from "react";
import { CoverageGrid } from "./coverage-grid";
import { MonthlyPlotting } from "./monthly-plotting";
import { nextPlanningMonth } from "../lib/monthly-plotting";
import {
  DailyPlanRoutes,
  WeeklyPlanReview,
  planningFrequencyGaps,
} from "./monthly-plan-routes";
import { currentManilaDate, manilaInstantDate } from "../lib/coverage-calendar";
import { formatManilaDate, manilaDateToUtcMs } from "../lib/manila-date";

const secondaryAction =
  "h-10 rounded-[10px] border border-border bg-surface px-3 text-sm text-foreground";
type Outlet = FunctionArgs<
  typeof api.coverage.plans.saveOutlets
>["outlets"][number];
type Slot = FunctionArgs<typeof api.coverage.plans.saveSlots>["slots"][number];
type Detail = FunctionReturnType<typeof api.coverage.plans.detail>;
const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const cadenceNumbers = [
  { key: "weekOrdinal", label: "Ordinal", min: 1, max: 5 },
  { key: "priority", label: "Priority", min: 0 },
  { key: "expectedDurationMinutes", label: "Duration", min: 1 },
  { key: "sequence", label: "Stop order", min: 1 },
] as const;
const cadenceText = [
  { key: "anchorLocalDate", label: "Anchor", type: "date" },
  { key: "customLocalDates", label: "Custom dates", type: "text" },
  { key: "visitWindow", label: "Visit window", type: "text" },
  { key: "requiredObjectives", label: "Outlet objectives", type: "text" },
] as const;
const csv = (text: string) =>
  text
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);

export async function saveCoverageOutlets(
  planId: Id<"coveragePlans">,
  outlets: Outlet[],
  save: (
    args: FunctionArgs<typeof api.coverage.plans.saveOutlets>,
  ) => Promise<unknown>,
) {
  for (const outlet of outlets) {
    for (const date of [
      ...outlet.customLocalDates,
      ...(outlet.anchorLocalDate ? [outlet.anchorLocalDate] : []),
    ]) {
      if (!date.match(/^\d{4}-\d{2}-\d{2}$/))
        throw new Error("Invalid outlet date");
      manilaDateToUtcMs(date);
    }
  }
  return save({ planId, outlets });
}

export async function saveCoverageSlots(
  planId: Id<"coveragePlans">,
  slots: Slot[],
  save: (
    args: FunctionArgs<typeof api.coverage.plans.saveSlots>,
  ) => Promise<unknown>,
) {
  for (const slot of slots) {
    if (slot.kind === "outlet_visit" && !slot.storeWork?.activities.length)
      throw new Error(
        `${slot.serviceDate}: choose at least one activity for every store card before saving or submitting`,
      );
    manilaDateToUtcMs(slot.serviceDate);
    if (!Number.isSafeInteger(slot.sequence) || slot.sequence < 1)
      throw new Error("Sequence must be positive");
  }
  return save({ planId, slots });
}

/** One line instead of a 75-line list; the names open on request. */
export function frequencyGapSummary(n: number): string {
  return `${countOf(n, "customer")} below the required visits`;
}

export function saveCoverageAssignment(
  planId: Id<"coveragePlans">,
  fromDate: string,
  toDate: string,
  reason: string,
  save: (
    args: FunctionArgs<typeof api.coverage.plans.setAssignment>,
  ) => Promise<unknown>,
) {
  const effectiveFrom = manilaDateToUtcMs(fromDate);
  const effectiveTo = manilaDateToUtcMs(toDate);
  if (effectiveTo <= effectiveFrom)
    throw new Error("End date must follow start date");
  return save({ planId, effectiveFrom, effectiveTo, reason: reason.trim() });
}

/** One write preserves grid edits through save/submit and query refreshes. */
export async function saveCoverageDraft(
  planId: Id<"coveragePlans">,
  outlets: Outlet[],
  slots: Slot[],
  submit: boolean,
  save: (
    args: FunctionArgs<typeof api.coverage.plans.saveDraft>,
  ) => Promise<unknown>,
) {
  await saveCoverageOutlets(planId, outlets, async () => {});
  await saveCoverageSlots(planId, slots, async () => {});
  return save({ planId, outlets, slots, submit });
}

export function submitCoveragePlan(
  planId: Id<"coveragePlans">,
  submit: (
    args: FunctionArgs<typeof api.coverage.plans.submit>,
  ) => Promise<unknown>,
) {
  return submit({ planId });
}

export function reviseCoveragePlan(
  planId: Id<"coveragePlans">,
  effectiveFromDate: string,
  reason: string,
  revise: (
    args: FunctionArgs<typeof api.coverage.plans.createRevision>,
  ) => Promise<Doc<"coveragePlans">>,
) {
  manilaDateToUtcMs(effectiveFromDate);
  return revise({ planId, effectiveFromDate, reason: reason.trim() });
}
const inputOutlet = (row: Doc<"coveragePlanOutlets">): Outlet => ({
  outletId: row.outletId,
  territoryId: row.territoryId,
  ...(row.routeId ? { routeId: row.routeId } : {}),
  frequency: row.frequency,
  ...(row.anchorLocalDate ? { anchorLocalDate: row.anchorLocalDate } : {}),
  ...(row.weekOrdinal ? { weekOrdinal: row.weekOrdinal } : {}),
  preferredWeekdays: row.preferredWeekdays,
  customLocalDates: row.customLocalDates,
  ...(row.sequence ? { sequence: row.sequence } : {}),
  priority: row.priority,
  expectedDurationMinutes: row.expectedDurationMinutes,
  requiredObjectives: row.requiredObjectives,
  ...(row.visitWindow ? { visitWindow: row.visitWindow } : {}),
});
const inputSlot = (row: Doc<"coveragePlanSlots">): Slot => ({
  ...(row.storeWork ? { storeWork: row.storeWork } : {}),
  slotKey: row.slotKey,
  serviceDate: row.serviceDate,
  kind: row.kind,
  ...(row.outletId ? { outletId: row.outletId } : {}),
  ...(row.routeId ? { routeId: row.routeId } : {}),
  ...(row.activityKind ? { activityKind: row.activityKind } : {}),
  ...(row.namedTruckRef ? { namedTruckRef: row.namedTruckRef } : {}),
  requiredObjectives: row.requiredObjectives,
  intents: row.intents,
  sequence: row.sequence,
  expectedDurationMinutes: row.expectedDurationMinutes,
});

/** Standalone, deliberately unmounted until the Sales Force workspace integration. */
export function CoveragePlanner({
  initialMonth,
  initialPersonId,
  initialPlanId,
  onSelectionChange,
}: {
  initialMonth?: string;
  initialPersonId?: string;
  initialPlanId?: string;
  /** Mirrors month, person and opened plan into the page URL (WEB-113/114). */
  onSelectionChange?: (selection: {
    month: string;
    personId: string | null;
    planId: string | null;
  }) => void;
} = {}) {
  const permissions = useCoverageQuery(
    api.lib.capabilities.currentPermissions,
    {},
  );
  const profile = useCoverageQuery(api.domains.profiles.current, {});
  const canRead = permissions?.capabilities.includes("mcp.read") ?? false;
  const canPlan = permissions?.capabilities.includes("mcp.plan") ?? false;
  const [month, setMonth] = useState(initialMonth ?? nextPlanningMonth);
  const [person, setPerson] = useState<Id<"profiles"> | null>(
    initialPersonId ?? null,
  );
  const [selected, setSelected] = useState<Id<"coveragePlans"> | null>(
    initialPlanId ?? null,
  );
  const [peopleCursor, setPeopleCursor] = useState<string | null>(null);
  const [revisionReason, setRevisionReason] = useState("");
  const [revisionDate, setRevisionDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  // The editor remounts when a save bumps contentRevision; keep its last result here so
  // confirmations such as "Assignment period saved." survive that remount.
  const [editorMessage, setEditorMessage] = useState<PlanEditorMessage | null>(
    null,
  );
  const [distributionChannelId, setDistributionChannelId] = useState("");
  const self = profile?._id;
  const people = useCoverageQuery(
    api.people.queries.list,
    canRead && permissions?.role !== "sales"
      ? { paginationOpts: { numItems: 100, cursor: peopleCursor } }
      : "skip",
  );
  const choices =
    people?.page.filter(
      (p) =>
        p.status === "active" &&
        p.orgUnitId &&
        permissions?.scopeUnitIds.includes(p.orgUnitId) &&
        (permissions?.role !== "manager" || p._id !== self),
    ) ?? [];
  const assignee =
    permissions?.role === "sales"
      ? self
      : (person ?? choices.find((p) => p.role === "sales")?._id);
  const header = useCoverageQuery(
    api.coverage.plotting.context,
    canRead && assignee
      ? { assigneeProfileId: assignee, localMonth: month }
      : "skip",
  );
  const plans = useCoverageQuery(
    api.coverage.plans.list,
    canRead && assignee
      ? { assigneeProfileId: assignee, localMonth: month }
      : "skip",
  );
  const detail = useCoverageQuery(
    api.coverage.plans.detail,
    canRead && selected ? { planId: selected } : "skip",
  );
  const attribution = useCoverageQuery(
    api.coverage.discovery.attribution,
    canRead && selected ? { planId: selected } : "skip",
  );
  useEffect(() => {
    onSelectionChange?.({
      month,
      personId: assignee ?? null,
      planId: selected ?? null,
    });
    // Report only real changes; the callback identity changes every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month, assignee, selected]);
  const create = useCoverageMutation(api.coverage.plans.create);
  const revise = useCoverageMutation(api.coverage.plans.createRevision);
  async function action(run: () => Promise<Doc<"coveragePlans">>) {
    if (!canPlan || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const plan = await run();
      setSelected(plan._id);
      setNotice(`Copy ${plan.version} saved as a draft.`);
      setRevisionReason("");
    } catch (cause) {
      setError(
        cause instanceof Error
          ? "userMessage" in cause
            ? String(cause.userMessage)
            : cause.message
          : String(cause),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card
      label="Plans"
      icon={<WorkspaceIcon name="field" />}
      count={plans?.length}
    >
      <div className="grid gap-4">
        {!canRead ? (
          <p>Coverage access required.</p>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <FormField label="Assignee">
                <select
                  aria-label="Plan assignee"
                  value={assignee ?? ""}
                  disabled={permissions?.role === "sales" || !people}
                  onChange={(e) => {
                    setPerson(e.target.value as Id<"profiles">);
                    setSelected(null);
                  }}
                >
                  {self && permissions?.role !== "manager" && (
                    <option value={self}>{profile?.name ?? "My plan"}</option>
                  )}
                  {person && !choices.some((p) => p._id === person) && (
                    <option value={person}>
                      {header?.assigneeName ?? "Selected salesperson"}
                    </option>
                  )}
                  {choices
                    .filter((p) => p._id !== self)
                    .map((p) => (
                      <option key={p._id} value={p._id}>
                        {p.name} · {p.employeeCode ?? p.email}
                      </option>
                    ))}
                </select>
              </FormField>
              {people && !people.isDone && (
                <button
                  className={secondaryAction}
                  type="button"
                  onClick={() => setPeopleCursor(people.continueCursor)}
                >
                  More people
                </button>
              )}
              <FormField label="Covered month">
                <select
                  aria-label="Plan month"
                  value={month}
                  onChange={(e) => {
                    setMonth(e.target.value);
                    setSelected(null);
                  }}
                >
                  {Array.from({ length: 25 }, (_, i) => {
                    const d = new Date(`${month}-01T00:00:00Z`);
                    d.setUTCMonth(d.getUTCMonth() + i - 12);
                    return (
                      <option
                        key={d.toISOString().slice(0, 7)}
                        value={d.toISOString().slice(0, 7)}
                      >
                        {new Intl.DateTimeFormat("en-US", {
                          month: "long",
                          timeZone: "UTC",
                        }).format(d)}
                        , {d.getUTCFullYear()}
                      </option>
                    );
                  })}
                </select>
              </FormField>
              {canPlan && (
                <StoreWorkChannelPicker
                  value={distributionChannelId}
                  onChange={setDistributionChannelId}
                  disabled={busy}
                />
              )}
              {canPlan && (
                <Button
                  variant="primary"
                  className="self-end"
                  isDisabled={
                    !canPlan ||
                    !assignee ||
                    !distributionChannelId ||
                    busy ||
                    !/^\d{4}-\d{2}$/.test(month)
                  }
                  onPress={() =>
                    assignee &&
                    void action(() =>
                      create({
                        assigneeProfileId: assignee,
                        localMonth: month,
                        distributionChannelId,
                      }),
                    )
                  }
                >
                  Add plan
                </Button>
              )}
            </div>
            {header && (
              <dl
                className="grid gap-2 sm:grid-cols-2"
                aria-label="MCP header details"
              >
                <div>
                  <dt>Salesperson&apos;s channel assignment</dt>
                  <dd>{header.distributionChannel || "Not assigned"}</dd>
                </div>
                <div>
                  <dt>Territory</dt>
                  <dd>
                    {header.territories
                      .map((t) => `${t.code} · ${t.name}`)
                      .join(", ") || "No territory assigned"}
                  </dd>
                </div>
                <div>
                  <dt>Date From</dt>
                  <dd>{header.dateFrom}</dd>
                </div>
                <div>
                  <dt>Date To</dt>
                  <dd>{header.dateTo}</dd>
                </div>
              </dl>
            )}
            {assignee && (
              <WeeklyPlanReview
                personId={assignee}
                isSelf={assignee === self}
                onOpen={(p) => {
                  setMonth(p.localMonth);
                  setSelected(p._id);
                }}
              />
            )}
            <div className="flex flex-wrap gap-2" aria-label="Saved plans">
              {plans?.map((plan) => (
                <button
                  type="button"
                  key={plan._id}
                  aria-pressed={selected === plan._id}
                  onClick={() => {
                    setSelected(plan._id);
                    setError("");
                  }}
                  className={`flex h-10 items-center gap-2 rounded-[10px] border bg-surface px-3 text-sm ${selected === plan._id ? "border-primary" : "border-border"}`}
                >
                  <span className="tabular-nums">v{plan.version}</span>
                  <StatusPill
                    tone={
                      plan.status === "active" || plan.status === "approved"
                        ? "success"
                        : plan.status === "submitted"
                          ? "warning"
                          : "neutral"
                    }
                  >
                    {formatStatus(plan.status)}
                  </StatusPill>
                </button>
              ))}
              {plans && !plans.length && <p>No plans this month</p>}
            </div>
            {detail &&
              detail.plan.assigneeProfileId === assignee &&
              detail.plan.localMonth === month && (
                <>
                  <p>
                    v{detail.plan.version} · {formatStatus(detail.plan.status)}{" "}
                    · {formatManilaDate(detail.plan.effectiveFrom)} to{" "}
                    {formatManilaDate(detail.plan.effectiveTo - 1)} · prepared
                    by {attribution?.preparedByName ?? "—"}
                  </p>
                  {detail.plan.status === "draft" &&
                    attribution?.latestReturnReason && (
                      <aside
                        role="status"
                        className="rounded border border-warning p-3"
                      >
                        <strong>Returned for changes</strong>
                        <p>{attribution.latestReturnReason}</p>
                      </aside>
                    )}
                  {(detail.plan.status === "approved" ||
                    detail.plan.status === "active") && (
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      <FormField label="Revision date">
                        <input
                          type="date"
                          min={currentManilaDate()}
                          max={`${month}-31`}
                          value={revisionDate}
                          onChange={(e) => setRevisionDate(e.target.value)}
                        />
                      </FormField>
                      <FormField label="Revision reason">
                        <input
                          value={revisionReason}
                          onChange={(e) => setRevisionReason(e.target.value)}
                        />
                      </FormField>
                      <button
                        className={secondaryAction}
                        type="button"
                        disabled={!canPlan || busy || !revisionDate}
                        onClick={() => {
                          void action(() =>
                            reviseCoveragePlan(
                              detail.plan._id,
                              revisionDate,
                              revisionReason,
                              revise,
                            ),
                          );
                        }}
                      >
                        Revise
                      </button>
                    </div>
                  )}
                  <DailyPlanRoutes detail={detail} />
                  <PlanEditor
                    key={`${detail.plan._id}:${detail.plan.contentRevision}:${detail.plan.status}`}
                    detail={detail}
                    canPlan={canPlan}
                    message={
                      editorMessage?.planId === detail.plan._id
                        ? editorMessage
                        : undefined
                    }
                    onMessage={setEditorMessage}
                  />
                </>
              )}
            {error && (
              <p role="alert" className="text-danger">
                {error}
              </p>
            )}
            {notice && <p role="status">{notice}</p>}
          </>
        )}
      </div>
    </Card>
  );
}

/** True when the plan's assignee serves the outlet's route (or, routeless, its
 * territory). Older API payloads without the lists keep every outlet. */
export function assigneeServes(
  detail: { servedRouteIds?: string[]; servedTerritoryIds?: string[] },
  row: { routeId?: string | null; territoryId: string },
) {
  if (!detail.servedRouteIds || !detail.servedTerritoryIds) return true;
  return (
    detail.servedTerritoryIds.includes(row.territoryId) ||
    (!!row.routeId && detail.servedRouteIds.includes(row.routeId))
  );
}

export type PlanEditorMessage = {
  planId: Id<"coveragePlans">;
  error?: string;
  notice?: string;
};

export function PlanEditor({
  detail,
  canPlan,
  message,
  onMessage,
}: {
  detail: Detail;
  canPlan: boolean;
  /** Result owned by the parent so it survives the editor's revision remount. */
  message?: PlanEditorMessage;
  onMessage?: (message: PlanEditorMessage | null) => void;
}) {
  const { plan } = detail;
  const editable = plan.status === "draft" && canPlan;
  const [outlets, setOutlets] = useState<Outlet[]>(() =>
    detail.plotting
      ? detail.plotting.outlets.map((o) => ({
          ...(detail.outlets.find((r) => r.outletId === o.outletId)
            ? inputOutlet(
                detail.outlets.find((r) => r.outletId === o.outletId)!,
              )
            : {
                frequency: o.cadence ?? "monthly",
                preferredWeekdays: [],
                customLocalDates: [],
                priority: 1,
                expectedDurationMinutes: 30,
                requiredObjectives: [],
              }),
          outletId: o.outletId,
          territoryId: o.territoryId,
          routeId: o.routeId,
        }))
      : detail.outlets.map(inputOutlet),
  );
  const [slots, setSlots] = useState<Slot[]>(() => detail.slots.map(inputSlot));
  // A draft starts on its own territory so "Add plan outlet" lists stores at once.
  const [territoryId, setTerritoryId] = useState<Id<"territories"> | "">(() =>
    editable
      ? ((detail.plan.territoryIds?.[0] ?? "") as Id<"territories"> | "")
      : "",
  );
  const [routeId, setRouteId] = useState<Id<"routes"> | "">("");
  const [candidate, setCandidate] = useState<Id<"outlets"> | "">("");
  const [addedNames, setAddedNames] = useState<Record<string, string>>({});
  const [activityDate, setActivityDate] = useState("");
  const [activityKind, setActivityKind] = useState("");
  const [truck, setTruck] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [assignmentFrom, setAssignmentFrom] = useState(() =>
    manilaInstantDate(plan.effectiveFrom),
  );
  const [assignmentTo, setAssignmentTo] = useState(() =>
    manilaInstantDate(plan.effectiveTo),
  );
  const [assignmentReason, setAssignmentReason] = useState("");
  const [planChannel, setPlanChannel] = useState(
    plan.distributionChannelId ?? "",
  );
  const setDistributionChannel = useCoverageMutation(
    api.coverage.plans.setDistributionChannel,
  );
  // Roster as of the plan's first live instant: midnight can precede a same-day assignment.
  const [rosterAsOf] = useState(() => Math.max(plan.effectiveFrom, Date.now()));
  const readPermissions = useCoverageQuery(
    api.lib.capabilities.currentPermissions,
    {},
  );
  const canOutletRead =
    readPermissions?.capabilities.includes("outlet.read") ?? false;
  const canRouteRead =
    readPermissions?.capabilities.includes("route.read") ?? false;
  const territories = useCoverageQuery(
    api.territories.queries.list,
    canOutletRead
      ? { paginationOpts: { numItems: 100, cursor: null } }
      : "skip",
  );
  const roster = useCoverageQuery(
    api.outlets.assignments.territoryRoster,
    canOutletRead && territoryId ? { territoryId, asOf: rosterAsOf } : "skip",
  );
  const routes = useCoverageQuery(
    api.territories.routes.list,
    canRouteRead && territoryId
      ? { territoryId, paginationOpts: { numItems: 100, cursor: null } }
      : "skip",
  );
  const { data: activityCatalog, error: activityError } =
    useNonVisitActivities(editable);
  const saveDraft = useCoverageMutation(api.coverage.plans.saveDraft);
  const setAssignment = useCoverageMutation(api.coverage.plans.setAssignment);
  const apply = useCoverageMutation(api.coverage.routines.applyToDraft);
  const routine = useCoverageQuery(api.coverage.routines.listForPosition, {
    planId: plan._id,
  });
  const snapshot = (id: Id<"outlets">) =>
    detail.slots.find((s) => s.outletId === id)?.approvedSnapshot;
  // Labels travel with the authorized roster/plan, not a separate global names page.
  const named = (id: Id<"outlets">) =>
    (plan.status !== "draft" ? snapshot(id)?.outletName : undefined) ??
    roster?.find((o) => o.outletId === id)?.outletName ??
    detail.outlets.find((o) => o.outletId === id)?.outletName ??
    addedNames[id] ??
    "Store unavailable";
  const rows: Outlet[] =
    plan.status === "draft"
      ? outlets
      : [
          ...outlets,
          ...detail.slots
            .filter(
              (s) =>
                s.kind === "outlet_visit" &&
                s.outletId &&
                !outlets.some((o) => o.outletId === s.outletId),
            )
            .map((s) => ({
              outletId: s.outletId!,
              territoryId:
                s.approvedSnapshot?.territoryId ?? plan.territoryIds[0]!,
              routeId: s.approvedSnapshot?.routeId,
              sequence: s.sequence,
              frequency: "custom" as const,
              preferredWeekdays: [],
              customLocalDates: [],
              priority: 0,
              expectedDurationMinutes: s.expectedDurationMinutes,
              requiredObjectives: s.requiredObjectives,
            }))
            .filter(
              (o, i, all) =>
                all.findIndex((row) => row.outletId === o.outletId) === i,
            ),
        ];
  const visible = rows.filter(
    (o) =>
      (!territoryId ||
        (snapshot(o.outletId)?.territoryId ?? o.territoryId) === territoryId) &&
      (!routeId || (snapshot(o.outletId)?.routeId ?? o.routeId) === routeId),
  );
  const assigned =
    roster?.filter(
      (row) =>
        !outlets.some((o) => o.outletId === row.outletId) &&
        (!routeId || row.routeId === routeId) &&
        assigneeServes(
          detail as {
            servedRouteIds?: string[];
            servedTerritoryIds?: string[];
          },
          row,
        ),
    ) ?? [];
  const patchOutlet = (id: Id<"outlets">, change: Partial<Outlet>) =>
    setOutlets((old) =>
      old.map((o) => (o.outletId === id ? { ...o, ...change } : o)),
    );
  const report = (result: { error?: string; notice?: string }) => {
    if (onMessage)
      onMessage(
        result.error || result.notice ? { planId: plan._id, ...result } : null,
      );
    setError(result.error ?? "");
    setNotice(result.notice ?? "");
  };
  const shownError = onMessage ? (message?.error ?? "") : error;
  const shownNotice = onMessage ? (message?.notice ?? "") : notice;
  async function run(
    label: string,
    mutate: () => Promise<unknown>,
    changingChannel = false,
  ) {
    if (!editable || busy) return;
    setBusy(true);
    report({});
    try {
      if (
        !changingChannel &&
        planChannel !== (plan.distributionChannelId ?? "")
      )
        throw new Error(
          "Complete the store checklists, then Save Distribution Channel to keep the channel and activities together.",
        );
      await mutate();
      report({ notice: label });
    } catch (cause) {
      report({
        error:
          cause instanceof Error
            ? "userMessage" in cause
              ? String(cause.userMessage)
              : cause.message
            : String(cause),
      });
    } finally {
      setBusy(false);
    }
  }
  const frequencyGaps = planningFrequencyGaps(detail, slots as Detail["slots"]);
  const inWindow = (date: string) => {
    const ms = manilaDateToUtcMs(date);
    if (ms < plan.effectiveFrom || ms >= plan.effectiveTo)
      throw new Error(`${date} is outside this plan's effective period`);
  };
  return (
    <section
      aria-label="Selected coverage plan"
      className="grid gap-4 rounded border border-border p-3"
    >
      {!!detail.notices?.length && (
        <aside
          role="alert"
          aria-label="Plan record problem"
          className="rounded border border-danger bg-danger/10 p-3"
        >
          <ul className="list-inside list-disc">
            {detail.notices.map((n, i) => (
              <li key={`${i}:${n}`}>{n}</li>
            ))}
          </ul>
        </aside>
      )}
      {!!frequencyGaps.length && (
        <aside
          role="status"
          aria-label="Required customer visits"
          className="rounded border border-warning p-3"
        >
          <strong>Customers below their required visit frequency</strong>
          <p>
            These requirements cover the whole month, including earlier approved
            days. Complete the missing visits before saving or submitting.
          </p>
          <details>
            <summary className="cursor-pointer font-medium">
              {frequencyGapSummary(frequencyGaps.length)} — show the list
            </summary>
            <ul className="mt-2 max-h-64 overflow-auto">
              {frequencyGaps.map((r) => (
                <li key={r.outletId}>
                  {r.name}: {r.planned} of {r.expected} visits planned ·{" "}
                  {r.requirement}
                </li>
              ))}
            </ul>
          </details>
        </aside>
      )}
      {!!detail.warnings.length && (
        <aside
          role="status"
          aria-label="Coverage warnings"
          className="rounded border border-warning bg-warning/10 p-3"
        >
          <strong>Advisory warnings</strong>
          <ul className="list-inside list-disc">
            {detail.warnings.map((warning, i) => (
              <li key={`${i}:${warning}`}>{warning}</li>
            ))}
          </ul>
        </aside>
      )}
      {routine?.warning && !detail.warnings.includes(routine.warning) && (
        <p role="status">{routine.warning}</p>
      )}
      {editable && (
        <div
          className="grid gap-3 border-t border-separator pt-4 sm:grid-cols-2 lg:grid-cols-3"
          aria-label="Primary coverage assignment"
        >
          <strong>Assignment period</strong>
          <FormField label="From">
            <input
              aria-label="Assignment from"
              type="date"
              value={assignmentFrom}
              onChange={(e) => setAssignmentFrom(e.target.value)}
            />
          </FormField>
          <FormField label="To">
            <input
              aria-label="Assignment to exclusive"
              type="date"
              value={assignmentTo}
              onChange={(e) => setAssignmentTo(e.target.value)}
            />
          </FormField>
          <FormField label="Reason">
            <input
              aria-label="Assignment reason"
              value={assignmentReason}
              onChange={(e) => setAssignmentReason(e.target.value)}
            />
          </FormField>
          <button
            className={secondaryAction}
            type="button"
            disabled={busy || !assignmentReason.trim()}
            onClick={() =>
              void run("Assignment period saved.", () =>
                saveCoverageAssignment(
                  plan._id,
                  assignmentFrom,
                  assignmentTo,
                  assignmentReason,
                  setAssignment,
                ),
              )
            }
          >
            Save assignment
          </button>
        </div>
      )}
      {editable && (
        <button
          className={secondaryAction}
          type="button"
          disabled={busy}
          onClick={() =>
            void run(
              "Routine applied; review the dated slots below.",
              async () => {
                const result = await apply({ planId: plan._id });
                if (result.warning) setNotice(result.warning);
              },
            )
          }
        >
          Apply weekly routine
        </button>
      )}
      {detail.plotting && (
        <MonthlyPlotting
          context={detail.plotting}
          distributionChannelId={
            editable ? planChannel : plan.distributionChannelId
          }
          distributionChannelName={plan.distributionChannelName}
          slots={slots}
          onChange={setSlots}
          readOnly={!editable}
        />
      )}
      {!detail.plotting && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <FormField label="Territory">
              <select
                aria-label="Coverage territory filter"
                value={territoryId}
                onChange={(e) => {
                  setTerritoryId(e.target.value as Id<"territories"> | "");
                  setRouteId("");
                  setCandidate("");
                }}
              >
                <option value="">All territories</option>
                {territories?.page.map((t) => (
                  <option key={t._id} value={t._id}>
                    {t.code} · {t.name}
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label="Route">
              <select
                aria-label="Coverage route filter"
                value={routeId}
                onChange={(e) =>
                  setRouteId(e.target.value as Id<"routes"> | "")
                }
              >
                <option value="">All routes</option>
                {routes?.page.map((r) => (
                  <option key={r._id} value={r._id}>
                    {r.code} · {r.name}
                  </option>
                ))}
              </select>
            </FormField>
          </div>
          {editable && !territoryId && (
            <p role="status">
              Choose a territory above to list the stores you can add to this
              plan.
            </p>
          )}
          {editable && territoryId && roster && !assigned.length && (
            <p role="status">
              No more stores on this person&apos;s routes in this territory
              {routeId ? " and route" : ""}. Choose another territory to add
              stores.
            </p>
          )}
          {editable && territoryId && (
            <div className="flex gap-2">
              <select
                aria-label="Add plan outlet"
                value={candidate}
                onChange={(e) =>
                  setCandidate(e.target.value as Id<"outlets"> | "")
                }
              >
                <option value="">Select assigned outlet</option>
                {assigned.map((r) => (
                  <option key={r._id} value={r.outletId}>
                    {named(r.outletId)}
                    {r.outletCode ? ` · ${r.outletCode}` : ""} · stop{" "}
                    {r.sequence ?? "—"}
                  </option>
                ))}
              </select>
              <button
                className={secondaryAction}
                type="button"
                disabled={!candidate || busy}
                onClick={() => {
                  const row = assigned.find((r) => r.outletId === candidate);
                  if (!row) return;
                  // Retain an unsaved addition's label when browsing another territory.
                  if (row.outletName)
                    setAddedNames((old) => ({
                      ...old,
                      [row.outletId]: row.outletName!,
                    }));
                  setOutlets((old) => [
                    ...old,
                    {
                      outletId: row.outletId,
                      territoryId: row.territoryId,
                      ...(row.routeId ? { routeId: row.routeId } : {}),
                      ...(row.sequence ? { sequence: row.sequence } : {}),
                      frequency: "weekly",
                      preferredWeekdays: [],
                      customLocalDates: [],
                      priority: 1,
                      expectedDurationMinutes: 30,
                      requiredObjectives: [],
                    },
                  ]);
                  setCandidate("");
                }}
              >
                Add outlet to plan
              </button>
            </div>
          )}
          <h3 className="font-semibold">
            Outlet cadence (draft defaults, not automatic slots)
          </h3>
          <p className="text-xs">
            Tick the preferred days for each outlet. Type custom dates separated
            by commas. Schedule actual occurrences in the grid.
          </p>
          <div className="max-h-80 overflow-auto">
            {visible.map((o) => (
              <div
                key={o.outletId}
                className="grid gap-3 border-b p-3 sm:grid-cols-2 lg:grid-cols-3"
              >
                <strong className="min-w-28">{named(o.outletId)}</strong>
                <FormField label="Frequency">
                  <select
                    aria-label={`Frequency ${o.outletId}`}
                    disabled={!editable}
                    value={o.frequency}
                    onChange={(e) =>
                      patchOutlet(o.outletId, {
                        frequency: e.target.value as Outlet["frequency"],
                      })
                    }
                  >
                    {["weekly", "biweekly", "monthly", "custom"].map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                </FormField>
                <fieldset disabled={!editable}>
                  <legend>Preferred days</legend>
                  {weekdays.map((day, index) => (
                    <label key={day} className="mr-1">
                      <input
                        type="checkbox"
                        aria-label={`${day} ${o.outletId}`}
                        checked={o.preferredWeekdays.includes(
                          index as 0 | 1 | 2 | 3 | 4 | 5 | 6,
                        )}
                        onChange={(e) =>
                          patchOutlet(o.outletId, {
                            preferredWeekdays: e.target.checked
                              ? [
                                  ...o.preferredWeekdays,
                                  index as 0 | 1 | 2 | 3 | 4 | 5 | 6,
                                ]
                              : o.preferredWeekdays.filter((d) => d !== index),
                          })
                        }
                      />
                      {day}
                    </label>
                  ))}
                </fieldset>
                {cadenceNumbers.map(({ key, label, min, ...rest }) => (
                  <FormField key={key} label={label}>
                    <input
                      aria-label={`${label} ${o.outletId}`}
                      className="w-full"
                      type="number"
                      min={min}
                      max={"max" in rest ? rest.max : undefined}
                      disabled={!editable}
                      value={o[key] ?? ""}
                      onChange={(e) =>
                        patchOutlet(o.outletId, {
                          [key]: e.target.value
                            ? Number(e.target.value)
                            : undefined,
                        })
                      }
                    />
                  </FormField>
                ))}
                {cadenceText.map(({ key, label, type }) => (
                  <FormField key={key} label={label}>
                    <input
                      aria-label={`${label} ${o.outletId}`}
                      type={type}
                      disabled={!editable}
                      value={
                        Array.isArray(o[key])
                          ? o[key].join(", ")
                          : (o[key] ?? "")
                      }
                      onChange={(e) =>
                        patchOutlet(o.outletId, {
                          [key]:
                            key === "customLocalDates" ||
                            key === "requiredObjectives"
                              ? csv(e.target.value)
                              : e.target.value || undefined,
                        })
                      }
                    />
                  </FormField>
                ))}
                {editable && (
                  <button
                    className={secondaryAction}
                    type="button"
                    onClick={() =>
                      setOutlets((old) =>
                        old.filter((row) => row.outletId !== o.outletId),
                      )
                    }
                  >
                    Remove
                  </button>
                )}
              </div>
            ))}
          </div>
          {editable && (
            <button
              className={secondaryAction}
              type="button"
              disabled={busy}
              onClick={() =>
                void run("Outlet cadence saved.", async () => {
                  for (const o of outlets)
                    for (const date of [
                      ...o.customLocalDates,
                      ...(o.anchorLocalDate ? [o.anchorLocalDate] : []),
                    ])
                      inWindow(date);
                  await saveCoverageDraft(
                    plan._id,
                    outlets,
                    slots.filter(
                      (s) =>
                        !s.outletId ||
                        outlets.some((o) => o.outletId === s.outletId),
                    ),
                    false,
                    saveDraft,
                  );
                })
              }
            >
              Save outlet cadence
            </button>
          )}
          <CoverageGrid
            month={plan.localMonth}
            outlets={visible.map((o) => ({
              ...o,
              label:
                `${snapshot(o.outletId)?.outletCode ?? ""} ${named(o.outletId)}${snapshot(o.outletId)?.routeCode ? ` · ${snapshot(o.outletId)?.routeCode}` : ""}`.trim(),
            }))}
            slots={slots}
            onChange={setSlots}
            readOnly={!editable}
            frozenForSlot={(key) => {
              const frozen = detail.slots.find(
                (s) => s.slotKey === key,
              )?.approvedSnapshot;
              if (!frozen) return undefined;
              return {
                short: `${frozen.routeCode ?? frozen.territoryCode} #${frozen.sequence ?? "—"}`,
                long: `${frozen.outletCode} ${frozen.outletName} · ${frozen.territoryCode} / ${frozen.routeCode ?? "no route"} · stop ${frozen.sequence ?? "—"}`,
              };
            }}
            isAvailable={(date) => {
              const ms = manilaDateToUtcMs(date);
              return (
                date >= currentManilaDate() &&
                ms >= plan.effectiveFrom &&
                ms < plan.effectiveTo
              );
            }}
          />
        </>
      )}
      {editable ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <StoreWorkChannelPicker
            value={planChannel}
            onChange={setPlanChannel}
            disabled={busy}
            savedName={plan.distributionChannelName}
          />
          <button
            type="button"
            className={secondaryAction}
            disabled={
              busy || !planChannel || planChannel === plan.distributionChannelId
            }
            onClick={() =>
              void run(
                "Distribution Channel saved.",
                () =>
                  setDistributionChannel({
                    planId: plan._id,
                    distributionChannelId: planChannel,
                    outlets,
                    slots,
                  }),
                true,
              )
            }
          >
            Save Distribution Channel
          </button>
          {planChannel !== (plan.distributionChannelId ?? "") && (
            <p>
              Complete the activities for this channel, then Save Distribution
              Channel to save the channel and store checklists together.
            </p>
          )}
        </div>
      ) : (
        <p>
          Distribution Channel:{" "}
          {plan.distributionChannelName ?? "Not selected on this saved plan"}
        </p>
      )}
      {!detail.plotting && (
        <StopWorkPlanner
          slots={slots}
          onChange={setSlots}
          readOnly={!editable}
          nameFor={named}
          distributionChannelId={
            editable ? planChannel : plan.distributionChannelId
          }
        />
      )}
      <h3 className="font-semibold">
        Non-visit activities (including DS Work-With)
      </h3>
      {editable && activityError && (
        <p role="alert">
          Could not load the office activity list. Reload this page to try
          again.
        </p>
      )}
      {editable && !activityCatalog && !activityError && (
        <p>Loading office activity choices…</p>
      )}
      {editable &&
        activityCatalog &&
        !activityCatalog.activities.some((a) => a.active) && (
          <p>
            No active office activities yet. Ask the national office to add them
            in Setup &gt; Non-visit activities. Work-With remains available.
          </p>
        )}
      {editable && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <FormField label="Date">
            <input
              aria-label="Activity date"
              type="date"
              min={`${plan.localMonth}-01`}
              max={`${plan.localMonth}-31`}
              value={activityDate}
              onChange={(e) => setActivityDate(e.target.value)}
            />
          </FormField>
          <FormField label="Activity name">
            <NonVisitActivityPicker
              catalog={activityCatalog}
              value={activityKind}
              onChange={setActivityKind}
            />
          </FormField>
          <FormField label="Named truck (DS Work-With)">
            <input
              aria-label="Named truck"
              value={truck}
              onChange={(e) => setTruck(e.target.value)}
            />
          </FormField>
          <button
            className={secondaryAction}
            type="button"
            disabled={!activityDate || !activityKind.trim()}
            onClick={() => {
              try {
                inWindow(activityDate);
                if (activityDate < currentManilaDate())
                  throw new Error("Cannot schedule an elapsed date");
                if (/work[ -]?with/i.test(activityKind) && !truck.trim())
                  throw new Error("Work-With requires a named truck");
              } catch (cause) {
                report({
                  error:
                    cause instanceof Error
                      ? "userMessage" in cause
                        ? String(cause.userMessage)
                        : cause.message
                      : String(cause),
                });
                return;
              }
              report({});
              const key = `activity:${activityDate}:${crypto.randomUUID()}`;
              setSlots((old) => [
                ...old,
                {
                  slotKey: key,
                  serviceDate: activityDate,
                  kind: "non_visit",
                  activityKind: activityKind.trim(),
                  ...(truck.trim() ? { namedTruckRef: truck.trim() } : {}),
                  requiredObjectives: [],
                  intents: [],
                  sequence: 1,
                  expectedDurationMinutes: 0,
                },
              ]);
              setActivityKind("");
              setTruck("");
            }}
          >
            Add activity
          </button>
        </div>
      )}
      <ul className="max-h-48 overflow-auto text-sm">
        {slots
          .filter((s) => s.kind === "non_visit")
          .map((s) => (
            <li key={s.slotKey} className="flex flex-wrap gap-2 border-b p-1">
              <input
                aria-label={`Activity date ${s.slotKey}`}
                type="date"
                disabled={!editable}
                value={s.serviceDate}
                onChange={(e) =>
                  setSlots((old) =>
                    old.map((row) =>
                      row.slotKey === s.slotKey
                        ? { ...row, serviceDate: e.target.value }
                        : row,
                    ),
                  )
                }
              />
              <NonVisitActivityPicker
                catalog={activityCatalog}
                label={`Activity ${s.slotKey}`}
                disabled={!editable}
                value={s.activityKind ?? ""}
                onChange={(name) =>
                  setSlots((old) =>
                    old.map((row) =>
                      row.slotKey === s.slotKey
                        ? { ...row, activityKind: name }
                        : row,
                    ),
                  )
                }
              />
              <input
                aria-label={`Truck ${s.slotKey}`}
                title="DS Work-With named truck"
                disabled={!editable}
                value={s.namedTruckRef ?? ""}
                onChange={(e) =>
                  setSlots((old) =>
                    old.map((row) =>
                      row.slotKey === s.slotKey
                        ? { ...row, namedTruckRef: e.target.value || undefined }
                        : row,
                    ),
                  )
                }
              />
              {editable && (
                <button
                  type="button"
                  className="underline"
                  onClick={() =>
                    setSlots((old) =>
                      old.filter((row) => row.slotKey !== s.slotKey),
                    )
                  }
                >
                  Remove
                </button>
              )}
            </li>
          ))}
      </ul>
      {plan.status !== "draft" && (
        <p className="text-sm">Read-only · {formatStatus(plan.status)}</p>
      )}
      {editable && (
        <div className="flex flex-wrap gap-2">
          <button
            className={secondaryAction}
            type="button"
            disabled={busy}
            onClick={() =>
              void run("Dated slots saved.", async () => {
                slots.forEach((s) => inWindow(s.serviceDate));
                await saveCoverageDraft(
                  plan._id,
                  outlets,
                  slots.filter(
                    (s) =>
                      !s.outletId ||
                      outlets.some((o) => o.outletId === s.outletId),
                  ),
                  false,
                  saveDraft,
                );
              })
            }
          >
            Save dated slots
          </button>
          <button
            className={secondaryAction}
            type="button"
            disabled={busy}
            onClick={() =>
              void run(
                "Submitted for Channel Development Manager approval.",
                () =>
                  saveCoverageDraft(
                    plan._id,
                    outlets,
                    slots.filter(
                      (s) =>
                        !s.outletId ||
                        outlets.some((o) => o.outletId === s.outletId),
                    ),
                    true,
                    saveDraft,
                  ),
              )
            }
          >
            Submit for approval
          </button>
        </div>
      )}
      {shownError && (
        <p role="alert" className="text-danger">
          {shownError}
        </p>
      )}
      {shownNotice && <p role="status">{shownNotice}</p>}
    </section>
  );
}
