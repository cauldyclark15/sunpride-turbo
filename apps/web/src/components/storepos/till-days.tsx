"use client";
import { formatDate } from "../../lib/format";
import { formatDateTime } from "../../lib/format";
import { RecordTable, fact, dateFilters } from "../list-page/record-table";
import { money as peso } from "../orders/model";

import { useState, type FormEvent } from "react";
import { actionErrorMessage } from "../../lib/api/errors";
import { apiFetch, mutate, useApi, useLive } from "../../lib/api";
import { DocNumber } from "../ops";
import { MovementsList, CashMovementForm } from "./cash-movements";
import { OverridesList } from "./overrides-review";
import { ReadingSheet, ZHistoryList } from "./reading-sheet";
import {
  dayNextStep,
  dayStatusWords,
  money,
  sessionStatusWords,
  type DayDetail,
  type PrintModel,
  type SessionRow,
  type TillDaySummary,
  type ZSummary,
} from "./store-day-model";

const primary =
  "min-h-12 rounded-xl bg-[#EF5706] px-5 text-base font-semibold text-white disabled:opacity-50";
const secondary = "min-h-12 rounded-xl border border-border px-4 text-base";

/** Registers at a glance: one card per register with its latest day and the one next step. */
export function RegistersBoard({
  days,
  onOpen,
}: {
  days: TillDaySummary[];
  onOpen: (day: TillDaySummary) => void;
}) {
  const latest = new Map<string, TillDaySummary>();
  for (const d of days) {
    const have = latest.get(d.registerId);
    if (!have || d.businessDate > have.businessDate)
      latest.set(d.registerId, d);
  }
  return (
    <TillDaysList
      days={[...latest.values()]}
      onOpen={onOpen}
      id="registers"
      load={async (signal) => {
        const fresh = (
          await apiFetch<{ days: TillDaySummary[] }>(
            "/api/v1/storepos/days?all=1",
            { signal },
          )
        ).days;
        const byRegister = new Map<string, TillDaySummary>();
        for (const day of fresh)
          if (
            !byRegister.has(day.registerId) ||
            byRegister.get(day.registerId)!.businessDate < day.businessDate
          )
            byRegister.set(day.registerId, day);
        return [...byRegister.values()];
      }}
    />
  );
}

/** Today's till days, newest first. Days that need attention come first (queue-first). */
export function TillDaysList({
  days,
  onOpen,
  id = "till-days",
  load = async (signal) =>
    (
      await apiFetch<{ days: TillDaySummary[] }>(
        "/api/v1/storepos/days?all=1",
        { signal },
      )
    ).days,
}: {
  days: TillDaySummary[];
  onOpen: (day: TillDaySummary) => void;
  id?: string;
  load?: (signal: AbortSignal) => Promise<TillDaySummary[]>;
}) {
  const rank = (d: TillDaySummary) =>
    d.canZ ? 0 : d.status === "open" ? 1 : d.status === "closing" ? 2 : 3;
  const sorted = [...days].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      b.businessDate.localeCompare(a.businessDate) ||
      a.registerName.localeCompare(b.registerName),
  );
  return (
    <RecordTable<TillDaySummary>
      id={id}
      noun={{ one: "till day", many: "till days" }}
      rows={sorted}
      rowKey={(r) => r.id}
      onRow={onOpen}
      load={load}
      columns={[
        {
          ...fact<TillDaySummary>(
            "register",
            "Register",
            (r) => r.registerName,
          ),
          primary: true,
        },
        fact("number", "Number", (r) => r.number ?? "Not set"),
        fact("store", "Store", (r) => r.storeName),
        fact("terminal", "Terminal", (r) => r.terminal),
        fact("status", "Status", (r) => dayStatusWords(r.status)),
        fact(
          "date",
          "Day",
          (r) => formatDate(r.businessDate),
          (r) => r.businessDate,
        ),
        fact(
          "sessions",
          "Sessions",
          (r) => String(r.sessions),
          (r) => r.sessions,
        ),
        fact(
          "open",
          "Open sessions",
          (r) => String(r.openSessions),
          (r) => r.openSessions,
        ),
        fact(
          "sales",
          "Sales",
          (r) => peso(money(r.netSalesCentavos)),
          (r) => money(r.netSalesCentavos),
        ),
        fact(
          "z",
          "Z reading",
          (r) => (r.zCounter == null ? "Not yet" : `Z no. ${r.zCounter}`),
          (r) => r.zCounter,
        ),
        fact("next", "Next step", (r) =>
          r.canZ
            ? "Run Z reading"
            : r.openSessions
              ? "Close cashier sessions"
              : "View day",
        ),
      ]}
      filters={[
        {
          key: "status",
          label: "Status",
          value: (r) => dayStatusWords(r.status),
        },
        { key: "store", label: "Store", value: (r) => r.storeName },
        { key: "register", label: "Register", value: (r) => r.registerName },
        ...dateFilters<TillDaySummary>((r) => r.businessDate),
      ]}
      actions={(r) =>
        r.canZ ? (
          <button type="button" className={secondary} onClick={() => onOpen(r)}>
            Run Z reading
          </button>
        ) : null
      }
    />
  );
}

/** Close one session from the office when its cashier cannot (sick, phone lost). A reason is required. */
export function ForceCloseForm({
  session,
  onSubmit,
}: {
  session: SessionRow;
  onSubmit: (sessionId: string, reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (reason.trim()) onSubmit(session.id, reason.trim());
  };
  return (
    <form
      data-telemetry-id="storepos_till_days"
      onSubmit={submit}
      className="flex flex-wrap items-end gap-2"
      aria-label={`Close ${session.cashier}'s session from the office`}
    >
      <label className="grid gap-1 text-xs">
        Why is the office closing it?
        <input
          aria-label="Reason"
          className="min-h-12 rounded-lg border border-border bg-surface px-3 text-base"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
      <button disabled={!reason.trim()} className={secondary}>
        Close from the office
      </button>
    </form>
  );
}

/** Sessions with expected, counted and variance. The cashier being counted never sees expected (blind). */
export function SessionsTable({
  sessions,
  onForceClose,
  load = async () => sessions,
  scope = "",
}: {
  sessions: SessionRow[];
  onForceClose?: (sessionId: string, reason: string) => void;
  load?: (signal: AbortSignal) => Promise<SessionRow[]>;
  scope?: string;
}) {
  return (
    <RecordTable<SessionRow>
      id="cashier-sessions"
      scope={scope}
      noun={{ one: "session", many: "sessions" }}
      rows={sessions}
      rowKey={(r) => r.id}
      load={load}
      columns={[
        {
          ...fact<SessionRow>("name", "Cashier", (r) => r.cashier),
          primary: true,
        },
        fact("number", "Number", (r) => r.number ?? "Not set"),
        fact("status", "Status", (r) => sessionStatusWords(r.status)),
        fact(
          "opened",
          "Opened on",
          (r) => formatDateTime(r.openedAt),
          (r) => r.openedAt,
        ),
        fact(
          "closed",
          "Closed on",
          (r) =>
            r.closedAt == null ? "Not closed" : formatDateTime(r.closedAt),
          (r) => r.closedAt,
        ),
        ...(
          [
            ["openingFloat", "Opening float"],
            ["cashSales", "Cash sales"],
            ["drops", "Cash drops"],
            ["pickups", "Cash pickups"],
            ["paidOut", "Paid out"],
            ["paidIn", "Paid in"],
            ["floatIn", "Added float"],
          ] as const
        ).map(([key, label]) =>
          fact<SessionRow>(
            key,
            label,
            (r) => peso(money(r[key])),
            (r) => money(r[key]),
          ),
        ),
        fact(
          "expected",
          "Should be in drawer",
          (r) =>
            r.expected == null
              ? "Hidden until you are counted"
              : peso(money(r.expected)),
          (r) => money(r.expected),
        ),
        fact(
          "counted",
          "Counted",
          (r) => peso(money(r.declared)),
          (r) => money(r.declared),
        ),
        {
          ...fact<SessionRow>(
            "variance",
            "Over / short",
            (r) =>
              r.variance == null
                ? "Unknown"
                : Number(r.variance) === 0
                  ? "Exact"
                  : peso(money(r.variance)),
            (r) => money(r.variance),
          ),
          render: (r) => (
            <span
              className={
                r.variance == null || Number(r.variance) === 0
                  ? ""
                  : Number(r.variance) < 0
                    ? "text-danger"
                    : "text-warning"
              }
            >
              {r.variance == null
                ? "Unknown"
                : Number(r.variance) === 0
                  ? "Exact"
                  : peso(money(r.variance))}
            </span>
          ),
        },
        fact("next", "Next step", (r) =>
          r.status === "open"
            ? "Count and close session"
            : r.status === "needs_review"
              ? "Review cash difference"
              : "View session history",
        ),
      ]}
      filters={[
        {
          key: "status",
          label: "Status",
          value: (r) => sessionStatusWords(r.status),
        },
        { key: "person", label: "Cashier", value: (r) => r.cashier },
        ...dateFilters<SessionRow>((r) => r.openedAt),
      ]}
      actions={(r, open) =>
        onForceClose && ["open", "suspended"].includes(r.status) ? (
          <button type="button" className={secondary} onClick={open}>
            Close from the office
          </button>
        ) : null
      }
      detail={(r) =>
        onForceClose && ["open", "suspended"].includes(r.status) ? (
          <ForceCloseForm session={r} onSubmit={onForceClose} />
        ) : null
      }
    />
  );
}

/** One day: the next step on top, then sessions, cash, the printed reading and the supervisor approvals. */
export function TillDayDetailView({
  detail,
  onZ,
  onStartClosing,
  onReopen,
  onForceClose,
  onCashMovement,
  onPrint,
  busy = false,
  loadDetail = async () => detail,
}: {
  detail: DayDetail;
  onZ?: () => void;
  onStartClosing?: () => void;
  onReopen?: () => void;
  onForceClose?: (sessionId: string, reason: string) => void;
  onCashMovement?: (body: {
    sessionId: string;
    kind: string;
    amountCentavos: string;
    reasonCode: string;
    note: string | null;
  }) => void;
  onPrint?: (model: PrintModel) => void;
  busy?: boolean;
  loadDetail?: (signal: AbortSignal) => Promise<DayDetail>;
}) {
  const next = dayNextStep(detail);
  const open = detail.reading.sessions.filter((s) => s.status === "open");
  const tone =
    next.tone === "warning"
      ? "border-warning bg-warning-soft"
      : next.tone === "success"
        ? "border-success bg-success-soft"
        : "border-border bg-surface";
  return (
    <article
      className="grid gap-5"
      aria-label={`Till day ${formatDate(detail.day.businessDate)}`}
    >
      <header className="grid gap-1">
        <h2 className="text-xl font-semibold">
          {detail.reading.register} · {formatDate(detail.day.businessDate)}
        </h2>
        <p className="text-sm text-muted">
          {detail.reading.store} · <DocNumber value={detail.day.number} /> ·{" "}
          {dayStatusWords(detail.day.status)}
        </p>
      </header>
      <div
        className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4 ${tone}`}
        role="status"
      >
        <p className="min-w-0 flex-1 text-base">{next.text}</p>
        {next.action === "z" && onZ && (
          <div className="flex gap-2">
            <button
              type="button"
              className={primary}
              disabled={busy || !detail.day.canZ}
              onClick={onZ}
            >
              {next.actionLabel}
            </button>
            {detail.day.status === "open" && onStartClosing && (
              <button
                type="button"
                className={secondary}
                disabled={busy}
                onClick={onStartClosing}
              >
                Stop new sessions
              </button>
            )}
          </div>
        )}
        {detail.day.status === "closing" && onReopen && (
          <button
            type="button"
            className={secondary}
            disabled={busy}
            onClick={onReopen}
          >
            Reopen the day
          </button>
        )}
      </div>
      <section aria-label="Cashier sessions" className="grid gap-2">
        <h3 className="text-base font-semibold">Cashier sessions</h3>
        <SessionsTable
          sessions={detail.reading.sessions}
          scope={detail.day.id}
          load={async (signal) => (await loadDetail(signal)).reading.sessions}
          onForceClose={
            detail.day.status === "z_done" ||
            detail.day.status === "closed_no_z"
              ? undefined
              : onForceClose
          }
        />
      </section>
      <section aria-label="Cash movements" className="grid gap-2">
        <h3 className="text-base font-semibold">
          Cash drops, pickups and paid-outs
        </h3>
        <MovementsList
          movements={detail.movements}
          scope={detail.day.id}
          load={async (signal) => (await loadDetail(signal)).movements}
        />
        {onCashMovement &&
          detail.day.status !== "z_done" &&
          detail.day.status !== "closed_no_z" && (
            <details>
              <summary className="min-h-12 cursor-pointer py-3 text-sm font-medium">
                Add cash movement
              </summary>
              <CashMovementForm
                sessions={open.map((s) => ({ id: s.id, cashier: s.cashier }))}
                onSubmit={onCashMovement}
                busy={busy}
              />
            </details>
          )}
      </section>
      <section aria-label="X and Z readings" className="grid gap-2">
        <h3 className="text-base font-semibold">
          {detail.day.status === "z_done"
            ? "Z reading"
            : "X reading (as of now, nothing is closed)"}
        </h3>
        <ReadingSheet
          model={detail.printModel}
          onPrint={onPrint ? () => onPrint(detail.printModel) : undefined}
        />
        {detail.xReads.length > 0 && (
          <p className="text-sm text-muted">
            {detail.xReads.length} X reading
            {detail.xReads.length > 1 ? "s were" : " was"} printed at the till
            today.
          </p>
        )}
      </section>
      <section aria-label="Supervisor approvals" className="grid gap-2">
        <h3 className="text-base font-semibold">
          Supervisor approvals on this day
        </h3>
        <OverridesList
          rows={detail.overrides}
          scope={detail.day.id}
          load={async (signal) => (await loadDetail(signal)).overrides}
        />
      </section>
    </article>
  );
}

const daysKey = ["storepos", "days"] as const;

/** Container: today's till days, pick one, act. Exported, not mounted (NAV lane mounts it). */
export function TillDaysScreen() {
  const list = useApi<{ days: TillDaySummary[] }>(
    daysKey,
    "/api/v1/storepos/days?all=1",
  );
  useLive(["storepos"], [daysKey]);
  const [selected, setSelected] = useState<string | null>(null);
  const detailKey = ["storepos", "day", selected ?? "none"] as const;
  const detail = useApi<DayDetail>(
    detailKey,
    selected
      ? `/api/v1/storepos/days/${selected}`
      : "/api/v1/storepos/days/none",
  );
  useLive(["storepos"], [detailKey]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [printing, setPrinting] = useState<PrintModel | null>(null);
  async function act(path: string, body: Record<string, unknown>) {
    setBusy(true);
    setNotice("");
    try {
      const res = await mutate<{ printModel?: PrintModel }>(
        `/api/v1/storepos/${path}`,
        { ...body, requestKey: crypto.randomUUID() },
        { invalidate: [daysKey, detailKey] },
      );
      if (res?.printModel) setPrinting(res.printModel);
      setNotice("Done.");
    } catch (e) {
      setNotice(
        e instanceof Error
          ? "userMessage" in e
            ? String(e.userMessage)
            : e.message
          : "Could not do that. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  if (list.error)
    return (
      <p role="alert" className="text-sm">
        {list.error.userMessage || "Could not load till days. Try again."}
      </p>
    );
  if (!list.data) return <p className="text-sm">Loading till days…</p>;
  if (selected && detail.data && !detail.error)
    return (
      <div className="grid gap-4">
        <button
          type="button"
          className={`${secondary} w-fit`}
          onClick={() => setSelected(null)}
        >
          ← All till days
        </button>
        {notice && (
          <p role="status" className="text-sm">
            {notice}
          </p>
        )}
        <TillDayDetailView
          detail={detail.data}
          loadDetail={(signal) =>
            apiFetch<DayDetail>(`/api/v1/storepos/days/${selected}`, { signal })
          }
          busy={busy}
          onZ={() => void act(`days/${selected}/z`, {})}
          onStartClosing={() => void act(`days/${selected}/start-closing`, {})}
          onReopen={() =>
            void act(`days/${selected}/reopen`, {
              reason: "Reopened by supervisor",
            })
          }
          onForceClose={(sessionId, reason) =>
            void act("sessions/force-close", { sessionId, reason })
          }
          onCashMovement={(b) => void act("cash-movements", b)}
          onPrint={(m) => {
            setPrinting(m);
            if (typeof window !== "undefined") window.print();
          }}
        />
        {printing && printing !== detail.data.printModel && (
          <ReadingSheet model={printing} />
        )}
      </div>
    );
  return (
    <section aria-label="Till days" className="grid gap-4">
      <h1 className="text-xl font-semibold">Till days</h1>
      {detail.error ? <p role="alert">{detail.error.userMessage}</p> : null}
      <RegistersBoard days={list.data.days} onOpen={(d) => setSelected(d.id)} />
      <TillDaysList days={list.data.days} onOpen={(d) => setSelected(d.id)} />
    </section>
  );
}

/** X and Z history for a register (or all): reprint any Z as a copy. */
export function ZHistoryScreen() {
  const key = ["storepos", "z-readings"] as const;
  const list = useApi<{ readings: ZSummary[]; legacy: ZSummary[] }>(
    key,
    "/api/v1/storepos/z-readings?all=1",
  );
  useLive(["storepos"], [key]);
  const [sheet, setSheet] = useState<PrintModel | null>(null);
  const [downloadError, setDownloadError] = useState("");
  if (list.error)
    return (
      <p role="alert" className="text-sm">
        {list.error.userMessage || "Could not load Z readings. Try again."}
      </p>
    );
  if (!list.data) return <p className="text-sm">Loading Z readings…</p>;
  const all = [
    ...list.data.readings,
    ...list.data.legacy.map((z) => ({ ...z, legacy: true })),
  ];
  return (
    <section aria-label="Z reading history" className="grid gap-4">
      <h1 className="text-xl font-semibold">Z readings</h1>
      <ZHistoryList
        readings={all}
        load={async (signal) => {
          const fresh = await apiFetch<{
            readings: ZSummary[];
            legacy: ZSummary[];
          }>("/api/v1/storepos/z-readings?all=1", { signal });
          return [
            ...fresh.readings,
            ...fresh.legacy.map((z) => ({ ...z, legacy: true })),
          ];
        }}
        onOpen={async (z) => {
          setDownloadError("");
          setSheet(null);
          try {
            const res = await apiFetch<{ printModel: PrintModel }>(
              `/api/v1/storepos/z-readings/${z.id}`,
            );
            setSheet(res.printModel);
          } catch (error) {
            setDownloadError(
              actionErrorMessage(
                error,
                "Could not open this reading. Try again.",
              ),
            );
          }
        }}
      />
      {downloadError ? <p role="alert">{downloadError}</p> : null}
      {sheet && <ReadingSheet model={sheet} onPrint={() => window.print()} />}
    </section>
  );
}
