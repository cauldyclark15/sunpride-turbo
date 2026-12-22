"use client";

import { useState } from "react";
import { mutate } from "../lib/api";

export type DataKind = "live" | "test" | "unmarked";
export const dataKindLabel = (kind?: string | null) =>
  kind === "test" ? "Test data" : kind === "live" ? "Live data" : "Not marked";

export function DataKindBadge({ kind }: { kind?: string | null }) {
  return (
    <span
      className={`inline-flex rounded-md px-2 py-1 text-xs font-medium ${kind === "test" ? "bg-[#fdf3e1] text-[#8a5309]" : kind === "live" ? "bg-[#e6f4ea] text-[#1f7a43]" : "bg-default-soft text-muted"}`}
    >
      {dataKindLabel(kind)}
    </span>
  );
}

export function DataKindSelect({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="grid gap-1 text-sm">
      Data label
      <select
        className="h-11 rounded-xl border border-border px-3"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">All data</option>
        <option value="live">Live data</option>
        <option value="test">Test data</option>
        <option value="unmarked">Not marked</option>
      </select>
    </label>
  );
}

export async function saveDataKind(
  type: string,
  ids: string[],
  dataKind: "live" | "test",
) {
  return mutate(
    "/api/v1/masters/record-data",
    { type, ids, dataKind },
    {
      invalidate: [["record-data"], ["customers"], ["masters"]],
    },
  );
}

export function useDataKindActions(type: string) {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  async function mark(ids: string[], kind: "live" | "test") {
    if (pending) return;
    setPending(true);
    setMessage("");
    try {
      await saveDataKind(type, ids, kind);
      setMessage(
        `${ids.length} ${ids.length === 1 ? "record" : "records"} marked as ${dataKindLabel(kind).toLowerCase()}.`,
      );
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Could not save the label. Try again.",
      );
    } finally {
      setPending(false);
    }
  }
  return { pending, message, mark };
}

export function DataKindCheckbox({
  kind,
  name,
  disabled,
  onChange,
}: {
  kind?: string | null;
  name: string;
  disabled?: boolean;
  onChange: (kind: "live" | "test") => void;
}) {
  return (
    <label className="inline-flex min-h-11 items-center gap-2 text-sm">
      <input
        type="checkbox"
        className="size-5"
        checked={kind === "test"}
        disabled={disabled}
        aria-label={`Test data: ${name}`}
        onChange={(e) => onChange(e.target.checked ? "test" : "live")}
      />
      Test data
      {kind !== "test" ? <DataKindBadge kind={kind} /> : null}
    </label>
  );
}
