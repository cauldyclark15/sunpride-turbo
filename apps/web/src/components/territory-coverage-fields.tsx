"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { FormField } from "@sunpride/ui";
import { useQuery } from "./master-data/api";
import { SetupRecords } from "./list-page/setup-records";
import { CustomerRecordDrawer } from "./customers/customer-record-drawer";
import { readSetupRows, readSetupValue } from "./list-page/setup-reader";
import type { Coverage, CoverageInput, ReadMap } from "./master-data/model";

export function readCoverageForm(data: Pick<FormData, "get">): CoverageInput {
  const raw = data.get("coverage");
  return raw ? (JSON.parse(String(raw)) as CoverageInput) : {};
}
const label = (row: {
  name: string;
  municipalityName?: string;
  provinceName?: string;
}) =>
  [row.name, row.municipalityName, row.provinceName]
    .filter(Boolean)
    .join(" · ");
const button = "rounded-lg border border-border px-3 py-2 text-sm";

export function TerritoryCoverageFields({
  initial,
}: {
  initial?: ReadMap["territories/detail"];
}) {
  const [type, setType] = useState(
    () => initial?.territory.territoryType ?? "location",
  );
  const [chosen, setChosen] = useState<Coverage[]>(
    () => initial?.coverage ?? [],
  );
  const [kind, setKind] = useState("municipality");
  const places = useQuery(
    "territories/places",
    type === "location" ? { kind, complete: true } : "skip",
  );
  const groups = useQuery(
    "customer-groups/list",
    type === "customer_group" ? { allPages: true } : "skip",
  );
  const options: Coverage[] =
    type === "location"
      ? (places?.options ?? []).map((row) => ({
          ...row,
          _id: row.code,
          ...(kind === "municipality"
            ? { municipalityCode: row.code }
            : { barangayCode: row.code }),
        }))
      : (groups?.page ?? []).map((row) => ({
          ...row,
          customerGroupId: row._id,
        }));
  const value: CoverageInput = {
    territoryType: type,
    municipalityCodes: chosen.flatMap((r) =>
      r.municipalityCode ? [r.municipalityCode] : [],
    ),
    barangayCodes: chosen.flatMap((r) =>
      r.barangayCode ? [r.barangayCode] : [],
    ),
    customerGroupIds: chosen.flatMap((r) =>
      r.customerGroupId ? [r.customerGroupId] : [],
    ),
  };
  return (
    <fieldset className="grid min-w-0 grid-cols-1 gap-3 sm:col-span-2">
      <input type="hidden" name="coverage" value={JSON.stringify(value)} />
      <FormField label="Territory type">
        <select
          value={type}
          onChange={(e) => {
            setType(e.target.value as typeof type);
            setChosen([]);
          }}
        >
          <option value="location">Location</option>
          <option value="customer_group">Customer group</option>
        </select>
      </FormField>
      <p className="text-sm text-muted">
        Choose groups or places. Manual assignments take priority.
      </p>
      {type === "location" && (
        <FormField label="Place type">
          <select
            value={kind}
            onChange={(e) => {
              setKind(e.target.value);
            }}
          >
            <option value="municipality">City / Municipality</option>
            <option value="barangay">Barangay</option>
          </select>
        </FormField>
      )}
      <SetupRecords<Coverage>
        id={`coverage-choices-${type}-${kind}`}
        noun="Coverage choices"
        rows={places || groups ? options : null}
        rowKey={(r) => r._id}
        load={async (signal) => {
          if (type === "customer_group")
            return (
              await readSetupRows<Coverage>("customer-groups/list", {}, signal)
            ).map((r) => ({ ...r, customerGroupId: r._id }));
          return (
            await readSetupValue(
              "territories/places",
              { kind, complete: true },
              signal,
            )
          ).options.map((r) => ({
            ...r,
            _id: r.code,
            ...(kind === "municipality"
              ? { municipalityCode: r.code }
              : { barangayCode: r.code }),
          }));
        }}
        facts={[
          ["Place or group", (r) => r.name],
          ["Municipality", (r) => r.municipalityName, true],
          ["Province", (r) => r.provinceName, true],
          ["Code", (r) => r.municipalityCode ?? r.barangayCode],
          ["Next step", () => "Add to territory"],
        ]}
        actions={(row) => {
          const exists = chosen.some(
            (r) =>
              (r.municipalityCode ?? r.barangayCode ?? r.customerGroupId) ===
              row._id,
          );
          return (
            <button
              type="button"
              className={button}
              disabled={exists}
              onClick={() => setChosen((old) => [...old, row])}
            >
              {exists ? "Added" : "Add"}
            </button>
          );
        }}
      />
      <h4>Selected {type === "location" ? "places" : "groups"}</h4>
      <SetupRecords<Coverage>
        id={`coverage-selected-${type}`}
        noun="Selected coverage"
        rows={chosen}
        rowKey={(r) => r._id}
        load={async (signal) => {
          const allowed =
            type === "customer_group"
              ? await readSetupRows<Coverage>(
                  "customer-groups/list",
                  {},
                  signal,
                )
              : (
                  await Promise.all(
                    ["municipality", "barangay"].map(async (k) =>
                      (
                        await readSetupValue(
                          "territories/places",
                          { kind: k, complete: true },
                          signal,
                        )
                      ).options.map((r) => ({ ...r, _id: r.code })),
                    ),
                  )
                ).flat();
          return chosen.filter((r) =>
            allowed.some(
              (a) =>
                a._id ===
                (r.customerGroupId ?? r.municipalityCode ?? r.barangayCode),
            ),
          );
        }}
        facts={[
          ["Place or group", (r) => r.name],
          ["Municipality", (r) => r.municipalityName, true],
          ["Province", (r) => r.provinceName, true],
          ["Code", (r) => r.municipalityCode ?? r.barangayCode],
          ["Next step", () => "Keep or remove"],
        ]}
        actions={(row) => (
          <button
            type="button"
            className={button}
            aria-label={`Remove ${label(row)}`}
            onClick={() =>
              setChosen((old) => old.filter((r) => r._id !== row._id))
            }
          >
            Remove
          </button>
        )}
      />
      {!chosen.length && (
        <p>
          No places or groups selected. Manual assignments will keep working.
        </p>
      )}
      {type === "customer_group" && (
        <Link className="underline" href="/admin?section=customer-groups">
          Add a group or link its stores in Setup &gt; Customer groups
        </Link>
      )}
    </fieldset>
  );
}

/** SP-0222: store-list read for the territory/group pickers; typing searches name, code,
 * city/barangay and territory (not the address province, which matched every store). */
export function storeListArgs(
  search: string,
  cursor: string | null,
  filters: Record<string, unknown> = {},
) {
  return {
    ...filters,
    q: search.trim(),
    searchIn: "store",
    status: "active",
    paginationOpts: { numItems: 25, cursor },
  };
}

export function TerritoryStores({ territoryId }: { territoryId: string }) {
  const listId = useId();
  const [showStores, setShowStores] = useState(true);
  const [openStore, setOpenStore] = useState<string | null>(null);
  const stores = useQuery("outlets/list", {
    territoryId,
    status: "active",
    allPages: true,
  });
  return (
    <section className="grid min-w-0 gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4>Stores in this territory</h4>
        <button
          type="button"
          className={button}
          aria-expanded={showStores}
          aria-controls={listId}
          onClick={() => setShowStores((shown) => !shown)}
        >
          {showStores ? "Hide stores" : "Show stores"}
        </button>
      </div>
      <div id={listId} hidden={!showStores}>
        <div className="grid gap-2">
          <SetupRecords
            id="territory-stores"
            noun="Territory stores"
            rows={stores?.page ?? null}
            rowKey={(r) => r._id}
            scope={territoryId}
            load={(signal) =>
              readSetupRows<ReadMap["outlets/list"]["page"][number]>(
                "outlets/list",
                { territoryId, status: "active" },
                signal,
              )
            }
            facts={[
              ["Store", (r) => r.name],
              ["Code", (r) => r.code],
              ["Status", (r) => r.status, true],
              ["Channel", (r) => r.channel, true],
              ["Address", (r) => r.address],
              ["Next step", () => "Review customer"],
            ]}
            onRow={(r) => setOpenStore(r._id)}
          />
        </div>
      </div>
      <CustomerRecordDrawer customerId={openStore} onClose={setOpenStore} />
    </section>
  );
}
