"use client";

import { useState } from "react";
import { Card } from "@sunpride/ui";
import { apiFetch, useApi } from "../../lib/api";
import { SetupTable, setupColumn } from "../list-page/setup-table";
import { formatStatus } from "../../lib/format";
import { coverageLine } from "./model";
import { usePermissions } from "../../lib/auth";
import { StorePinEditor } from "./store-pin-editor";

export type LocationRow = {
  id: string;
  code: string;
  name: string;
  address: string;
  located: boolean;
  status?: string;
  latitude?: number | null;
  longitude?: number | null;
};
export type Locations = {
  total: number;
  located: number;
  rows: LocationRow[];
  truncated: boolean;
};

const button =
  "inline-flex h-8 items-center rounded-lg border border-border bg-surface px-3 text-[13px] font-medium text-foreground hover:bg-default-soft";

/** Pure view: coverage line, "No location yet" filter and the store list. */
export function LocationCoverageView({
  data,
  term = "",
  onEdit,
  load,
  error,
  onRetry,
  storeHref = (id) => `/customers/customer?storeId=${encodeURIComponent(id)}`,
}: {
  data: Locations | null;
  missingOnly?: boolean;
  onMissingOnly?: (v: boolean) => void;
  /** The search text, so an empty result names it (L7). */
  term?: string;
  onEdit?: (store: LocationRow) => void;
  load?: (signal: AbortSignal) => Promise<Locations>;
  error?: string;
  onRetry?: () => void;
  storeHref?: (id: string) => string;
}) {
  const pct = data?.total ? (100 * data.located) / data.total : 0;
  return (
    <div className="grid gap-3">
      {data && (
        <div>
          <p className="text-sm font-medium">
            {coverageLine(data.located, data.total)}
          </p>
          <div
            className="mt-2 h-2 overflow-hidden rounded-full bg-default-soft"
            role="meter"
            aria-label="Stores with a verified location"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(pct)}
          >
            <div
              className="h-full bg-foreground"
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>
      )}
      <p className="text-sm text-muted">
        Approved customers with verified locations only. Complete missing
        locations in Drafts.
      </p>
      <SetupTable<LocationRow>
        id="customer-locations"
        noun={{ one: "store location", many: "store locations" }}
        rows={data?.rows.filter((r) => r.located) ?? null}
        rowKey={(r) => r.id}
        error={error}
        onRetry={onRetry}
        load={async (signal) => {
          if (!load) throw new Error("Refresh the page before downloading.");
          const fresh = await load(signal);
          if (fresh.truncated)
            throw new Error(
              "The location list is incomplete. Refresh the page.",
            );
          return fresh.rows.filter((r) => r.located);
        }}
        columns={[
          setupColumn("name", "Store", (r) => r.name, { primary: true }),
          setupColumn("code", "Code", (r) => r.code),
          setupColumn("address", "Address", (r) => r.address || "No address"),
          setupColumn(
            "status",
            "Status",
            (r) => (r.status ? formatStatus(r.status) : "Approved"),
            { filter: true },
          ),
          setupColumn(
            "location",
            "Location",
            (r) =>
              r.located ? "Location verified" : "Location not tagged yet",
            { filter: true },
          ),
          setupColumn("latitude", "Latitude", (r) => r.latitude),
          setupColumn("longitude", "Longitude", (r) => r.longitude),
          setupColumn("next", "Next step", () =>
            onEdit
              ? "Move pin if the location has changed"
              : "Review verified location",
          ),
        ]}
        rowHref={(r) => storeHref(r.id)}
        rowEnd={
          onEdit
            ? (r) => (
                <button
                  type="button"
                  className={button}
                  onClick={() => onEdit(r)}
                >
                  {r.located ? "Move pin" : "Set location"}
                </button>
              )
            : undefined
        }
      />
      {data && !data.rows.filter((r) => r.located).length && term && (
        <p className="text-sm text-muted">
          {term
            ? `No store named “${term}”.`
            : "No approved customers with verified locations yet."}
        </p>
      )}
      {data?.truncated ? (
        <p className="text-xs text-muted">
          Showing the first {data.rows.length}. Search to narrow.
        </p>
      ) : null}
    </div>
  );
}

export function LocationCoverage() {
  const { can } = usePermissions();
  const [editing, setEditing] = useState<LocationRow | null>(null);
  const read = (signal: AbortSignal) =>
    apiFetch<Locations>("/api/v1/masters/store-locations", {
      query: { complete: true },
      signal,
    });
  const result = useApi<Locations>(
    ["masters", "store-locations"],
    ({ signal }) => read(signal),
  );
  return (
    <Card label="Store locations">
      {editing && can("outlet.verify") ? (
        <StorePinEditor
          key={editing.id}
          store={editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
      <LocationCoverageView
        data={result.data ?? null}
        load={read}
        error={result.error?.userMessage}
        onRetry={() => void result.refetch()}
        onEdit={can("outlet.verify") ? setEditing : undefined}
      />
    </Card>
  );
}
