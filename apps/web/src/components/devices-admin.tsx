"use client";

import { Button } from "@heroui/react";
import { actionErrorMessage } from "../lib/api/errors";
import { formatStatus, platformLabel } from "../lib/format";
import { api } from "./master-data/api";
import type { Device, Id } from "./master-data/model";
import { collectExport } from "./master-data/export";
import { downloadReportCsv, type ReportColumn } from "../lib/report-csv";
import {
  Card,
  CompactQueueRow,
  ListRow,
  Notice,
  Pager,
  StatusPill,
  WorkspaceIcon,
} from "@sunpride/ui";
import { useMutation, useQuery } from "./master-data/api";
import type { FunctionArgs } from "./master-data/api";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { AdminSelectField } from "./org-admin";
import { processStep, useFormTelemetry } from "../lib/telemetry";
import { SetupSearch } from "./master-data/setup-health";
import { StorePosAdmin } from "./storepos/storepos-admin";
import { WaitingPhones } from "./integrity/fleet";
import { LatestFieldApp } from "./latest-field-app";
import { PhoneCode } from "./phone-code";
import { PhoneCustodyActions } from "./phone-custody-actions";
import { PhoneControls } from "./phone-controls";
import { useSetupParam } from "./master-data/location";
import { rowActionClass } from "./page-visuals";
import { usePageSelection } from "./list-page/selection";

export type DeviceAction = "suspend" | "revoke" | "reinstate";
type DeviceStatus = "active" | "suspended" | "revoked";
type DeviceMutations = {
  suspend: (
    args: FunctionArgs<typeof api.mobile.devices.suspend>,
  ) => Promise<unknown>;
  revoke: (
    args: FunctionArgs<typeof api.mobile.devices.revoke>,
  ) => Promise<unknown>;
  reinstate: (
    args: FunctionArgs<typeof api.mobile.devices.reinstate>,
  ) => Promise<unknown>;
};

/** Reason codes mirror `apps/api/src/core/devices.js`; the server stays authoritative. */
export const deviceReasons: Record<
  DeviceAction,
  { id: string; label: string }[]
> = {
  suspend: [
    { id: "lost", label: "Lost" },
    { id: "stolen", label: "Stolen" },
    { id: "suspected_compromise", label: "Suspected compromise" },
    { id: "other", label: "Other" },
  ],
  revoke: [
    { id: "lost", label: "Lost" },
    { id: "stolen", label: "Stolen" },
    { id: "suspected_compromise", label: "Suspected compromise" },
    { id: "replacement", label: "Replaced by a new phone" },
    { id: "transfer", label: "Employee transferred" },
    { id: "decommissioned", label: "Retired" },
    { id: "other", label: "Other" },
  ],
  reinstate: [
    { id: "found", label: "Found" },
    { id: "other", label: "Other" },
  ],
};

const actionLabel: Record<DeviceAction, string> = {
  suspend: "Suspend phone",
  revoke: "Revoke phone",
  reinstate: "Reinstate phone",
};

export function deviceActionsFor(status: DeviceStatus): DeviceAction[] {
  if (status === "active") return ["suspend", "revoke"];
  if (status === "suspended") return ["reinstate", "revoke"];
  return [];
}

export async function performDeviceAction(
  action: DeviceAction,
  deviceId: Id<"registeredDevices">,
  reason: string,
  mutations: DeviceMutations,
) {
  if (!deviceReasons[action].some((option) => option.id === reason))
    throw new Error("Choose a reason");
  if (action === "suspend") return mutations.suspend({ deviceId, reason });
  if (action === "revoke") return mutations.revoke({ deviceId, reason });
  return mutations.reinstate({ deviceId, reason });
}

export function formatManilaDateTime(value: number | null): string {
  if (value === null) return "Never";
  return new Intl.DateTimeFormat("en-PH", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(value);
}

export const phoneExportColumns: ReportColumn<Device>[] = [
  { label: "Phone", text: (row) => row.inventoryTag },
  { label: "Person", text: (row) => row.employeeName },
  { label: "Platform", text: (row) => platformLabel(row.platform) },
  { label: "Model", text: (row) => row.model },
  { label: "Operating system", text: (row) => row.osVersion },
  {
    label: "App",
    text: (row) =>
      row.allowedApp?.startsWith("field-")
        ? "Field app"
        : row.allowedApp === "van-android"
          ? "Van app"
          : row.allowedApp,
  },
  { label: "App update", text: (row) => row.appVersion },
  { label: "Status", text: (row) => formatStatus(row.status) },
  { label: "Lost", text: (row) => (row.lost ? "Yes" : "No") },
  {
    label: "Last contact",
    text: (row) => formatManilaDateTime(row.lastSeenAt),
  },
];

const statusTone = (status: DeviceStatus) =>
  status === "active"
    ? ("success" as const)
    : status === "suspended"
      ? ("warning" as const)
      : ("danger" as const);

const historyLabel: Record<string, string> = {
  "phone.saved_work_received":
    "Earlier saved work received from a switched-off phone",
  "people.devices.suspend": "Suspended",
  "people.devices.revoke": "Revoked",
  "people.devices.reinstate": "Reinstated",
  "people.devices.reassign": "Given to another person",
  "people.devices.lost": "Marked as lost",
  "people.devices.reregister": "Registered again",
  "device.registered": "Registered",
  "device.registered_from_waiting": "Registered",
  "device.sample_registered": "Registered",
  "device.bound": "Signed in on phone",
  "device.suspended": "Suspended",
  "device.reinstated": "Reinstated",
  "device.revoked": "Revoked",
  "device.replacement_code_requested": "Replacement code requested",
  "device.handover_requested": "Handover started",
  "device.handover_candidate_recorded": "Replacement phone recorded",
  "device.handover_completed": "Handover completed",
  "device.wipe_requested": "Erase requested",
  "device.work_held": "Unsent work held for the office",
  "device.erasure_acknowledged": "Erase confirmed by the phone",
  "device.recovery_exported": "Recovered work exported",
  "device.integrity_flag": "Integrity warning",
  "device.integrity_assessed": "Integrity checked",
  "device.integrity_exception": "Integrity exception",
  "device.auto_accept_on": "Auto-accept turned on",
  "device.auto_accept_off": "Auto-accept turned off",
  "device.waiting_rejected": "Waiting phone refused",
  "data.insert": "Added",
  "data.update": "Details changed",
  "data.delete": "Removed",
};

/** FLD-013: plain words for every history event; an unknown event key is never shown raw. */
export function deviceHistoryTitle(action: string): string {
  const known = historyLabel[action];
  if (known) return known;
  const words = action
    .replace(/^(people\.devices|device)\./, "")
    .replace(/[._]+/g, " ")
    .trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "Phone event";
}

/** FLD-013: only a short reason code becomes words; objects or "[object Object]" never reach the screen. */
export function deviceHistoryReason(reason: unknown): string | null {
  if (typeof reason !== "string" || !/^[a-z][a-z0-9_]{1,79}$/.test(reason))
    return null;
  if (["registered", "bound"].includes(reason)) return null;
  if (reason === "replacement") return "Replaced by a new phone";
  return reason.replaceAll("_", " ");
}

const operationLabel: Record<string, string> = {
  "truckweek.request": "Stock request",
  "truckweek.load": "Stock received",
  "truckweek.check": "Stock count",
  "sale.record": "Sale",
  "payment.record": "Payment",
  "cash.reconcile": "Cash count",
  "stock.reconcile": "Stock count",
  "trip.start": "Start day",
  "trip.close": "End day",
  "visit.checkIn": "Check-in",
  "visit.activity": "Visit activity",
  "visit.checkOut": "Check-out",
  "task.complete": "Task done",
  "collection.record": "Payment",
  "evidence.attach": "Photo",
  "merchandising.record": "Shelf check",
  "call.start": "Store visit started",
  "call.step": "Store visit step",
  "call.close": "Store visit ended",
  "availability.record": "Stock on shelf",
  "availability.proposal": "Product list change",
  "sale.record": "Sale",
  "sale.void": "Sale cancelled",
  "return.record": "Return",
  "refund.record": "Refund",
  "payment.record": "Payment",
  "trip.start": "Trip started",
  "trip.close": "Trip closed",
  "load.confirm": "Van load checked",
  "load.accept": "Van load accepted",
  "reload.request": "More stock asked",
  "reload.receive": "More stock received",
  "unload.record": "Van unloaded",
  "stop.record": "Store stop",
  "crew.switch": "Crew change",
  "truck.damage": "Damaged stock",
  "temperature.record": "Temperature",
  "returnable.record": "Returnable items",
  "cash.reconcile": "Cash count",
  "stock.reconcile": "Stock count",
  "route.cash.handin": "Cash handed in",
  "route.stock.confirm": "Van stock confirmed",
  "route.audit.confirm": "Weekly check signed",
  "route.store.capture": "New store",
  "truckweek.request": "Stock request",
  "truckweek.load": "Van loading",
  "truckweek.capture": "Stock count",
  "truckweek.check": "Weekly check",
  "remittance.submit": "Money sent",
  "collections.capture": "Collection",
  "customer.amend": "Customer change",
  "store.location": "Store location",
  "census.draft": "New customer draft",
  "census.capture": "New customer",
  "jointcall.capture": "Joint visit",
  "delivery.confirm": "Delivery",
  "delivery.timing": "Delivery time",
  "location.record": "Location",
  "integrity.checkInRefused": "Check-in not allowed",
  "fiscal.print": "Receipt printed",
  "retail.capture": "Store report",
  "workforce.prospect": "New lead",
  "workforce.clockIn": "Work started",
  "workforce.clockOut": "Work ended",
  "dsr.visit.checkIn": "Check-in",
  "dsr.visit.activity": "Visit activity",
  "dsr.visit.checkOut": "Check-out",
  "dsr.availability.record": "Stock on shelf",
  "store.sale": "Sale",
  "store.void": "Sale cancelled",
  "store.refund": "Refund",
  "store.refund.part": "Part refund",
  "store.read": "Till report",
  "store.receive": "Stock received",
  "store.count": "Stock count",
  "store.deposit": "Money deposit",
  "store.customer": "Customer",
  "store.print": "Receipt printed",
  "store.cash": "Till cash",
  "store.override": "Manager approval",
  "store.shift.open": "Shift opened",
  "store.shift.close": "Shift closed",
  "store.shift.suspend": "Shift paused",
  "store.shift.resume": "Shift resumed",
};

/** A phone record the office has no name for yet is never shown as its code. */
export function phoneWorkLabel(kind: string): string {
  return Object.hasOwn(operationLabel, kind)
    ? operationLabel[kind]!
    : "Other work";
}

export function DevicesAdmin() {
  const phonePerson = useSetupParam("phonePerson");
  const [personSearch, setPersonSearch] = useState("");
  const [search, setSearch] = useState<string | undefined>(undefined);
  const permissions = useQuery(api.lib.capabilities.currentPermissions, {});
  const canManage =
    permissions?.capabilities.includes("phones.manage") ?? false;
  const [statusFilter, setStatusFilter] = useState<DeviceStatus | "all">("all");
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const devices = useQuery(
    api.mobile.devices.list,
    canManage
      ? {
          ...(search ? { q: search } : {}),
          ...(personSearch.trim() ? { person: personSearch.trim() } : {}),
          paginationOpts: {
            numItems: 25,
            cursor: cursors[cursors.length - 1] ?? null,
          },
          ...(statusFilter === "all" ? {} : { status: statusFilter }),
        }
      : "skip",
  );
  const [selectedId, setSelectedId] = useState<Id<"registeredDevices"> | null>(
    null,
  );
  const report = useQuery(
    api.mobile.devices.lostDeviceReport,
    canManage && selectedId ? { deviceId: selectedId } : "skip",
  );
  const suspend = useMutation(api.mobile.devices.suspend);
  const revoke = useMutation(api.mobile.devices.revoke);
  const reinstate = useMutation(api.mobile.devices.reinstate);
  const [action, setAction] = useState<DeviceAction | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const detailRef = useRef<HTMLElement>(null);
  const formTelemetry = useFormTelemetry(`phone_${action ?? "action"}`, {
    mode: "edit",
    values: { reason },
    required: ["reason"],
  });
  const reportDeviceId = report?.device.deviceId;
  const rows = (devices?.page ?? []).map((device) => ({
    ...device,
    id: device.deviceId,
  }));
  const selection = usePageSelection(
    rows,
    (row) => row.deviceId,
    JSON.stringify([search, personSearch.trim(), statusFilter, permissions]),
  );

  useEffect(() => {
    if (selectedId && reportDeviceId === selectedId) {
      detailRef.current?.focus({ preventScroll: true });
      detailRef.current?.scrollIntoView({ block: "start" });
    }
  }, [selectedId, reportDeviceId, action]);

  function openPhone(
    deviceId: Id<"registeredDevices">,
    next: DeviceAction | null = null,
  ) {
    setSelectedId(deviceId);
    setAction(next);
    setReason("");
    setError("");
    setNotice("");
  }

  if (permissions === undefined)
    return <Card label="Phones">Loading access…</Card>;
  if (!canManage)
    return (
      <Card label="Phones">
        <Notice title="Administrator access required" tone="warning" />
      </Card>
    );

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!action || !selectedId || pending) return;
    setError("");
    setNotice("");
    setPending(true);
    if (action === "reinstate")
      processStep("phone_register", "reinstate", "started");
    try {
      await formTelemetry.run(() =>
        performDeviceAction(action, selectedId, reason, {
          suspend,
          revoke,
          reinstate,
        }),
      );
      if (action === "reinstate")
        processStep("phone_register", "reinstate", "completed");
      setNotice(
        action === "reinstate"
          ? "Phone reinstated"
          : action === "suspend"
            ? "Phone suspended"
            : "Phone revoked",
      );
      setAction(null);
      setReason("");
    } catch (cause) {
      if (action === "reinstate")
        processStep("phone_register", "reinstate", "failed", {
          error_code: "error",
        });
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

  async function exportPhones() {
    if (!canManage || exporting || devices === undefined) return;
    setExporting(true);
    setExportError("");
    try {
      const phones = await collectExport<Device>(api.mobile.devices.list, {
        ...(search ? { q: search } : {}),
        ...(personSearch.trim() ? { person: personSearch.trim() } : {}),
        ...(statusFilter === "all" ? {} : { status: statusFilter }),
      });
      downloadReportCsv("phones.csv", phoneExportColumns, phones);
    } catch (error) {
      setExportError(
        actionErrorMessage(error, "Could not download phones. Try again."),
      );
    } finally {
      setExporting(false);
    }
  }

  function phoneActions(row: Device) {
    return (
      <div className="flex flex-wrap justify-end gap-2">
        {row.status === "suspended" ? (
          <Button
            size="sm"
            variant="outline"
            className="h-8 whitespace-nowrap"
            isDisabled={pending}
            onPress={() => openPhone(row.deviceId, "reinstate")}
          >
            Reinstate phone
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="outline"
          className="h-8 whitespace-nowrap"
          isDisabled={pending}
          onPress={() => openPhone(row.deviceId)}
        >
          View phone
        </Button>
      </div>
    );
  }

  const device = report?.device;
  return (
    <div className="grid gap-4">
      {phonePerson ? (
        <PhoneControls key={phonePerson} profileId={phonePerson} />
      ) : null}
      <WaitingPhones />
      <details className="rounded-xl border border-border">
        <summary className="cursor-pointer px-4 py-3 text-sm font-medium">
          Field app update
        </summary>
        <LatestFieldApp />
      </details>
      <div className="grid min-w-0 grid-cols-1 gap-4">
        <Card
          label="Phones"
          icon={<WorkspaceIcon name="mobile" />}
          count={devices?.page.length}
          actions={
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                className="min-h-11"
                isDisabled={exporting || devices === undefined}
                onPress={() => void exportPhones()}
              >
                {exporting ? "Preparing CSV…" : "Export all"}
              </Button>
              <Button
                variant="outline"
                className="min-h-11"
                isDisabled={exporting || selection.chosen.length === 0}
                onPress={() =>
                  downloadReportCsv(
                    "phones.csv",
                    phoneExportColumns,
                    selection.chosen,
                  )
                }
              >
                Export selected
              </Button>
              <a
                className="inline-flex min-h-11 items-center rounded-lg border border-border px-4 text-sm font-medium"
                href="#waiting-phones"
              >
                Register a phone
              </a>
            </div>
          }
          flush
        >
          {exportError ? (
            <p role="alert" className="px-4 pt-3 text-sm text-danger">
              {exportError}
            </p>
          ) : null}
          <p className="px-4 pt-3 text-sm text-muted">
            Click a row to open the phone and its person. Export all includes
            every page in this list. Selections stay as you change pages.
          </p>
          {selection.chosen.length ? (
            <div
              className="flex items-center gap-3 px-4 pt-3 text-sm"
              aria-live="polite"
            >
              <span>{selection.chosen.length} selected</span>
              <Button
                variant="outline"
                onPress={() => selection.setPicked(new Set())}
              >
                Clear selection
              </Button>
            </div>
          ) : null}
          <div className="grid items-end gap-3 border-b border-separator p-4 sm:grid-cols-3">
            <SetupSearch
              label="Search phones"
              value={search ?? ""}
              onChange={(value) => {
                setSearch(value);
                setCursors([null]);
              }}
            />
            <label className="grid gap-1 text-xs text-muted">
              Person
              <input
                type="search"
                aria-label="Person"
                value={personSearch}
                placeholder="Search by name"
                onChange={(event) => {
                  setPersonSearch(event.target.value);
                  setCursors([null]);
                }}
                className="min-h-10 rounded-[10px] border border-border bg-surface px-3 text-sm text-foreground"
              />
            </label>
            <AdminSelectField
              label="Status"
              value={statusFilter}
              onChange={(value) => {
                setStatusFilter((value || "all") as DeviceStatus | "all");
                setCursors([null]);
              }}
              options={[
                { id: "all", label: "All phones" },
                { id: "active", label: "Active" },
                { id: "suspended", label: "Suspended" },
                { id: "revoked", label: "Revoked" },
              ]}
            />
          </div>
          {devices === undefined ? (
            <p className="p-4 text-sm text-muted">Loading phones…</p>
          ) : rows.length ? (
            <>
              <label className="flex min-h-11 items-center gap-3 border-b border-separator px-4 text-sm text-muted">
                <input
                  type="checkbox"
                  aria-label="Select all phones on this page"
                  checked={selection.allPicked}
                  onChange={selection.togglePage}
                  className="size-4"
                />
                Select all on this page
              </label>
              <ul
                aria-label="Registered phones"
                className="divide-y divide-separator"
              >
                {rows.map((row) => (
                  <li
                    key={row.id}
                    className="grid min-w-0 grid-cols-[2.5rem_minmax(0,1fr)_auto] items-start"
                  >
                    <input
                      type="checkbox"
                      aria-label={`Select ${row.employeeName || "Unassigned phone"} · ${row.inventoryTag}`}
                      checked={selection.picked.has(row.deviceId)}
                      onChange={() => selection.toggle(row.deviceId)}
                      className="ml-4 mt-5 size-4"
                    />
                    <button
                      type="button"
                      aria-label={`Open phone for ${row.employeeName || "Unassigned phone"} · ${row.inventoryTag}`}
                      disabled={pending}
                      onClick={() => openPhone(row.deviceId)}
                      className="min-w-0 text-left hover:bg-default-soft disabled:opacity-40"
                    >
                      <CompactQueueRow
                        name={row.employeeName || "Unassigned phone"}
                        meta={`${platformLabel(row.platform)} · ${row.model}`}
                        amount=""
                        age={row.lost ? "Lost" : formatStatus(row.status)}
                        action={<span className={rowActionClass}>Open</span>}
                      />
                    </button>
                    <div className="px-3 pt-3">{phoneActions(row)}</div>
                    <div className="col-start-2 col-end-4 grid gap-1 px-4 pb-3 text-xs text-muted">
                      <PhoneCode value={row.inventoryTag} />
                      <span>
                        Last contact: {formatManilaDateTime(row.lastSeenAt)}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="p-4 text-sm text-muted">
              {devices.isDone
                ? "No phones. Ask the person to sign in, then register their phone above."
                : "No phones on this page. Try the next page."}
            </p>
          )}
          <Pager
            label="Phone pages"
            page={cursors.length}
            canPrevious={cursors.length > 1}
            canNext={!!devices && !devices.isDone}
            onPrevious={() => setCursors((old) => old.slice(0, -1))}
            onNext={() => {
              if (devices && !devices.isDone)
                setCursors((old) => [...old, devices.continueCursor]);
            }}
          />
        </Card>
        {selectedId ? (
          report === undefined || !device ? (
            <Card label="Phone">Loading phone…</Card>
          ) : (
            <Card label="Phone details">
              <Button
                variant="outline"
                className="mb-3 min-h-11"
                onPress={() => {
                  setSelectedId(null);
                  setAction(null);
                  setError("");
                }}
              >
                ← Back to phones
              </Button>
              <aside
                aria-label="Phone detail"
                ref={detailRef}
                tabIndex={-1}
                className="grid min-w-0 scroll-mt-6 grid-cols-1 gap-4"
              >
                <PhoneCode value={device.inventoryTag} />
                <p className="text-[13px] text-muted">
                  {device.employeeName ?? "Unassigned"}
                </p>
                <p className="text-[13px] text-muted">
                  {platformLabel(device.platform)} · {device.model}
                  {device.osVersion ? ` · ${device.osVersion}` : ""}
                  {device.appVersion ? ` · app ${device.appVersion}` : ""}
                </p>
                <div className="flex items-center gap-2">
                  <StatusPill tone={statusTone(device.status)}>
                    {device.lost ? "Lost" : device.status}
                  </StatusPill>
                  {device.statusReason && device.status !== "active" ? (
                    <span className="text-[13px] text-muted">
                      {device.statusReason.replaceAll("_", " ")} ·{" "}
                      {formatManilaDateTime(device.statusAt)}
                    </span>
                  ) : null}
                </div>
                <section aria-label="Phone access" className="grid gap-3">
                  <h4 className="text-sm font-medium">Phone access</h4>
                  {device.status === "suspended" ? (
                    <p className="text-sm text-muted">
                      This phone is suspended. Choose Reinstate phone, select
                      Found or Other, then confirm to turn it back on.
                    </p>
                  ) : null}
                  {deviceActionsFor(device.status).length ? (
                    <div className="flex flex-wrap gap-2">
                      {deviceActionsFor(device.status).map((next) => (
                        <Button
                          key={next}
                          variant="outline"
                          isDisabled={pending}
                          onPress={() => openPhone(device.deviceId, next)}
                        >
                          {actionLabel[next]}
                        </Button>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[13px] text-muted">
                      {device.lost
                        ? "Only an administrator can register this lost phone again."
                        : "A revoked phone stays revoked. Enroll a replacement."}
                    </p>
                  )}
                  {action &&
                  deviceActionsFor(device.status).includes(action) ? (
                    <form
                      {...formTelemetry.bind}
                      aria-label={actionLabel[action]}
                      onSubmit={submit}
                      className="grid gap-3"
                    >
                      <AdminSelectField
                        label="Reason"
                        value={reason}
                        onChange={setReason}
                        options={[
                          { id: "", label: "Choose a reason" },
                          ...deviceReasons[action],
                        ]}
                      />
                      {action === "revoke" ? (
                        <p className="text-[13px] text-muted">
                          Revoking is permanent. Suspend instead if the phone
                          may turn up.
                        </p>
                      ) : null}
                      <div className="flex gap-2">
                        <Button
                          type="submit"
                          variant="primary"
                          isPending={pending}
                        >
                          {actionLabel[action]}
                        </Button>
                        <Button
                          variant="outline"
                          isDisabled={pending}
                          onPress={() => {
                            formTelemetry.abandon("close");
                            setAction(null);
                          }}
                        >
                          Cancel
                        </Button>
                      </div>
                    </form>
                  ) : null}
                  {error ? (
                    <p
                      role="alert"
                      className="rounded-xl bg-danger-soft p-3 text-sm text-danger-soft-foreground"
                    >
                      {error}
                    </p>
                  ) : null}
                  {notice ? (
                    <p
                      role="status"
                      className="rounded-xl bg-success-soft p-3 text-sm text-success-soft-foreground"
                    >
                      {notice}
                    </p>
                  ) : null}
                </section>
                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[13px]">
                  <dt className="text-muted">Last contact</dt>
                  <dd>{formatManilaDateTime(device.lastSeenAt)}</dd>
                  <dt className="text-muted">Last upload received</dt>
                  <dd>{formatManilaDateTime(report.lastAcknowledgedAt)}</dd>
                  <dt className="text-muted">Offline access until</dt>
                  <dd>{formatManilaDateTime(device.offlineLeaseExpiresAt)}</dd>
                </dl>
                {device.status !== "active" ? (
                  <p className="rounded-xl bg-warning-soft p-3 text-[13px] text-warning-soft-foreground">
                    Phone blocked. Check received work before entering it again.
                    Its saved work waits in Setup → People → Phone saves. Sales,
                    stock and cash change only after approval.
                  </p>
                ) : null}
                {device.profileId && !phonePerson ? (
                  <PhoneControls
                    key={device.profileId}
                    profileId={device.profileId}
                  />
                ) : null}
                {permissions?.capabilities.includes("admin.manage") ? (
                  <PhoneCustodyActions
                    key={`${device.deviceId}:${device.profileId ?? ""}`}
                    device={device}
                  />
                ) : null}
                <h4 className="text-sm font-medium">Who used this phone</h4>
                <div className="-mx-4 border-y border-separator">
                  {(report.assignments ?? []).map((entry) => (
                    <ListRow
                      key={entry.id}
                      icon={<WorkspaceIcon name="queue" />}
                      title={entry.personName}
                      meta={`${formatManilaDateTime(entry.from)} – ${entry.to === null ? "Now" : formatManilaDateTime(entry.to)}`}
                    />
                  ))}
                  {report.assignmentsMore ? (
                    <p className="p-3 text-xs text-muted">
                      Showing the latest 100 assignments.
                    </p>
                  ) : null}
                </div>
                <StorePosAdmin
                  key={device.deviceId}
                  deviceId={device.deviceId}
                />
                <h4 className="text-[11px] font-medium uppercase tracking-wide text-muted">
                  Received from this phone
                </h4>
                {report.acknowledged.length === 0 ? (
                  <p className="text-sm text-muted">Nothing received yet</p>
                ) : (
                  <div className="-mx-4 border-y border-separator">
                    {report.acknowledged.map((ack) => (
                      <ListRow
                        key={`${ack.kind}:${ack.clientRequestId}`}
                        icon={<WorkspaceIcon name="sync" />}
                        title={phoneWorkLabel(ack.kind)}
                        meta={
                          ack.officeReviewed
                            ? `${formatManilaDateTime(ack.serverAt)} · Approved in office · Switched-off phone work`
                            : ack.receivedAfterSwitchOff
                              ? `${formatManilaDateTime(ack.serverAt)} · Switched-off phone work`
                              : ack.savedBeforeSwitchOff
                                ? `${formatManilaDateTime(ack.serverAt)} · Saved before ${ack.switchOffReason === "person_inactive" ? "person switched off" : ack.switchOffReason === "phone_paused" ? "phone paused" : "phone removed"}`
                                : formatManilaDateTime(ack.serverAt)
                        }
                      />
                    ))}
                    {report.acknowledgedMore ? (
                      <p className="p-3 text-xs text-muted">
                        Showing the latest {report.acknowledged.length}
                      </p>
                    ) : null}
                  </div>
                )}
                <h4 className="text-[11px] font-medium uppercase tracking-wide text-muted">
                  History
                </h4>
                <div className="-mx-4 border-y border-separator">
                  {report.history.map((entry) => (
                    <ListRow
                      key={`${entry.action}:${entry.at}`}
                      icon={<WorkspaceIcon name="queue" />}
                      title={deviceHistoryTitle(entry.action)}
                      meta={[
                        formatManilaDateTime(entry.at),
                        entry.actorName ?? "Former user",
                        deviceHistoryReason(entry.reason),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    />
                  ))}
                </div>
              </aside>
            </Card>
          )
        ) : null}
      </div>
    </div>
  );
}
