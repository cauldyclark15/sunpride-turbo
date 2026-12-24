"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { Card, FormField } from "@sunpride/ui";
import { useQuery, useMutation } from "./master-data/api";
import type { CustomerGroup, Outlet } from "./master-data/model";
import { SetupTable, setupColumn } from "./list-page/setup-table";
import { readSetupRows } from "./list-page/setup-reader";
import { useSetupParam } from "./master-data/location";
import { setTableLocation } from "./list-page/table-location";
import { CustomerRecordDrawer } from "./customers/customer-record-drawer";

const button =
  "min-h-11 rounded-lg border border-border px-3 py-2 text-sm disabled:opacity-50";
type GroupRow = CustomerGroup & { visibleStoreCount?: number };
function groupRows(groups: CustomerGroup[], stores?: Outlet[]): GroupRow[] {
  return groups.map((g) => ({
    ...g,
    visibleStoreCount: stores
      ? stores.filter((o) => o.customerGroupId === g._id).length
      : undefined,
  }));
}
export function CustomerGroupsAdmin() {
  const permissions = useQuery("org/permissions", {});
  const canRead = permissions?.capabilities.includes("territory.read") ?? false;
  const canReadStores =
    permissions?.capabilities.includes("outlet.read") ?? false;
  const canManage =
    !!permissions?.national &&
    permissions.capabilities.includes("territory.manage");
  const groupId = useSetupParam("group");
  // Setup health links here to show stores with no place or group.
  const missingOnly = useSetupParam("missingCoverage") === "true";
  useEffect(() => {
    if (missingOnly)
      setTableLocation({
        missingCoverage: null,
        "group-stores.coverage": "Missing",
        // Setup health counts active stores only.
        "group-stores.status": "Active",
      });
  }, [missingOnly]);
  const [editing, setEditing] = useState<CustomerGroup>();
  const [showForm, setShowForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [openStore, setOpenStore] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [linkReason, setLinkReason] = useState("");
  const groups = useQuery(
    "customer-groups/list",
    canRead ? { allPages: true } : "skip",
  );
  const stores = useQuery(
    "outlets/list",
    canReadStores ? { allPages: true } : "skip",
  );
  const selected = groups?.page.find((g) => g._id === groupId);
  const save = useMutation("customer-groups/save");
  const link = useMutation("customer-groups/link-stores");
  async function saveGroup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !canManage) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await save({
        ...(editing
          ? { customerGroupId: editing._id }
          : { code: String(form.get("code") ?? "") }),
        name: String(form.get("name") ?? ""),
        reason: String(form.get("reason") ?? ""),
      });
      setShowForm(false);
      setNotice("Group saved. Choose a group to manage its stores.");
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
  async function linkStores(ids: string[], remove = false) {
    if (!ids.length || busy || !canManage || (!remove && !selected)) return;
    if (!linkReason.trim()) {
      setError("Enter the reason for changing these store links.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      // The existing writer accepts 100 stores per request; do not limit selection.
      for (let i = 0; i < ids.length; i += 100)
        await link({
          outletIds: ids.slice(i, i + 100),
          ...(!remove && selected ? { customerGroupId: selected._id } : {}),
          reason: linkReason.trim(),
        });
      setLinkReason("");
      setNotice(
        remove
          ? "Selected stores removed from their groups. Location coverage applies unless manually assigned."
          : "Stores linked. Manual assignments still take priority.",
      );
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
  const storeColumns = [
    setupColumn<Outlet>("name", "Store", (r) => r.name, { primary: true }),
    setupColumn<Outlet>("code", "Code", (r) => r.code),
    setupColumn<Outlet>(
      "group",
      "Customer group",
      (r) =>
        groups?.page.find((g) => g._id === r.customerGroupId)?.name ??
        (r.customerGroupId ? "Group linked" : "No group"),
      { filter: true },
    ),
    setupColumn<Outlet>("territory", "Territory", (r) => r.territoryName, {
      filter: true,
    }),
    setupColumn<Outlet>("route", "Route", (r) => r.routeName, { filter: true }),
    setupColumn<Outlet>("channel", "Channel", (r) => r.channel, {
      filter: true,
    }),
    setupColumn<Outlet>(
      "status",
      "Status",
      (r) =>
        r.status === "active"
          ? "Active"
          : r.status === "inactive"
            ? "Inactive"
            : "Prospect",
      { filter: true },
    ),
    setupColumn<Outlet>(
      "coverage",
      "Place or group",
      (r) => (!r.customerGroupId && !r.hasPlace ? "Missing" : "Set"),
      { filter: true },
    ),
    setupColumn<Outlet>("next", "Next step", (r) =>
      r.customerGroupId ? "Review group" : "Choose group",
    ),
  ];
  return (
    <Card label="Customer groups">
      <div className="grid gap-4">
        <p>Group stores by chain or key account.</p>
        {!canRead ? (
          <p>Territory access required.</p>
        ) : (
          <>
            {showForm && canManage && (
              <form
                data-telemetry-id="customer_groups_save_group"
                key={editing?._id ?? "new"}
                className="grid gap-3"
                onSubmit={saveGroup}
              >
                {!editing && (
                  <FormField label="Group code">
                    <input name="code" required maxLength={40} />
                  </FormField>
                )}
                <FormField label="Group name">
                  <input
                    name="name"
                    required
                    maxLength={200}
                    defaultValue={editing?.name}
                  />
                </FormField>
                <FormField label="Reason for this change">
                  <input name="reason" required maxLength={500} />
                </FormField>
                <div className="flex gap-2">
                  <button className={button} disabled={busy}>
                    Save group
                  </button>
                  <button
                    type="button"
                    className={button}
                    onClick={() => setShowForm(false)}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}
            <SetupTable<GroupRow>
              id="customer-groups"
              noun={{ one: "customer group", many: "customer groups" }}
              rows={
                groups
                  ? groupRows(
                      groups.page,
                      canReadStores ? stores?.page : undefined,
                    )
                  : null
              }
              rowKey={(r) => r._id}
              load={async (signal) => {
                const [freshGroups, freshStores] = await Promise.all([
                  readSetupRows<CustomerGroup>(
                    "customer-groups/list",
                    {},
                    signal,
                  ),
                  canReadStores
                    ? readSetupRows<Outlet>("outlets/list", {}, signal)
                    : undefined,
                ]);
                return groupRows(freshGroups, freshStores);
              }}
              scope={JSON.stringify(permissions)}
              columns={[
                setupColumn("name", "Group", (r) => r.name, { primary: true }),
                setupColumn("code", "Code", (r) => r.code),
                setupColumn("status", "Status", () => "Active", {
                  filter: true,
                }),
                setupColumn(
                  "stores",
                  "Visible stores",
                  (r) => r.visibleStoreCount ?? "Not available",
                ),
                setupColumn("added", "Added on", (r) => r._creationTime, {
                  filter: "date",
                }),
                setupColumn("next", "Next step", () => "Manage stores"),
              ]}
              onRow={(r) =>
                setTableLocation({
                  group: r._id,
                  "group-stores.group": r.name,
                  "group-stores.page": null,
                })
              }
              onAdd={
                canManage
                  ? () => {
                      setEditing(undefined);
                      setShowForm(true);
                    }
                  : undefined
              }
              rowEnd={
                canManage
                  ? (r) => (
                      <button
                        className={button}
                        onClick={() => {
                          setEditing(r);
                          setShowForm(true);
                        }}
                      >
                        Edit
                      </button>
                    )
                  : undefined
              }
            />
            {canReadStores && (
              <>
                <h3>{selected ? `Stores for ${selected.name}` : "Stores"}</h3>
                <p>
                  <Link href="/customers" className="underline">
                    Open Customers to complete a store’s city or barangay.
                  </Link>{" "}
                  Link a store below, then choose its group in Setup &gt;
                  Territories.
                </p>
                {selected && (
                  <button
                    className={`${button} justify-self-start`}
                    onClick={() =>
                      setTableLocation({
                        group: null,
                        "group-stores.group": null,
                        "group-stores.page": null,
                      })
                    }
                  >
                    All groups
                  </button>
                )}
                {canManage && (
                  <FormField label="Reason for changing store links">
                    <input
                      value={linkReason}
                      onChange={(e) => setLinkReason(e.target.value)}
                      maxLength={500}
                      required
                    />
                  </FormField>
                )}
                <SetupTable<Outlet>
                  id="group-stores"
                  noun={{ one: "store", many: "stores" }}
                  rows={stores?.page ?? null}
                  rowKey={(r) => r._id}
                  columns={storeColumns}
                  load={(signal) => readSetupRows("outlets/list", {}, signal)}
                  scope={JSON.stringify(permissions)}
                  onRow={(r) => setOpenStore(r._id)}
                  bulkActions={
                    canManage && !busy
                      ? [
                          ...(selected
                            ? [
                                {
                                  label: `Link to ${selected.name}`,
                                  run: (rows: Outlet[]) =>
                                    linkStores(rows.map((r) => r._id)),
                                },
                              ]
                            : []),
                          {
                            label: "Remove from groups",
                            run: (rows) =>
                              linkStores(
                                rows.map((r) => r._id),
                                true,
                              ),
                          },
                        ]
                      : []
                  }
                />
              </>
            )}
            {!canManage && (
              <p>
                A national administrator can maintain groups and their store
                links.
              </p>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        <CustomerRecordDrawer customerId={openStore} onClose={setOpenStore} />
      </div>
    </Card>
  );
}
