"use client";
import { Button, Input } from "@heroui/react";
import { apiFetch, useApi, useLive } from "../lib/api";
import { usePermissions } from "../lib/auth";
import { useVanCommand } from "./van/use-command";
import type { DamageRow } from "./van/model";
import { Card } from "@sunpride/ui";
import { useState } from "react";
import {
  RecordsTable,
  fact,
  dateFact,
  type RecordColumn,
} from "./list-page/records-table";
import { collectTablePages } from "./list-page/table-model";
import { useUrlParam } from "../lib/use-url-tab";
import { formatStatus } from "../lib/format";
const REASONS: Record<string, string> = {
  crushed: "Crushed",
  leaking: "Leaking",
  expired: "Expired",
  spoiled: "Spoiled",
  other: "Other",
};
export function damageReasonLabel(reason: string) {
  return REASONS[reason] ?? reason;
}
export function formatDamageQuantity(base: bigint, scale: bigint) {
  if (scale <= 1n) return base.toString();
  const whole = base / scale,
    rest = base % scale;
  if (rest === 0n) return whole.toString();
  const digits = scale.toString().length - 1;
  if (10n ** BigInt(digits) !== scale) return `${base}/${scale}`;
  return `${whole}.${rest.toString().padStart(digits, "0").replace(/0+$/, "")}`;
}
export function damageErrorMessage(error: unknown) {
  if (error instanceof Error) return error.message;
  const data = (error as { data?: unknown } | null)?.data;
  return typeof data === "string" && data.trim()
    ? data.trim()
    : "Action failed. Try again.";
}
export async function readDamages(signal: AbortSignal, view = "") {
  return collectTablePages<DamageRow>(
    async (cursor) => {
      const page = await apiFetch<{
        items: DamageRow[];
        nextCursor: string | null;
      }>("/api/v1/van/damage", {
        query: { cursor, view: view || undefined },
        signal,
      });
      return { rows: [...page.items], next: page.nextCursor };
    },
    (row) => row.damageId,
    signal,
  );
}
export const damageColumns: RecordColumn<DamageRow>[] = [
  fact("name", "Product", (r) => r.productName, { primary: true }),
  fact("code", "Code", (r) => r.productCode),
  fact("trip", "Trip number", (r) => r.tripNumber),
  fact("seller", "Salesman", (r) => r.sellerName, { filter: "select" }),
  dateFact("date", "Date", (r) => r.recordedAt),
  fact(
    "quantity",
    "Quantity",
    (r) =>
      formatDamageQuantity(BigInt(r.quantityBase), BigInt(r.quantityScale)),
    { sortValue: (r) => Number(r.quantityBase) / Number(r.quantityScale) },
  ),
  fact("uom", "UOM", (r) => r.uomCode, { filter: "select" }),
  fact("reason", "Reason", (r) => damageReasonLabel(r.reason), {
    filter: "select",
  }),
  fact("note", "Note", (r) => r.note ?? "None"),
  fact("photo", "Photo", (r) => (r.photoUrl ? "Available" : "No photo"), {
    render: (r) =>
      r.photoUrl ? (
        <a
          href={r.photoUrl}
          target="_blank"
          rel="noreferrer"
          className="underline"
        >
          View photo
        </a>
      ) : (
        "No photo"
      ),
  }),
  fact("status", "Status", (r) => formatStatus(r.status), { filter: "select" }),
  fact("decider", "Decided by", (r) => r.decidedByName ?? "Not decided", {
    filter: "select",
  }),
  dateFact("decided", "Decided", (r) => r.decidedAt),
  fact("decision", "Decision note", (r) => r.decisionNote ?? "None"),
  fact("next", "Next step", (r) =>
    r.decidedAt
      ? "Recorded"
      : r.canDecide
        ? "Supervisor to decide"
        : "Another supervisor decides this one",
  ),
];
function DamageActions({ row }: { row: DamageRow }) {
  const decide = useVanCommand<
    { damageId: string; decision: "approve" | "reject"; note?: string },
    unknown
  >("/api/v1/van/damage/decide");
  const [note, setNote] = useState(""),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState("");
  if (!row.canDecide) return null;
  async function run(decision: "approve" | "reject") {
    if (busy) return;
    if (decision === "reject" && !note.trim()) {
      setNotice("Say why the damage is rejected");
      return;
    }
    setBusy(true);
    try {
      await decide({
        damageId: row.damageId,
        decision,
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      setNotice("");
    } catch (error) {
      setNotice(damageErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="grid min-w-56 gap-2">
      <Input
        aria-label={`Decision note for ${row.productCode}`}
        placeholder="Note (required to reject)"
        maxLength={300}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <div className="flex flex-wrap gap-2">
        <Button isDisabled={busy} onPress={() => void run("reject")}>
          Reject
        </Button>
        <Button isDisabled={busy} onPress={() => void run("approve")}>
          Approve
        </Button>
      </div>
      {notice && <p role="alert">{notice}</p>}
    </div>
  );
}
function DamageList({ decided = false }: { decided?: boolean }) {
  const permissions = usePermissions();
  const query = useApi<DamageRow[]>(
    permissions.can("van.read")
      ? ["van", "damage", decided ? "decided" : "waiting", "complete"]
      : null,
    ({ signal }) => readDamages(signal, decided ? "decided" : ""),
  );
  useLive(["van"], [["van"]]);
  if (!permissions.can("van.read")) return null;
  return (
    <RecordsTable
      id={decided ? "damage-decided" : "damage"}
      noun={{ one: "damage record", many: "damage records" }}
      rows={query.data ?? null}
      columns={damageColumns}
      rowKey={(r) => r.damageId}
      load={(signal) => readDamages(signal, decided ? "decided" : "")}
      error={query.error?.userMessage}
      onRetry={() => void query.refetch()}
      rowEnd={decided ? undefined : (row) => <DamageActions row={row} />}
    />
  );
}
export function VanDamageApprovals() {
  const [view, setView] = useUrlParam("damage");
  return (
    <Card label="Truck damage">
      <DamageList />
      {view === "decided" ? (
        <DecidedDamage />
      ) : (
        <Button className="mt-4 min-h-11" onPress={() => setView("decided")}>
          Show older
        </Button>
      )}
    </Card>
  );
}
export function DecidedDamage() {
  return (
    <section aria-label="Truck damage decided">
      <h3>Decided</h3>
      <DamageList decided />
    </section>
  );
}
