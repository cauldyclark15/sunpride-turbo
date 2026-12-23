"use client";

import { Button, Input } from "@heroui/react";
import Link from "next/link";
import { api } from "./master-data/api";
import type { Doc, Id, Invitation } from "./master-data/model";
import { FormField, Pager } from "@sunpride/ui";
import { useMutation, useQuery } from "./master-data/api";
import type { FunctionArgs } from "./master-data/api";
import { useCallback, useState, type FormEvent } from "react";
import { AdminSelectField } from "./org-admin";
import { formatManilaDate } from "../lib/manila-date";
import { useSetupParam } from "./master-data/location";
import {
  ListPage,
  ListPageFailure,
  PAGE_SIZE,
  type ListColumn,
} from "./list-page/list-page";
import { PanelErrorBoundary } from "./panel-error-boundary";
import { useApiStore } from "../lib/api";
import { filterTableRows, type TableFilter } from "./list-page/table-model";
import { formatDate, formatDateTime, manilaDay } from "../lib/format";
import { Drawer } from "./cockpit/kit/drawer";
import { ResetPasswordAction, canResetPassword } from "./people/reset-password";
import { AppModeChoice, BulkAppMode, appModePill } from "./people/app-mode";
import { ShareFieldAppCard } from "./app-links/app-links";
import { PersonPhoneActions } from "./phone-controls";
import {
  invitationEmailLabel,
  invitationEmailNotice,
} from "./people/invitation-email";
import { AddPosition } from "./people/add-position";
import { LatestFieldApp } from "./latest-field-app";
import { useFormTelemetry } from "../lib/telemetry";
import { downloadReportCsv, type ReportColumn } from "../lib/report-csv";
import { collectExport } from "./master-data/export";

type Person = Doc<"profiles">;
export type AssignableRole =
  | "admin"
  | "operations"
  | "manager"
  | "approver"
  | "sales"
  | "analyst"
  | "viewer"
  | "checker"
  | "sales_encoder";
export const roleOptions: { value: AssignableRole; label: string }[] = [
  { value: "admin", label: "Administrator" },
  { value: "operations", label: "Operations" },
  { value: "manager", label: "Sales manager" },
  { value: "approver", label: "Approver" },
  { value: "sales", label: "Sales" },
  { value: "analyst", label: "Analyst" },
  { value: "checker", label: "Checker" },
  { value: "viewer", label: "Viewer" },
  { value: "sales_encoder", label: "Sales encoder" },
];
export const roleLabel = (role: string) =>
  role === "super_admin"
    ? "Super admin"
    : (roleOptions.find((option) => option.value === role)?.label ??
      role
        .replaceAll("_", " ")
        .replace(/^./, (letter) => letter.toUpperCase()));

type Role = AssignableRole;
const roles: Role[] = roleOptions.map((option) => option.value);
export const needsEmployeeId = (role: string) =>
  role === "sales" || role === "manager";

export async function performPeopleInvitation<T>(
  args: FunctionArgs<typeof api.domains.profiles.invite>,
  invite: (
    args: FunctionArgs<typeof api.domains.profiles.invite>,
  ) => Promise<T>,
) {
  const employeeCode = args.employeeCode?.trim();
  if (needsEmployeeId(args.role) && !employeeCode)
    throw new Error("Employee ID is required");
  return invite({ ...args, employeeCode: employeeCode || undefined });
}

export async function performPeopleAssignment(
  selected: Person,
  data: Pick<FormData, "get">,
  assign: (
    args: FunctionArgs<typeof api.people.mutations.assign>,
  ) => Promise<unknown>,
) {
  const reason = String(data.get("reason") ?? "").trim();
  const orgUnitId = String(data.get("orgUnitId")) as Id<"orgUnits">;
  const role = String(data.get("role")) as Role;
  if (!reason && (orgUnitId !== selected.orgUnitId || role !== selected.role))
    throw new Error("Reason required");
  const positionId = String(data.get("positionId") ?? "");
  const supervisorId = String(data.get("supervisorId") ?? "");
  const employeeCode = String(data.get("employeeCode") ?? "").trim();
  if (
    (needsEmployeeId(role) || needsEmployeeId(selected.role)) &&
    !selected.employeeCode &&
    !employeeCode
  )
    throw new Error("Employee ID is required");
  const phone = String(data.get("phone") ?? "").trim();
  return assign({
    profileId: selected._id,
    orgUnitId,
    role,
    ...(positionId ? { positionId: positionId as Id<"positions"> } : {}),
    ...(supervisorId ? { supervisorId: supervisorId as Id<"profiles"> } : {}),
    ...(!selected.employeeCode && employeeCode ? { employeeCode } : {}),
    ...(phone !== (selected.phone ?? "") ? { phone: phone || null } : {}),
    reason,
  });
}

/** Sets or clears Setup URL params (q, filter) so reload and back keep the view. */
function setParams(values: Record<string, string | null>) {
  const url = new URL(window.location.href);
  for (const [key, value] of Object.entries(values))
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  window.history.replaceState(null, "", url);
  window.dispatchEvent(new Event("popstate"));
}

const readableError = (error: unknown) =>
  error instanceof Error
    ? "userMessage" in error
      ? String(error.userMessage)
      : error.message
    : "Could not save. Try again.";

/** Who may edit a person: unchanged from the old Assign button. */
/** WEB-177: one page size for the list, its cursor and its "Showing x–y" line. */
const PEOPLE_PAGE_SIZE = PAGE_SIZE;

export function canEditPerson(
  row: Pick<Person, "role">,
  canManage: boolean,
  actorRole: string | undefined,
) {
  return (
    canManage &&
    row.role !== "super_admin" &&
    !(row.role === "admin" && actorRole !== "super_admin")
  );
}

export function PeopleAdmin() {
  const store = useApiStore();
  return (
    <PanelErrorBoundary
      label="People"
      failure={(retry) => (
        <ListPageFailure
          noun="people"
          onRetry={() => {
            store.invalidate([["setup"]], { immediate: true });
            retry();
          }}
        />
      )}
    >
      <PeopleTable />
    </PanelErrorBoundary>
  );
}

function PeopleTable() {
  const q = useSetupParam("q");
  const filterParam = useSetupParam("filter");
  const legacyUnassigned = useSetupParam("unassigned") === "true";
  const unassigned = filterParam === "unassigned" || legacyUnassigned;
  const tableValues = {
    status: useSetupParam("personStatus"),
    branch: useSetupParam("personBranch"),
    role: useSetupParam("personRole"),
    supervisor: useSetupParam("personSupervisor"),
    position: useSetupParam("personPosition"),
    mode: useSetupParam("personMode"),
    date: useSetupParam("personDate"),
  };
  const permissions = useQuery(api.lib.capabilities.currentPermissions, {});
  const canManage = permissions?.capabilities.includes("admin.manage") ?? false;
  const current = useQuery(api.domains.profiles.current, {});
  // Adding a person (an invitation) keeps its old gate: national admins only.
  const canAdd =
    (current?.role === "super_admin" || current?.role === "admin") &&
    permissions?.national !== false;
  const invited = filterParam === "invited" && canAdd;
  const pageParam = useSetupParam("page");
  const tablePage = Math.max(1, Number(pageParam) || 1);
  const cursor = null;
  const result = useQuery(
    api.people.queries.list,
    invited
      ? "skip"
      : {
          ...(unassigned ? { unassigned: "true" } : {}),
          ...(q ? { q } : {}),
          allPages: true,
          paginationOpts: { numItems: PEOPLE_PAGE_SIZE, cursor },
        },
  );
  const invitationPage = useQuery(
    api.domains.profiles.listInvitations,
    invited
      ? {
          ...(q ? { q } : {}),
          allPages: true,
          paginationOpts: { numItems: PEOPLE_PAGE_SIZE, cursor },
        }
      : "skip",
  );
  const [asOf] = useState(() => Date.now());
  const units = useQuery(api.org.queries.tree, { asOf });
  const positions = useQuery(
    api.sfa.positions.list,
    canManage || canAdd ? { includeHidden: true } : "skip",
  );
  const [openedInvitation, setOpenedInvitation] = useState<
    Invitation | undefined
  >(undefined);
  const [selectedId, setSelectedId] = useState<Id<"profiles"> | null>(null);
  const [supervisorUnitId, setSupervisorUnitId] =
    useState<Id<"orgUnits"> | null>(null);
  const [supervisorSearch, setSupervisorSearch] = useState("");
  const [chosenSupervisorId, setChosenSupervisorId] = useState("");
  const [supervisorCursors, setSupervisorCursors] = useState<(string | null)[]>(
    [null],
  );
  const supervisorOptions = useQuery(
    api.people.queries.supervisorOptions,
    canManage && selectedId && supervisorUnitId
      ? {
          orgUnitId: supervisorUnitId,
          search: supervisorSearch || undefined,
          paginationOpts: {
            numItems: 50,
            cursor: supervisorCursors[supervisorCursors.length - 1] ?? null,
          },
        }
      : "skip",
  );
  const assign = useMutation(api.people.mutations.assign);
  const saveAppMode = useMutation(api.people.mutations.appMode);
  const invite = useMutation(api.domains.profiles.invite);
  const resendInvitation = useMutation(api.domains.profiles.resendInvitation);
  const revoke = useMutation(api.domains.profiles.revoke);
  const [historyId, setHistoryId] = useState<Id<"profiles"> | null>(null);
  const shownHistory = selectedId ?? historyId;
  // SP-0194: people picked in the list for "Set app mode" (declared after the history state; tests count null states).
  const [bulkPeople, setBulkPeople] = useState<Person[] | null>(null);
  const history = useQuery(
    api.people.queries.history,
    shownHistory ? { profileId: shownHistory } : "skip",
  );
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const [adding, setAdding] = useState<string | false>(false);
  const [role, setRole] = useState<AssignableRole>("viewer");
  const [editRole, setEditRole] = useState("unchanged");
  const [positionId, setPositionId] = useState("");
  const [orgUnitId, setOrgUnitId] = useState("");
  const people = result?.page ?? [];
  const selected = people.find((person) => person._id === selectedId);
  const nameOf = (id?: Id<"profiles">) =>
    (supervisorOptions?.page ?? people).find((person) => person._id === id)
      ?.name ?? (id ? "Person unavailable" : "—");
  const unitOf = (id?: Id<"orgUnits">) =>
    units?.find((unit) => unit._id === id)?.name ??
    (id ? "Outside current tree" : "—");
  const positionOf = (id?: Id<"positions">) =>
    positions?.find((position) => position._id === id)?.label ??
    (id ? "Position unavailable" : "—");
  const supervisorOf = (subject?: string) =>
    (supervisorOptions?.page ?? people).find(
      (person) => person.authSubject === subject,
    )?.name ?? (subject ? "Supervisor unavailable" : "—");

  const onSearch = useCallback((text: string) => {
    setParams({ page: null });
    setParams({ q: text || null });
  }, []);
  const editTelemetry = useFormTelemetry("person_edit", {
    mode: "edit",
    required: [
      "orgUnitId",
      ...(!selected?.employeeCode &&
      (needsEmployeeId(selected?.role ?? "") || needsEmployeeId(editRole))
        ? ["employeeCode"]
        : []),
    ],
  });
  const inviteTelemetry = useFormTelemetry("person_invite", {
    required: ["email", ...(needsEmployeeId(role) ? ["employeeCode"] : [])],
  });
  const { abandon: abandonEdit } = editTelemetry;
  const { abandon: abandonInvite } = inviteTelemetry;
  const closeEdit = useCallback(() => {
    abandonEdit("close");
    setSelectedId(null);
  }, [abandonEdit]);
  const closeHistory = useCallback(() => setHistoryId(null), []);
  const closeAdd = useCallback(() => {
    abandonInvite("close");
    setAdding(false);
  }, [abandonInvite]);
  const closeBulk = useCallback(() => setBulkPeople(null), []);

  function openEdit(row: Person) {
    setEditRole("unchanged");
    setSelectedId(row._id);
    setSupervisorUnitId(row.orgUnitId ?? null);
    setSupervisorSearch("");
    setChosenSupervisorId("");
    setSupervisorCursors([null]);
    setError("");
    setNotice("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !canManage || pending) return;
    setError("");
    setNotice("");
    const form = event.currentTarget;
    const data = new FormData(form);
    setPending(true);
    try {
      await editTelemetry.run(() =>
        performPeopleAssignment(selected, data, assign),
      );
      setSelectedId(null);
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

  async function submitAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canAdd || pending) return;
    setPending(true);
    setError("");
    setNotice("");
    const data = new FormData(event.currentTarget);
    const email = String(data.get("email") ?? "");
    const name = String(data.get("name") ?? "").trim();
    try {
      const delivery = await inviteTelemetry.run(() =>
        performPeopleInvitation(
          {
            email,
            role,
            employeeCode: String(data.get("employeeCode") ?? ""),
            ...(name ? { name } : {}),
            ...(positionId
              ? { positionId: positionId as Id<"positions"> }
              : {}),
            ...(orgUnitId ? { orgUnitId } : {}),
          },
          invite,
        ),
      );
      setAdding(false);
      setRole("viewer");
      setPositionId("");
      setOrgUnitId("");
      setNotice(
        `${name || email} added.${delivery.emailState === "accepted" ? ` ${invitationEmailNotice(delivery.emailState)}` : ""}`,
      );
      if (delivery.emailState !== "accepted")
        setError(invitationEmailNotice(delivery.emailState));
    } catch (cause) {
      setError(readableError(cause));
    } finally {
      setPending(false);
    }
  }

  async function resendEmail(invitationId: string) {
    if (!canAdd || pending) return;
    setPending(true);
    setError("");
    setNotice("");
    try {
      const delivery = await resendInvitation({ invitationId });
      if (delivery.emailState === "accepted")
        setNotice(invitationEmailNotice(delivery.emailState));
      else setError(invitationEmailNotice(delivery.emailState));
    } catch (cause) {
      setError(readableError(cause));
    } finally {
      setPending(false);
    }
  }

  async function removeInvitation(invitationId: Id<"accessInvitations">) {
    setError("");
    setNotice("");
    try {
      await revoke({ invitationId });
      setNotice("Removed.");
    } catch (cause) {
      setError(readableError(cause));
    }
  }

  const filters = [
    { id: "unassigned", label: "No branch" },
    ...(canAdd ? [{ id: "invited", label: "Invited" }] : []),
  ];
  const filter = invited ? "invited" : unassigned ? "unassigned" : null;
  const onFilter = (id: string | null) => {
    setParams({ page: null, filter: id, unassigned: null });
  };
  const peopleTableFilters: TableFilter<Person>[] = (
    [
      [
        "status",
        "Status",
        (r: Person) => r.status,
        (r: Person) => (r.status === "active" ? "Active" : "Inactive"),
      ],
      [
        "branch",
        "Branch",
        (r: Person) => r.orgUnitId ?? "",
        (r: Person) => unitOf(r.orgUnitId),
      ],
      ["role", "Role", (r: Person) => r.role, (r: Person) => roleLabel(r.role)],
      [
        "supervisor",
        "Supervisor",
        (r: Person) => r.supervisorSubject ?? "",
        (r: Person) => r.supervisorName ?? supervisorOf(r.supervisorSubject),
      ],
      [
        "position",
        "Position",
        (r: Person) => r.positionId ?? "",
        (r: Person) => r.positionLabel ?? positionOf(r.positionId),
      ],
      [
        "mode",
        "Field app",
        (r: Person) => appModePill(r),
        (r: Person) => appModePill(r),
      ],
    ] as const
  ).map(([key, label, value, display]) => ({
    key,
    label,
    value: tableValues[key],
    options: [
      ...new Map(
        people
          .filter((r) => value(r))
          .map((r) => [value(r), { value: value(r), label: display(r) }]),
      ).values(),
    ].sort((a, b) => a.label.localeCompare(b.label)),
    onChange: (v) =>
      setParams({
        [`person${key[0]!.toUpperCase()}${key.slice(1)}`]: v || null,
        page: null,
      }),
    match: (r, v) => value(r) === v,
  }));
  peopleTableFilters.push({
    key: "date",
    label: "Assigned on",
    type: "date",
    value: tableValues.date,
    onChange: (v) => setParams({ personDate: v || null, page: null }),
    match: (r, v) => manilaDay(r.effectiveFrom) === v,
  });
  const shared = {
    noun: { one: "person", many: "people" },
    total: null,
    paginate: true,
    pageSize: PEOPLE_PAGE_SIZE,
    page: tablePage,
    onPage: (n: number) => setParams({ page: n > 1 ? String(n) : null }),
    q,
    onSearch,
    searchPlaceholder: invited
      ? "Search by name or email"
      : "Search by name, email or code",
    onAdd: canAdd ? (name: string) => setAdding(name) : undefined,
    filters,
    filterLabel: "Show",
    filter,
    onFilter,
    onClearAll: () =>
      setParams({
        q: null,
        filter: null,
        unassigned: null,
        page: null,
        personStatus: null,
        personBranch: null,
        personRole: null,
        personSupervisor: null,
        personPosition: null,
        personMode: null,
        personDate: null,
      }),
    exportName: "people",
    selectionScope: JSON.stringify([
      q,
      filter,
      tableValues,
      current?.authSubject,
      permissions,
    ]),
  };

  async function exportAllPeople() {
    const all = await collectExport<Person>(api.people.queries.list, {
      ...(unassigned ? { unassigned: "true" } : {}),
      ...(q ? { q } : {}),
    });
    // Supervisors can be on another page; use the complete permitted report.
    const names = new Map(
      all.map((person) => [person.authSubject, person.name]),
    );
    downloadReportCsv(
      "people.csv",
      exportColumns.map((column) =>
        column.label === "Supervisor"
          ? {
              ...column,
              text: (row: Person) =>
                (row.supervisorSubject
                  ? names.get(row.supervisorSubject)
                  : undefined) ?? supervisorOf(row.supervisorSubject),
            }
          : column,
      ),
      all,
    );
  }

  async function exportAllInvitations() {
    const all = await collectExport<Invitation>(
      api.domains.profiles.listInvitations,
      q ? { q } : {},
    );
    downloadReportCsv("people.csv", invitationExportColumns, all);
  }

  const exportColumns: ReportColumn<Person>[] = [
    { label: "Name", text: (row) => row.name },
    { label: "Email", text: (row) => row.email },
    { label: "Employee ID", text: (row) => row.employeeCode },
    { label: "Phone number", text: (row) => row.phone },
    { label: "Role", text: (row) => roleLabel(row.role) },
    {
      label: "Position",
      text: (row) => row.positionLabel ?? positionOf(row.positionId),
    },
    { label: "Branch", text: (row) => unitOf(row.orgUnitId) },
    {
      label: "Supervisor",
      text: (row) => row.supervisorName ?? supervisorOf(row.supervisorSubject),
    },
    {
      label: "Status",
      text: (row) => (row.status === "active" ? "Active" : "Inactive"),
    },
    { label: "Field app", text: (row) => appModePill(row) },
    { label: "Assigned on", text: (row) => formatDate(row.effectiveFrom) },
    ...(permissions &&
    ["super_admin", "admin", "manager"].includes(permissions.role)
      ? [
          {
            label: "Last sign-in",
            text: (row: Person) =>
              row.lastSignInAt
                ? formatDateTime(row.lastSignInAt)
                : "Not recorded",
          },
        ]
      : []),
    {
      label: "Next step",
      text: (row) =>
        row.status !== "active"
          ? "Review access"
          : !row.orgUnitId
            ? "Assign branch"
            : !row.positionId
              ? "Assign position"
              : "View person",
    },
  ];
  const invitationExportColumns: ReportColumn<Invitation>[] = [
    { label: "Name", text: (row) => row.name?.trim() || "Name not set" },
    { label: "Email", text: (row) => row.email },
    { label: "Employee ID", text: (row) => row.employeeCode || "Not set" },
    { label: "Role", text: (row) => roleLabel(row.role) },
    { label: "Position", text: (row) => positionOf(row.positionId) },
    { label: "Branch", text: (row) => unitOf(row.orgUnitId) },
    { label: "Invitation status", text: (row) => `Invitation ${row.status}` },
    { label: "Invited on", text: (row) => formatDate(row.invitedAt) },
    {
      label: "Next step",
      text: (row) =>
        row.status === "pending"
          ? "Complete account setup"
          : row.status === "revoked"
            ? "Review access"
            : "View person",
    },
    {
      label: "Invitation email",
      text: (row) => invitationEmailLabel(row.emailState),
    },
  ];

  const columns: ListColumn<Person>[] = [
    ...exportColumns.map((c) => ({
      key: c.label,
      label: c.label,
      primary: c.label === "Name",
      render: (row: Person) => c.text(row),
      text: (row: Person) => String(c.text(row) ?? ""),
      ...(c.label === "Assigned on" || c.label === "Last sign-in"
        ? {
            sortValue: (row: Person) =>
              (c.label === "Assigned on"
                ? row.effectiveFrom
                : row.lastSignInAt) ?? null,
          }
        : {}),
    })),
    {
      key: "edit",
      label: "",
      align: "right",
      // Room for two buttons per line, so the four row buttons stay visible.
      width: "minmax(18rem,auto)",
      render: (row) => (
        <span className="inline-flex flex-wrap justify-end gap-2">
          {canResetPassword(canManage) ? (
            <ResetPasswordAction
              target={{
                profileId: row._id,
                name: row.name?.trim() ?? "",
                email: row.email,
                role: row.role,
                status: row.status,
              }}
            />
          ) : null}
          {permissions?.capabilities.includes("phones.manage") ? (
            <PersonPhoneActions
              profileId={row._id}
              name={row.name || row.email}
            />
          ) : null}
          {editOrHistory(row)}
        </span>
      ),
    },
  ];
  function editOrHistory(row: Person) {
    return canEditPerson(row, canManage, permissions?.role) ? (
      <Button
        size="sm"
        variant="outline"
        className="h-8 whitespace-nowrap"
        onPress={() => openEdit(row)}
      >
        Edit
      </Button>
    ) : (
      <Button
        size="sm"
        variant="outline"
        className="h-8 whitespace-nowrap"
        onPress={() => setHistoryId(row._id)}
      >
        History
      </Button>
    );
  }
  const invitationColumns: ListColumn<Invitation>[] = [
    ...invitationExportColumns.map((c) => ({
      key: c.label,
      label: c.label,
      primary: c.label === "Name",
      text: (row: Invitation) => String(c.text(row) ?? ""),
      render: (row: Invitation) => c.text(row),
      ...(c.label === "Invited on"
        ? { sortValue: (row: Invitation) => row.invitedAt ?? null }
        : {}),
    })),
    {
      key: "remove",
      label: "",
      align: "right",
      width: "minmax(18rem,auto)",
      render: (row) => (
        <span className="inline-flex flex-wrap justify-end gap-2">
          {canResetPassword(canManage) ? (
            <ResetPasswordAction
              target={{
                invitationId: row._id,
                name: row.name?.trim() ?? "",
                email: row.email,
                role: row.role,
                status: row.status,
              }}
            />
          ) : null}
          {row.role !== "super_admin" &&
          row.status === "pending" &&
          (row.role !== "admin" || current?.role === "super_admin") ? (
            <Button
              size="sm"
              variant="outline"
              className="h-8 whitespace-nowrap"
              isDisabled={pending}
              onPress={() => void resendEmail(row._id)}
            >
              Resend email
            </Button>
          ) : null}
          {row.role !== "super_admin" && row.status !== "revoked" ? (
            <Button
              size="sm"
              variant="outline"
              className="h-8 whitespace-nowrap"
              isDisabled={pending}
              onPress={() => void removeInvitation(row._id)}
            >
              Remove
            </Button>
          ) : null}
        </span>
      ),
    },
  ];

  const historyList = (
    <section aria-label="Assignment history" className="grid gap-2">
      <h3 className="text-[13px] font-semibold text-foreground">History</h3>
      {history === undefined ? (
        <p className="text-sm text-muted">Loading…</p>
      ) : history.length === 0 ? (
        <p className="text-sm text-muted">No changes yet.</p>
      ) : (
        <ol className="grid gap-2">
          {[...history]
            .sort((a, b) => b.effectiveFrom - a.effectiveFrom)
            .map((entry) => (
              <li
                key={entry._id}
                className="rounded-lg border border-border p-3 text-sm"
              >
                <strong>{roleLabel(entry.role)}</strong> ·{" "}
                {unitOf(entry.orgUnitId)} · {positionOf(entry.positionId)} ·
                Supervisor: {nameOf(entry.supervisorId)}
                <p className="text-xs text-muted">
                  {formatManilaDate(entry.effectiveFrom)}
                  {entry.effectiveTo
                    ? ` – ${formatManilaDate(entry.effectiveTo)}`
                    : " onward"}{" "}
                  · {entry.reason}
                </p>
              </li>
            ))}
        </ol>
      )}
    </section>
  );

  return (
    <div className="grid gap-4">
      <h2 className="text-[20px] font-semibold text-foreground">People</h2>
      {canManage ? (
        <Link
          href="/admin?section=record-data&records=profiles"
          className="w-fit text-sm underline"
        >
          Mark people as live or test data
        </Link>
      ) : null}
      <details className="rounded-xl border border-border">
        <summary className="cursor-pointer px-4 py-3 text-sm font-medium">
          Field app & job titles
        </summary>
        <div className="grid gap-3 p-4 pt-0">
          {canManage ? <AddPosition /> : null}
          <ShareFieldAppCard />
          <LatestFieldApp />
        </div>
      </details>
      {invited && canManage ? (
        <section
          aria-label="Phone registration is separate"
          className="rounded-lg border border-border p-3 text-sm"
        >
          <h3 className="font-semibold">Phone registration is separate</h3>
          <p className="mt-1 text-muted">
            <Link
              href="/admin?section=devices#waiting-phones"
              className="underline"
            >
              Setup &gt; Phones
            </Link>{" "}
            — register the phone after the person signs in.
          </p>
        </section>
      ) : null}
      {notice ? (
        <p role="status" className="text-sm text-success">
          {notice}
        </p>
      ) : null}
      {error && !selected && adding === false ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      {invited ? (
        <ListPage<Invitation>
          {...shared}
          rows={(invitationPage?.page as Invitation[] | undefined) ?? null}
          loading={invitationPage === undefined}
          columns={invitationColumns}
          exportColumns={invitationExportColumns}
          onExportAll={exportAllInvitations}
          rowKey={(row) => row._id}
          onRow={setOpenedInvitation}
          download={{
            scope: JSON.stringify([
              q,
              "invitations",
              current?.authSubject,
              permissions,
            ]),
            filtered: !!q,
            load: (scope, signal) =>
              collectExport<Invitation>(
                api.domains.profiles.listInvitations,
                scope === "filtered" && q ? { q } : {},
                undefined,
                signal,
              ),
          }}
        />
      ) : (
        <ListPage<Person>
          {...shared}
          rows={result ? people : null}
          loading={result === undefined}
          columns={columns}
          exportColumns={exportColumns}
          onExportAll={exportAllPeople}
          rowKey={(row) => row._id}
          onRow={(row) => setHistoryId(row._id)}
          tableFilters={peopleTableFilters}
          download={{
            scope: JSON.stringify([
              q,
              filter,
              peopleTableFilters.map((f) => f.value),
              current?.authSubject,
              permissions,
            ]),
            filtered:
              !!q || unassigned || peopleTableFilters.some((f) => !!f.value),
            load: async (scope, signal) => {
              const rows = await collectExport<Person>(
                api.people.queries.list,
                scope === "all"
                  ? {}
                  : {
                      ...(unassigned ? { unassigned: "true" } : {}),
                      ...(q ? { q } : {}),
                    },
                undefined,
                signal,
              );
              return scope === "filtered"
                ? filterTableRows(rows, peopleTableFilters)
                : rows;
            },
          }}
          bulkActions={
            canManage
              ? [{ label: "Set app mode", run: (rows) => setBulkPeople(rows) }]
              : []
          }
        />
      )}

      <Drawer
        open={!!openedInvitation}
        title="Person invitation"
        onClose={() => setOpenedInvitation(undefined)}
      >
        {openedInvitation ? (
          <dl className="grid gap-3 sm:grid-cols-2">
            {invitationExportColumns.map((c) => (
              <div key={c.label}>
                <dt className="text-sm text-muted">{c.label}</dt>
                <dd className="break-words">{c.text(openedInvitation)}</dd>
              </div>
            ))}
          </dl>
        ) : null}
      </Drawer>
      <Drawer open={!!bulkPeople} title="Set app mode" onClose={closeBulk}>
        {bulkPeople ? (
          <BulkAppMode
            people={bulkPeople.map((p) => ({
              profileId: p._id,
              name: p.name?.trim() || p.email,
              role: p.role,
              status: p.status,
              appMode: p.appMode,
              appModes: p.appModes,
              selling: p.selling,
            }))}
            save={(args) => saveAppMode(args)}
            onCancel={closeBulk}
            onDone={(message) => {
              setBulkPeople(null);
              setError("");
              setNotice(message);
            }}
          />
        ) : null}
      </Drawer>

      <Drawer
        open={!!selected}
        title={
          selected
            ? `Edit ${selected.name?.trim() || selected.email}`
            : "Edit person"
        }
        onClose={closeEdit}
        wide
      >
        {selected ? (
          <div className="grid gap-6">
            <AppModeChoice
              key={`${selected._id}-app-mode`}
              target={{
                profileId: selected._id,
                role: selected.role,
                status: selected.status,
                appMode: selected.appMode,
                appModes: selected.appModes,
                selling: selected.selling,
              }}
              canManage={canManage}
              save={async (args) => {
                await saveAppMode(args);
                setNotice(
                  `${selected.name?.trim() || selected.email} now uses ${appModePill({ role: selected.role, appModes: args.modes })}.`,
                );
              }}
            />
            <form
              {...editTelemetry.bind}
              onSubmit={submit}
              className="grid gap-3 sm:grid-cols-2"
            >
              <AdminSelectField
                key={`${selected._id}-unit`}
                name="orgUnitId"
                label="Branch"
                defaultValue={selected.orgUnitId ?? ""}
                required
                onChange={(value) => {
                  setSupervisorUnitId(value as Id<"orgUnits">);
                  setSupervisorSearch("");
                  setChosenSupervisorId("");
                  setSupervisorCursors([null]);
                }}
                options={[
                  { id: "", label: "Select a branch" },
                  ...(units ?? [])
                    .filter(
                      (unit) =>
                        unit.status === "active" &&
                        (permissions?.scopeUnitIds.includes(unit._id) ?? false),
                    )
                    .map((unit) => ({
                      id: unit._id,
                      label: `${unit.code} · ${unit.name}`,
                    })),
                ]}
              />
              <AdminSelectField
                key={`${selected._id}-role`}
                name="role"
                label="Role"
                defaultValue={selected.role}
                onChange={setEditRole}
                required
                options={roles
                  .filter(
                    (role) =>
                      role !== "admin" || permissions?.role === "super_admin",
                  )
                  .map((role) => ({
                    id: role,
                    label: roleLabel(role),
                  }))}
              />
              <AdminSelectField
                key={`${selected._id}-position`}
                name="positionId"
                label="Position"
                defaultValue={selected.positionId ?? ""}
                options={[
                  { id: "", label: "Keep current position" },
                  ...(positions ?? [])
                    .filter(
                      (position) =>
                        position.active !== false ||
                        position._id === selected.positionId,
                    )
                    .map((position) => ({
                      id: position._id,
                      label: position.label,
                    })),
                ]}
              />
              <FormField label="Search supervisors">
                <Input
                  value={supervisorSearch}
                  onChange={(event) => {
                    setSupervisorSearch(event.target.value);
                    setSupervisorCursors([null]);
                  }}
                  placeholder="Name, email or code"
                />
              </FormField>
              <AdminSelectField
                name="supervisorId"
                label="Supervisor"
                value={chosenSupervisorId}
                onChange={setChosenSupervisorId}
                options={[
                  { id: "", label: "Keep current supervisor" },
                  ...(chosenSupervisorId &&
                  !supervisorOptions?.page.some(
                    (person) => person._id === chosenSupervisorId,
                  )
                    ? [{ id: chosenSupervisorId, label: "Selected supervisor" }]
                    : []),
                  ...(supervisorOptions?.page ?? [])
                    .filter((person) => person._id !== selected._id)
                    .map((person) => ({
                      id: person._id,
                      label: `${person.name} · ${person.email}`,
                    })),
                ]}
              />
              <div className="sm:col-span-2">
                <Pager
                  label="Supervisors pages"
                  page={supervisorCursors.length}
                  canPrevious={supervisorCursors.length > 1}
                  canNext={!!supervisorOptions && !supervisorOptions.isDone}
                  onPrevious={() =>
                    setSupervisorCursors((old) => old.slice(0, -1))
                  }
                  onNext={() => {
                    if (supervisorOptions && !supervisorOptions.isDone)
                      setSupervisorCursors((old) => [
                        ...old,
                        supervisorOptions.continueCursor,
                      ]);
                  }}
                />
              </div>
              <FormField label="Employee ID">
                <Input
                  name="employeeCode"
                  defaultValue={selected.employeeCode ?? ""}
                  disabled={!!selected.employeeCode}
                  required={
                    !selected.employeeCode &&
                    (needsEmployeeId(selected.role) ||
                      needsEmployeeId(editRole))
                  }
                  maxLength={40}
                  placeholder="e.g. EMP-001"
                />
                {!selected.employeeCode ? (
                  <p className="text-xs text-muted">
                    Required for salespeople and supervisors before saving
                    changes.
                  </p>
                ) : null}
              </FormField>
              <FormField label="Phone number">
                <Input
                  name="phone"
                  type="tel"
                  defaultValue={selected.phone ?? ""}
                  placeholder="e.g. 0917 123 4567"
                />
              </FormField>
              <FormField label="Reason">
                <textarea
                  className="min-h-20 rounded-[10px] border border-border bg-surface p-3 text-sm"
                  name="reason"
                  placeholder="Required when changing branch or role"
                  maxLength={500}
                  rows={2}
                />
              </FormField>
              {error ? (
                <p role="alert" className="text-sm text-danger sm:col-span-2">
                  {error}
                </p>
              ) : null}
              <div className="flex gap-2 sm:col-span-2">
                <Button
                  type="submit"
                  variant="primary"
                  isDisabled={!canManage}
                  isPending={pending}
                >
                  Save
                </Button>
                <Button type="button" variant="outline" onPress={closeEdit}>
                  Cancel
                </Button>
              </div>
            </form>
            {historyList}
          </div>
        ) : null}
      </Drawer>

      <Drawer
        open={!!historyId && !selected}
        title={`History · ${nameOf(historyId ?? undefined)}`}
        onClose={closeHistory}
      >
        {historyId && people.find((p) => p._id === historyId) ? (
          <dl className="mb-5 grid gap-3 sm:grid-cols-2">
            {exportColumns.map((c) => (
              <div key={c.label}>
                <dt className="text-sm text-muted">{c.label}</dt>
                <dd className="break-words">
                  {c.text(people.find((p) => p._id === historyId)!)}
                </dd>
              </div>
            ))}
          </dl>
        ) : null}
        {historyList}
      </Drawer>

      <Drawer open={adding !== false} title="Add person" onClose={closeAdd}>
        {adding !== false && current ? (
          <form
            {...inviteTelemetry.bind}
            onSubmit={submitAdd}
            className="grid gap-4"
          >
            <p className="text-sm text-muted">
              <Link
                href="/admin?section=devices#waiting-phones"
                className="underline"
              >
                Register the phone in Setup &gt; Phones
              </Link>{" "}
              after the person signs in on it.
            </p>
            <FormField label="Full name">
              <Input
                name="name"
                defaultValue={adding && !adding.includes("@") ? adding : ""}
                placeholder="Juan Dela Cruz"
              />
            </FormField>
            <FormField label="Email">
              <Input
                name="email"
                type="email"
                required
                defaultValue={adding && adding.includes("@") ? adding : ""}
                placeholder="name@sunpride.com.ph"
              />
            </FormField>
            <AdminSelectField
              label="Role"
              value={role}
              onChange={(value) => setRole(value as AssignableRole)}
              options={roleOptions
                .filter(
                  (option) =>
                    option.value !== "admin" || current.role === "super_admin",
                )
                .map((option) => ({ id: option.value, label: option.label }))}
            />
            <FormField label="Employee ID">
              <Input
                name="employeeCode"
                required={needsEmployeeId(role)}
                maxLength={40}
                placeholder="e.g. EMP-001"
              />
              <p className="text-xs text-muted">
                Required for salespeople and supervisors. Each person must have
                a different Employee ID.
              </p>
            </FormField>
            <AdminSelectField
              label="Position"
              value={positionId}
              onChange={setPositionId}
              options={[
                { id: "", label: "No position" },
                ...(positions ?? [])
                  .filter((position) => position.active !== false)
                  .map((position) => ({
                    id: position._id,
                    label: position.label,
                  })),
              ]}
            />
            <AdminSelectField
              label="Branch"
              value={orgUnitId}
              onChange={setOrgUnitId}
              options={[
                { id: "", label: "Pick later" },
                ...(units ?? [])
                  .filter((u) => u.status === "active")
                  .map((u) => ({ id: u._id, label: `${u.code} · ${u.name}` })),
              ]}
            />
            {error ? (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            ) : null}
            <div className="flex gap-2">
              <Button type="submit" variant="primary" isPending={pending}>
                Save
              </Button>
              <Button type="button" variant="outline" onPress={closeAdd}>
                Cancel
              </Button>
            </div>
          </form>
        ) : null}
      </Drawer>
    </div>
  );
}
