"use client";
import { formatStatus } from "../lib/format";

import { Button, Input, ListBox, Select } from "@heroui/react";
import { api } from "./master-data/api";
import type { Doc, Id } from "./master-data/model";
import { Card, FormField, StatusPill, WorkspaceIcon } from "@sunpride/ui";
import type { DataColumn } from "./list-page/data-table";
import { useMutation, useQuery } from "./master-data/api";
import type { FunctionArgs } from "./master-data/api";
import { useState, type FormEvent } from "react";
import { apiFetch } from "../lib/api";
import { SetupTable, setupColumn } from "./list-page/setup-table";
import {
  formatManilaDate,
  futureManilaDateToUtcMs,
  manilaDateToUtcMs,
} from "../lib/manila-date";

type Unit = Doc<"orgUnits">;
type Action = "create" | "edit" | "reparent" | "deactivate";
const officeTypeLabels = new Map([
  ["national", "Company"],
  ["region", "Region"],
  ["area", "Branch"],
  ["territory", "Territory"],
]);
const sentence = (text: string) =>
  text.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());

/** Office wording only; stored type codes and custom hierarchy labels stay unchanged. */
export const typeLabel = (
  code: string,
  types?: ReadonlyArray<{ code: string; label: string }> | null,
) =>
  officeTypeLabels.get(code.toLowerCase()) ||
  // SP-0217: a stored lowercase label ("territory") still reads as a proper label.
  sentence(types?.find((t) => t.code === code)?.label || code.toLowerCase());

/** Select keeps the submitted form value while using the HeroUI popover. */
export function AdminSelectField({
  name,
  label,
  value,
  defaultValue = "",
  onChange,
  options,
  required = false,
}: {
  name?: string;
  label: string;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  options: { id: string; label: string }[];
  required?: boolean;
}) {
  const [internalValue, setInternalValue] = useState(defaultValue);
  const selected = value ?? internalValue;
  return (
    <FormField label={label}>
      {name ? <input type="hidden" name={name} value={selected} /> : null}
      <Select
        aria-label={label}
        selectedKey={selected || "__none"}
        isRequired={required}
        onSelectionChange={(key) => {
          const next = key === "__none" ? "" : String(key ?? "");
          setInternalValue(next);
          onChange?.(next);
        }}
      >
        <Select.Trigger className="h-10 min-h-10 rounded-[10px] !border !border-border bg-surface px-3 text-sm shadow-none">
          <Select.Value />
          <Select.Indicator />
        </Select.Trigger>
        <Select.Popover>
          <ListBox>
            {options.map((option) => (
              <ListBox.Item
                key={option.id || "__none"}
                id={option.id || "__none"}
                textValue={option.label}
              >
                {option.label}
              </ListBox.Item>
            ))}
          </ListBox>
        </Select.Popover>
      </Select>
    </FormField>
  );
}

type OrgActions = {
  create: (
    args: FunctionArgs<typeof api.org.mutations.create>,
  ) => Promise<unknown>;
  edit: (args: FunctionArgs<typeof api.org.mutations.edit>) => Promise<unknown>;
  reparent: (
    args: FunctionArgs<typeof api.org.mutations.reparent>,
  ) => Promise<unknown>;
  deactivate: (
    args: FunctionArgs<typeof api.org.mutations.deactivate>,
  ) => Promise<unknown>;
};

/** Keep mutation arguments and date interpretation in one testable boundary. */
export async function performOrgAction(
  choice: { unit: Unit; action: Action },
  data: Pick<FormData, "get">,
  actions: OrgActions,
) {
  const reason = String(data.get("reason") ?? "").trim();
  const unitId = choice.unit._id;
  if (choice.action === "create") {
    return actions.create({
      parentId: unitId,
      code: String(data.get("code") ?? "").trim(),
      name: String(data.get("name") ?? "").trim(),
      typeCode: String(data.get("typeCode") ?? ""),
      effectiveFrom: futureManilaDateToUtcMs(
        String(data.get("effectiveDate") ?? ""),
      ),
      reason,
    });
  }
  if (choice.action === "edit")
    return actions.edit({
      unitId,
      name: String(data.get("name") ?? "").trim(),
      reason,
    });
  if (choice.action === "reparent")
    return actions.reparent({
      unitId,
      parentId: String(data.get("parentId")) as Id<"orgUnits">,
      effectiveFrom: futureManilaDateToUtcMs(
        String(data.get("effectiveDate") ?? ""),
      ),
      reason,
    });
  return actions.deactivate({
    unitId,
    effectiveTo: futureManilaDateToUtcMs(
      String(data.get("effectiveDate") ?? ""),
    ),
    reason,
  });
}

export function OrgAdmin() {
  const permissions = useQuery(api.lib.capabilities.currentPermissions, {});
  const canManage = permissions?.capabilities.includes("admin.manage") ?? false;
  const [asOf, setAsOf] = useState(() => Date.now());
  const [previewDate, setPreviewDate] = useState("");
  const units = useQuery(api.org.queries.tree, { asOf });
  const unitTypes = useQuery(api.org.queries.types, {});
  const create = useMutation(api.org.mutations.create);
  const edit = useMutation(api.org.mutations.edit);
  const reparent = useMutation(api.org.mutations.reparent);
  const deactivate = useMutation(api.org.mutations.deactivate);
  const [choice, setChoice] = useState<{ unit: Unit; action: Action } | null>(
    null,
  );
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!choice || !canManage || pending) return;
    setError("");
    setNotice("");
    const form = event.currentTarget;
    const data = new FormData(form);
    setPending(true);
    try {
      await performOrgAction(choice, data, {
        create,
        edit,
        reparent,
        deactivate,
      });
      setChoice(null);
      setAsOf(previewDate ? manilaDateToUtcMs(previewDate) : Date.now());
      setNotice("Organization saved");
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

  const levelOf = (code: string) =>
    unitTypes?.find((type) => type.code === code)?.level;
  const [typeCode, setTypeCode] = useState("");
  const [parentId, setParentId] = useState("");
  const depthOf = (unit: Unit): number => {
    if (!unit.parentId) return 0;
    const parent = units?.find((candidate) => candidate._id === unit.parentId);
    return parent ? 1 + depthOf(parent) : 0;
  };
  const createParent = (units ?? []).find(
    (unit) =>
      unit.status === "active" &&
      (permissions?.scopeUnitIds.includes(unit._id) ?? false) &&
      (unitTypes ?? []).some(
        (type) =>
          levelOf(unit.typeCode) !== undefined &&
          type.level > levelOf(unit.typeCode)!,
      ),
  );
  const orderedUnits = (parentId?: Id<"orgUnits">): Unit[] =>
    (units ?? [])
      .filter((unit) => unit.parentId === parentId)
      .flatMap((unit) => [unit, ...orderedUnits(unit._id)]);
  const rows = orderedUnits().map((unit) => ({
    ...unit,
    id: unit._id,
    depth: depthOf(unit),
  }));
  const columns: DataColumn<Unit & { id: string; depth: number }>[] = [
    {
      key: "name",
      label: "Name",
      render: (row) => (
        <div
          data-depth={row.depth}
          style={{ paddingLeft: `${Math.min(row.depth, 8) * 16}px` }}
        >
          <span className="block text-sm font-medium">{row.name}</span>
          <span className="block font-mono text-xs text-muted">
            {row.code} · {typeLabel(row.typeCode, unitTypes)}
          </span>
        </div>
      ),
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
      key: "effective",
      label: "Effective",
      render: (row) => (
        <span className="whitespace-nowrap text-xs text-muted">
          {formatManilaDate(row.effectiveFrom)}
          {row.effectiveTo !== undefined
            ? ` – ${formatManilaDate(row.effectiveTo)}`
            : " onward"}
        </span>
      ),
    },
    {
      key: "actions",
      label: "Actions",
      align: "right",
      render: (row) => (
        <div className="flex max-w-full flex-wrap gap-2 sm:flex-nowrap sm:justify-end">
          {(["create", "edit", "reparent", "deactivate"] as const).map(
            (action) => (
              <Button
                key={action}
                size="sm"
                variant="outline"
                className="h-8 whitespace-nowrap"
                isDisabled={
                  !canManage ||
                  !!previewDate ||
                  !(permissions?.scopeUnitIds.includes(row._id) ?? false) ||
                  row.status !== "active" ||
                  (action === "create" &&
                    !(unitTypes ?? []).some(
                      (type) =>
                        levelOf(row.typeCode) !== undefined &&
                        type.level > levelOf(row.typeCode)!,
                    )) ||
                  ((action === "reparent" || action === "deactivate") &&
                    row.code === "SUNPRIDE")
                }
                onPress={() => {
                  setChoice({ unit: row, action });
                  setTypeCode("");
                  setParentId("");
                  setError("");
                  setNotice("");
                }}
              >
                {action === "create"
                  ? "Add below"
                  : action === "edit"
                    ? "Edit"
                    : action === "reparent"
                      ? "Move"
                      : "Remove"}
              </Button>
            ),
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="grid gap-4">
      <Card
        label="Organization"
        icon={<WorkspaceIcon name="admin" />}
        count={units?.length}
        flush
      >
        <div className="border-b border-separator px-4 py-3">
          <FormField label="As of" className="w-fit">
            <input
              type="date"
              aria-label="Preview date"
              value={previewDate}
              onChange={(event) => {
                const value = event.target.value;
                setPreviewDate(value);
                setAsOf(value ? manilaDateToUtcMs(value) : Date.now());
              }}
            />
          </FormField>
          {previewDate && canManage ? (
            <p className="mt-1 text-[13px] text-muted">
              Clear the date to add or edit the organization.
            </p>
          ) : null}
        </div>
        <SetupTable<(typeof rows)[number]>
          id="organization"
          noun={{ one: "entry", many: "entries" }}
          rows={units ? rows : null}
          rowKey={(r) => r._id}
          load={async (signal) =>
            (
              await apiFetch<Unit[]>("/api/v1/org/tree", {
                query: { asOf },
                signal,
              })
            ).map((u) => ({ ...u, id: u._id, depth: depthOf(u) }))
          }
          scope={JSON.stringify([permissions, asOf])}
          columns={[
            {
              ...setupColumn<(typeof rows)[number]>(
                "name",
                "Name",
                (r) => r.name,
                { primary: true },
              ),
              render: (r) => (
                <span
                  data-depth={r.depth}
                  style={{ paddingInlineStart: `${r.depth * 12}px` }}
                >
                  {r.name}
                </span>
              ),
            },
            setupColumn("code", "Code", (r) => r.code),
            setupColumn(
              "type",
              "Type",
              (r) => typeLabel(r.typeCode, unitTypes),
              { filter: true },
            ),
            setupColumn(
              "parent",
              "Branch or area",
              (r) =>
                units?.find((u) => u._id === r.parentId)?.name ?? "Company",
              { filter: true },
            ),
            setupColumn("status", "Status", (r) => formatStatus(r.status), {
              filter: true,
            }),
            setupColumn("from", "Effective", (r) => r.effectiveFrom, {
              filter: "date",
            }),
            setupColumn("to", "Ends", (r) => r.effectiveTo, { filter: "date" }),
            setupColumn("next", "Next step", () =>
              previewDate ? "Clear date to edit" : "Review organization",
            ),
          ]}
          rowEnd={(r) => columns.find((c) => c.key === "actions")?.render(r)}
          onAdd={
            canManage && !previewDate && createParent
              ? () => {
                  setChoice({ unit: createParent, action: "create" });
                  setTypeCode("");
                  setError("");
                  setNotice("");
                }
              : undefined
          }
        />
      </Card>
      {choice ? (
        <Card
          label={`${choice.action === "create" ? "Add below" : choice.action === "edit" ? "Edit" : choice.action === "reparent" ? "Move" : "Remove"} ${typeLabel(choice.unit.typeCode, unitTypes)} · ${choice.unit.name}`}
        >
          <form
            data-telemetry-id="org"
            onSubmit={submit}
            className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
          >
            {choice.action === "create" ? (
              <>
                <FormField label="Code">
                  <Input name="code" required />
                </FormField>
                <FormField label="Name">
                  <Input name="name" required />
                </FormField>
                <AdminSelectField
                  name="typeCode"
                  label="Type"
                  value={typeCode}
                  onChange={setTypeCode}
                  required
                  options={[
                    { id: "", label: "Select a type" },
                    ...(unitTypes ?? [])
                      .filter(
                        (type) =>
                          levelOf(choice.unit.typeCode) !== undefined &&
                          type.level > levelOf(choice.unit.typeCode)!,
                      )
                      .map((type) => ({
                        id: type.code,
                        label: typeLabel(type.code, unitTypes),
                      })),
                  ]}
                />
              </>
            ) : choice.action === "edit" ? (
              <FormField label="Name">
                <Input name="name" defaultValue={choice.unit.name} required />
              </FormField>
            ) : choice.action === "reparent" ? (
              <AdminSelectField
                name="parentId"
                label="Move under"
                value={parentId}
                onChange={setParentId}
                required
                options={[
                  { id: "", label: "Select a company, region or branch" },
                  ...(units ?? [])
                    .filter(
                      (unit) =>
                        unit._id !== choice.unit._id &&
                        unit._id !== choice.unit.parentId &&
                        unit.status === "active" &&
                        levelOf(unit.typeCode) !== undefined &&
                        levelOf(choice.unit.typeCode) !== undefined &&
                        levelOf(unit.typeCode)! <
                          levelOf(choice.unit.typeCode)!,
                    )
                    .map((unit) => ({
                      id: unit._id,
                      label: `${unit.code} · ${unit.name}`,
                    })),
                ]}
              />
            ) : null}
            {choice.action !== "edit" ? (
              <FormField label="Effective date">
                <input type="date" name="effectiveDate" required />
              </FormField>
            ) : null}
            <FormField label="Reason">
              <textarea
                className="min-h-20 rounded-[10px] border border-border bg-surface p-3 text-sm"
                name="reason"
                rows={2}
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
                isDisabled={!canManage}
                isPending={pending}
                className="h-10"
              >
                Save
              </Button>
              <Button
                type="button"
                variant="outline"
                className="h-10"
                onPress={() => setChoice(null)}
              >
                Cancel
              </Button>
            </div>
          </form>
        </Card>
      ) : null}
      {error && !choice ? (
        <Card label="Error">
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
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
