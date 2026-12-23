"use client";
import { apiFetch } from "../../lib/api";
import { formatDateTime } from "../../lib/format";
import { RecordTable, fact, dateFilters } from "../list-page/record-table";
import type { LegacyZData, LegacyZDevice } from "./discount-rules";
const words: Record<LegacyZDevice["state"], string> = {
  current: "Can use a supervisor PIN",
  signs_with_pin: "Uses a supervisor PIN",
  older: "Older build",
  unknown: "Build not reported yet",
};

export function TillBuildsTable({ data }: { data: LegacyZData }) {
  return (
    <RecordTable<LegacyZDevice>
      id="till-builds"
      noun={{ one: "till", many: "tills" }}
      rows={data.devices}
      rowKey={(r) => r.deviceId}
      load={async (signal) =>
        (await apiFetch<LegacyZData>("/api/v1/storepos/legacy-z", { signal }))
          .devices
      }
      columns={[
        {
          ...fact<LegacyZDevice>("tag", "Phone tag", (r) => r.tag || "Not set"),
          primary: true,
        },
        fact("name", "Till", (r) => r.register ?? "Not assigned"),
        fact("store", "Store", (r) => r.store ?? "Not assigned"),
        fact("person", "Person", (r) => r.person || "Not assigned"),
        fact("build", "App build", (r) => r.buildName ?? "Not reported"),
        fact(
          "number",
          "Build number",
          (r) => (r.buildCode == null ? "Not reported" : String(r.buildCode)),
          (r) => r.buildCode,
        ),
        fact("status", "Status", (r) => words[r.state]),
        fact(
          "seen",
          "Last seen",
          (r) =>
            r.lastSeenAt == null
              ? "Not reported"
              : formatDateTime(r.lastSeenAt),
          (r) => r.lastSeenAt,
        ),
        fact("quiet", "Connection", (r) =>
          r.lastSeenAt == null
            ? "Not reported"
            : r.quiet
              ? `Quiet for ${data.quietDays}+ days`
              : "Recently seen",
        ),
        fact(
          "uses",
          "Old way used · last 30 days",
          (r) => String(r.legacyZ30d),
          (r) => r.legacyZ30d,
        ),
        fact(
          "last",
          "Last old-way closing",
          (r) =>
            r.lastLegacyZ == null ? "Never" : formatDateTime(r.lastLegacyZ),
          (r) => r.lastLegacyZ,
        ),
        fact("next", "Next step", (r) =>
          r.needsUpdate
            ? "Needs an update"
            : r.quiet
              ? "Check this till"
              : "No PIN update needed",
        ),
      ]}
      filters={[
        { key: "status", label: "Status", value: (r) => words[r.state] },
        {
          key: "store",
          label: "Store",
          value: (r) => r.store ?? "Not assigned",
        },
        {
          key: "person",
          label: "Person",
          value: (r) => r.person || "Not assigned",
        },
        {
          key: "update",
          label: "App update",
          value: (r) => (r.needsUpdate ? "Needs review" : "PIN supported"),
        },
        ...dateFilters<LegacyZDevice>((r) => r.lastSeenAt),
      ]}
    />
  );
}
