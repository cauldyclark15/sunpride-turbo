"use client";
import { Button } from "@heroui/react";
import { Card, WorkspaceIcon } from "@sunpride/ui";
import { api } from "./coverage-model";
import type { Id } from "./coverage-model";
import { useCoverageClient } from "./coverage-data";
import { useState } from "react";
import {
  collectSchedule,
  EXPORT_PAGE_SIZE,
  manilaMinute,
  type ScheduleFilters,
  type ScheduleHeader,
  type ScheduleRow,
} from "../lib/coverage-export";
import { CoveragePrint } from "./coverage-print";
import { coverageStatusLabel, slotKindLabel } from "../lib/coverage-view-model";
import {
  DownloadRefusal,
  TableDownloadButton,
} from "./list-page/table-download";
import { ReportFilters } from "./list-page/report-filters";
import {
  CoverageScopeSelect,
  useCoverageScopeOptions,
} from "./coverage-scope-filters";

type DownloadRow = ScheduleRow & { header: ScheduleHeader };
const column = (
  label: string,
  text: (row: DownloadRow) => string | number | undefined,
) => ({ label, text });
export const SCHEDULE_COLUMNS = [
  column("Manila month", (r) => r.header.localMonth),
  column("Salesman", (r) => r.header.assigneeName),
  column("Copy", (r) => r.header.version),
  column("Plan status", (r) => coverageStatusLabel(r.header.status)),
  column("Prepared by", (r) => r.header.preparedByName),
  column("Prepared at", (r) => manilaMinute(r.header.preparedAt)),
  column("Submitted by", (r) => r.header.submittedByName),
  column("Submitted at", (r) => manilaMinute(r.header.submittedAt)),
  column("Approved by", (r) => r.header.approvedByName),
  column("Approved at", (r) => manilaMinute(r.header.approvedAt)),
  column("Check code", (r) => r.header.signedHashPrefix),
  column("Service date", (r) => r.serviceDate),
  column("Stop", (r) => r.sequence),
  column("Kind", (r) => slotKindLabel(r.kind)),
  column("Outlet code", (r) => r.outletCode),
  column("Outlet / activity", (r) => r.name),
  column("Territory", (r) => r.territoryCode),
  column("Route", (r) => r.routeCode),
  column("Visit status", (r) =>
    r.visitStatus ? coverageStatusLabel(r.visitStatus) : "",
  ),
  column("Duration (min)", (r) => r.durationMinutes),
];

export function CoverageExport({ planId }: { planId: Id<"coveragePlans"> }) {
  const client = useCoverageClient();
  const options = useCoverageScopeOptions(planId);
  const [territoryId, setTerritory] = useState("");
  const [routeId, setRoute] = useState("");
  const [visitStatus, setStatus] = useState<
    "" | "planned" | "cancelled" | "replaced"
  >("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [printData, setPrintData] = useState<{
    header: ScheduleHeader;
    rows: ScheduleRow[];
    filters: ScheduleFilters;
  }>();
  function filters(): ScheduleFilters {
    const territory = options?.territories.find(
      (option) => option.id === territoryId,
    );
    const route = options?.routes.find((option) => option.id === routeId);
    return {
      territoryId: territoryId || undefined,
      routeId: routeId || undefined,
      visitStatus: visitStatus || undefined,
      territoryLabel: territory
        ? `${territory.code} · ${territory.name}`
        : undefined,
      routeLabel: route ? `${route.code} · ${route.name}` : undefined,
    };
  }
  function read(selected: ScheduleFilters) {
    return collectSchedule((cursor) =>
      client.query(api.coverage.exports.schedule, {
        planId,
        territoryId: selected.territoryId as Id<"territories"> | undefined,
        routeId: selected.routeId as Id<"routes"> | undefined,
        visitStatus: selected.visitStatus,
        paginationOpts: { cursor, numItems: EXPORT_PAGE_SIZE },
      }),
    );
  }
  async function downloadRows(scope: "all" | "filtered") {
    try {
      const { header, rows } = await read(scope === "all" ? {} : filters());
      return rows.map((row) => ({ ...row, header }));
    } catch (failure) {
      throw new DownloadRefusal(
        failure instanceof Error ? failure.message : "Download failed.",
      );
    }
  }
  async function print() {
    setBusy(true);
    setError("");
    setPrintData(undefined);
    const selected = filters();
    try {
      setPrintData({ ...(await read(selected)), filters: selected });
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not prepare the print. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  const picked = [
    territoryId && {
      key: "territory",
      label: `Territory: ${filters().territoryLabel ?? "Chosen"}`,
      clear: () => {
        setTerritory("");
        setPrintData(undefined);
      },
    },
    routeId && {
      key: "route",
      label: `Route: ${filters().routeLabel ?? "Chosen"}`,
      clear: () => {
        setRoute("");
        setPrintData(undefined);
      },
    },
    visitStatus && {
      key: "status",
      label: `Visit status: ${coverageStatusLabel(visitStatus)}`,
      clear: () => {
        setStatus("");
        setPrintData(undefined);
      },
    },
  ].filter((tag) => !!tag);
  return (
    <Card label="Export" icon={<WorkspaceIcon name="field" />}>
      <div className="grid gap-4">
        <ReportFilters
          active={picked}
          onClear={() => {
            setTerritory("");
            setRoute("");
            setStatus("");
            setPrintData(undefined);
          }}
        >
          <CoverageScopeSelect
            label="Territory"
            options={options?.territories ?? []}
            selected={territoryId}
            onSelect={(id) => {
              setTerritory(id);
              setPrintData(undefined);
            }}
          />
          <CoverageScopeSelect
            label="Route"
            options={options?.routes ?? []}
            selected={routeId}
            onSelect={(id) => {
              setRoute(id);
              setPrintData(undefined);
            }}
          />
          <label className="grid gap-1.5 text-[13px] font-medium">
            Visit status
            <select
              className="h-10 rounded-[10px] border border-border bg-surface px-3 text-sm"
              aria-label="Export visit status"
              value={visitStatus}
              onChange={(e) => {
                setStatus(e.target.value as typeof visitStatus);
                setPrintData(undefined);
              }}
            >
              <option value="">All</option>
              <option value="planned">Planned</option>
              <option value="cancelled">Cancelled</option>
              <option value="replaced">Replaced</option>
            </select>
          </label>
        </ReportFilters>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            variant="outline"
            className="h-12"
            isDisabled={busy}
            onPress={() => void print()}
          >
            Prepare print
          </Button>
          <TableDownloadButton
            config={{
              load: downloadRows,
              filtered: picked.length > 0,
              scope: JSON.stringify([
                planId,
                territoryId,
                routeId,
                visitStatus,
              ]),
              note: "Includes every stop in this plan you are allowed to see.",
            }}
            columns={SCHEDULE_COLUMNS}
            chosen={[]}
            rowKey={(row) => row.slotKey}
            name="coverage"
          />
        </div>
        {busy && <p>Loading all pages…</p>}
        {error && <p role="alert">{error}</p>}
        {printData && <CoveragePrint {...printData} />}
      </div>
    </Card>
  );
}
