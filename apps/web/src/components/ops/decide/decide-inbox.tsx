"use client";

import { RecordTable, fact, dateFilters } from "../../list-page/record-table";
import { formatDateTime } from "../../../lib/format";
import { Button } from "@heroui/react";
import {
  Card,
  CategoryBarChart,
  CompactQueueRow,
  FormField,
  Notice,
  NumberTile,
} from "@sunpride/ui";
import Link from "next/link";
import { useState } from "react";
import { apiFetch, useApi, useLive, useMutate } from "@/lib/api";
import { DocNumber } from "../doc-number";
import { StockRequestReview } from "../../van/stock-request-review";
import { formatPeso, Peso } from "../peso";
import { StatusPill } from "../status-pill";
import { useIntent } from "../transfers/use-intent";
import {
  ageText,
  decideBadgeText,
  CHARGE_CHOICES,
  decideBody,
  decideProblems,
  openLabel,
  verdictLabels,
  waitingName,
  waitingSummary,
  type DecideForm,
  type DecideInboxData,
  type DecideItem,
  type DecideKind,
} from "./decide-model";

const field =
  "min-h-12 w-full rounded-[10px] border border-field-border bg-field-background px-3 text-base";

/** One approval: what, who asked, how much, how old, the rule that sent it here, and one Approve / Reject. */
export function DecideRow({
  item,
  now,
  open,
  form,
  onOpen,
  onForm,
  onCancel,
  onSend,
  pending,
  error,
  detailsOnly = false,
}: {
  item: DecideItem;
  now: number;
  open: boolean;
  form: DecideForm;
  onOpen: (verdict: "approve" | "reject") => void;
  onForm: (form: DecideForm) => void;
  onCancel: () => void;
  onSend: () => void;
  pending?: boolean;
  error?: string | null;
  detailsOnly?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const labels = verdictLabels(item.kind, item.extra?.forced === true);
  const problems = open ? decideProblems(item, form) : [];
  const showing = detailsOnly || expanded || open;
  return (
    <div data-kind={item.kind}>
      {!detailsOnly && (
        <CompactQueueRow
          name={waitingName(item)}
          meta={
            item.sentBack ? `${item.kindLabel} · Sent back` : item.kindLabel
          }
          amount={<Peso centavos={item.valueCentavos} />}
          age={ageText(item.askedAt, now)}
          action={
            <button
              type="button"
              aria-label={`${showing ? "Close" : "Open"} ${waitingName(item)}`}
              aria-expanded={showing}
              onClick={() => {
                setExpanded(!showing);
                if (open) onCancel();
              }}
              className="inline-flex h-8 items-center rounded-lg border border-border bg-surface px-3 text-[13px] font-medium text-foreground hover:bg-default-soft"
            >
              {showing ? "Close" : "Open"}
            </button>
          }
        />
      )}
      {showing ? (
        <div className="grid gap-3 border-t border-separator bg-default-soft/30 px-4 py-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full border border-border bg-surface px-3 py-1 text-sm font-medium">
              {item.kindLabel}
            </span>
            {item.documentNumber ? (
              <DocNumber value={item.documentNumber} />
            ) : null}
            {item.sentBack ? (
              <StatusPill state="needs_review">Sent back</StatusPill>
            ) : null}
            <span className="ml-auto text-sm text-muted">
              waiting {ageText(item.askedAt, now)}
            </span>
          </div>
          <p className="text-base font-medium">{item.title}</p>
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted">
            <span>
              Asked by{" "}
              <span className="font-medium text-foreground">
                {item.askedBy ?? "the system"}
              </span>
            </span>
            {item.valueCentavos != null ? (
              <span>
                Worth{" "}
                <Peso
                  centavos={item.valueCentavos}
                  className="font-medium text-foreground"
                />
              </span>
            ) : null}
          </p>
          {item.lines.length ? (
            <dl className="grid gap-1 text-sm sm:grid-cols-2">
              {item.lines.map((l) => (
                <div key={l.label} className="flex gap-2">
                  <dt className="text-muted">{l.label}:</dt>
                  <dd className="font-medium">{l.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          {item.rule ? (
            <p className="text-sm">
              <span className="font-medium">Why it is here:</span> {item.rule}
            </p>
          ) : null}
          {item.sentBack ? (
            <p className="text-sm text-warning">
              Sent back{item.sentBack.by ? ` by ${item.sentBack.by}` : ""}:{" "}
              {item.sentBack.reason}
            </p>
          ) : null}
          <p
            className={`text-sm ${item.canDecide || item.openOnly ? "text-muted" : "font-medium text-danger"}`}
          >
            {item.canDecide || item.openOnly
              ? item.makerChecker
              : (item.blockedReason ?? item.makerChecker)}
          </p>
          {item.kind === "stock_request" && item.extra?.request ? (
            <StockRequestReview
              key={`${item.ref}:${item.extra.request.revision}`}
              request={item.extra.request}
            />
          ) : open && item.canDecide ? (
            <div className="grid gap-3 rounded-[10px] border border-border bg-surface p-3">
              {form.verdict === "approve" && item.needs.chargeTo ? (
                <FormField label="Who carries the difference">
                  <select
                    className={field}
                    value={form.chargeTo}
                    onChange={(e) =>
                      onForm({ ...form, chargeTo: e.target.value })
                    }
                  >
                    <option value="">Choose</option>
                    {CHARGE_CHOICES.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </FormField>
              ) : null}
              <FormField
                label={
                  form.verdict === "reject"
                    ? "Why are you rejecting this?"
                    : "Note (optional)"
                }
              >
                <input
                  className={field}
                  value={form.reason}
                  maxLength={300}
                  onChange={(e) => onForm({ ...form, reason: e.target.value })}
                />
              </FormField>
              {problems.length ? (
                <p role="status" className="text-sm text-danger">
                  {problems[0]}
                </p>
              ) : null}
              {error ? <Notice tone="danger" title={error} /> : null}
              <div className="flex flex-wrap gap-2">
                <Button
                  variant={form.verdict === "approve" ? "primary" : "danger"}
                  isDisabled={pending || problems.length > 0}
                  onPress={onSend}
                  className="min-h-12"
                >
                  {pending
                    ? "Sending…"
                    : form.verdict === "approve"
                      ? labels.approve
                      : labels.reject}
                </Button>
                <Button
                  variant="secondary"
                  onPress={onCancel}
                  className="min-h-12"
                >
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {item.canDecide ? (
                <>
                  <Button
                    variant="primary"
                    className="min-h-12"
                    onPress={() => onOpen("approve")}
                  >
                    {labels.approve}
                  </Button>
                  <Button
                    variant="secondary"
                    className="min-h-12"
                    onPress={() => onOpen("reject")}
                  >
                    {labels.reject}
                  </Button>
                </>
              ) : null}
              {item.link ? (
                <Link
                  href={item.link}
                  className="inline-flex min-h-12 items-center rounded-[10px] border border-border px-4 text-base font-medium"
                >
                  {openLabel(item.kind, item.openOnly)}
                </Link>
              ) : null}
            </div>
          )}
          {open && item.canDecide && item.link ? (
            <Link
              href={item.link}
              className="inline-flex min-h-12 justify-self-start items-center rounded-[10px] border border-border px-4 text-base font-medium"
            >
              {openLabel(item.kind, item.openOnly)}
            </Link>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** The whole inbox as a pure view: filter chips with counts, one row per approval, recent decisions. */
export function DecideInboxView({
  heading = true,
  data,
  kind,
  openId,
  form,
  onOpen,
  onForm,
  onCancel,
  onSend,
  pending,
  error,
  load = async () => data,
}: {
  /** Off when a page already has the heading. */
  heading?: boolean;
  data: DecideInboxData;
  kind: DecideKind | null;
  onKind: (kind: DecideKind | null) => void;
  openId: string | null;
  form: DecideForm;
  onOpen: (item: DecideItem, verdict: "approve" | "reject") => void;
  onForm: (form: DecideForm) => void;
  onCancel: () => void;
  onSend: (item: DecideItem) => void;
  pending?: boolean;
  error?: string | null;
  load?: (signal: AbortSignal) => Promise<DecideInboxData>;
}) {
  const kinds = (Object.keys(data.kinds) as DecideKind[]).filter(
    (k) => (data.counts[k] ?? 0) > 0,
  );
  const summary = waitingSummary(data.items);
  return (
    <div className="grid min-w-0 gap-4">
      {heading ? <h1 className="text-2xl font-semibold">Decide</h1> : null}
      <section
        aria-label="Waiting overview"
        className="grid min-w-0 rounded-2xl border border-border bg-surface lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]"
      >
        <dl className="grid grid-cols-3 divide-x divide-separator">
          <NumberTile
            label="Waiting"
            value={String(data.total)}
            detail="All waiting approvals"
          />
          <NumberTile
            label="Money involved"
            value={formatPeso(data.total === 0 ? 0 : summary.valueCentavos)}
            detail={
              summary.unpriced
                ? `${summary.unpriced} without an amount`
                : "Known amounts"
            }
          />
          <NumberTile
            label="Oldest"
            value={ageText(summary.oldestAt, data.asOf)}
            detail={
              summary.undated
                ? `${summary.undated} without a date`
                : data.total
                  ? "Waiting longest"
                  : "Nothing waiting"
            }
          />
        </dl>
        <div className="min-w-0 border-t border-separator p-4 lg:border-t-0 lg:border-l">
          <CategoryBarChart
            label="Waiting by type"
            data={kinds.map((k) => ({
              label: data.kinds[k],
              value: data.counts[k] ?? 0,
            }))}
          />
        </div>
      </section>
      {data.warnings.length ? (
        <Notice
          tone="warning"
          title="Some lists could not be read just now."
          meta={data.warnings.map((w) => w.message).join(" ")}
        />
      ) : null}
      <RecordTable<DecideItem>
        id="decide"
        noun={{ one: "approval", many: "approvals" }}
        rows={data.items}
        rowKey={(r) => r.id}
        initialParams={new URLSearchParams({ decide_kind: kind ?? "" })}
        columns={[
          { ...fact<DecideItem>("name", "Name", waitingName), primary: true },
          fact("number", "Number", (r) => r.documentNumber ?? "Not set"),
          fact("type", "Type", (r) => r.kindLabel),
          fact("person", "Requested by", (r) => r.askedBy ?? "Not set"),
          fact(
            "amount",
            "Amount",
            (r) => formatPeso(r.valueCentavos),
            (r) => r.valueCentavos,
          ),
          fact(
            "date",
            "Requested on",
            (r) => (r.askedAt == null ? "Not set" : formatDateTime(r.askedAt)),
            (r) => r.askedAt,
          ),
          fact("status", "Status", (r) =>
            r.sentBack ? "Sent back" : "Waiting",
          ),
          ...(data.items.some((r) => r.sentBack)
            ? [
                fact<DecideItem>(
                  "returnedBy",
                  "Sent back by",
                  (r) => r.sentBack?.by ?? "Not set",
                ),
                fact<DecideItem>(
                  "reason",
                  "Reason sent back",
                  (r) => r.sentBack?.reason ?? "None",
                ),
              ]
            : []),
          fact(
            "next",
            "Next step",
            (r) =>
              r.blockedReason ??
              (r.canDecide ? "Review approval" : "View record"),
          ),
        ]}
        filters={[
          {
            key: "kind",
            label: "Type",
            value: (r) => r.kind,
            options: kinds.map((k) => ({ value: k, label: data.kinds[k] })),
          },
          {
            key: "person",
            label: "Requested by",
            value: (r) => r.askedBy ?? "Not set",
          },
          {
            key: "status",
            label: "Status",
            value: (r) => (r.sentBack ? "Sent back" : "Waiting"),
          },
          ...dateFilters<DecideItem>((r) => r.askedAt),
        ]}
        load={async (signal) => {
          const fresh = await load(signal);
          if (fresh.warnings.length)
            throw new Error(
              "Some lists could not be read. Try again before downloading.",
            );
          return fresh.items;
        }}
        actions={(r, open) =>
          r.canDecide ? (
            <button
              type="button"
              className="min-h-11 rounded-lg border border-border px-4"
              onClick={open}
            >
              Review
            </button>
          ) : null
        }
        detail={(item) => (
          <DecideRow
            item={item}
            detailsOnly
            now={data.asOf}
            open={openId === item.id}
            form={form}
            onOpen={(v) => onOpen(item, v)}
            onForm={onForm}
            onCancel={onCancel}
            onSend={() => onSend(item)}
            pending={pending}
            error={openId === item.id ? error : null}
          />
        )}
      />
      {data.recent.length ? (
        <Card label="Decided recently" count={data.recent.length} flush>
          <RecordTable<DecideInboxData["recent"][number]>
            id="decide-recent"
            noun={{ one: "decision", many: "decisions" }}
            rows={data.recent}
            rowKey={(r) => `${r.kind}:${r.refId}:${r.at}`}
            columns={[
              {
                ...fact<DecideInboxData["recent"][number]>(
                  "number",
                  "Number",
                  (r) => r.documentNumber ?? "Not set",
                ),
                primary: true,
              },
              fact("status", "Status", (r) =>
                r.verdict === "approved" ? "Approved" : "Rejected",
              ),
              fact("reason", "Reason", (r) => r.reason),
              fact(
                "amount",
                "Amount",
                (r) => formatPeso(r.valueCentavos),
                (r) => r.valueCentavos,
              ),
              fact("person", "Decided by", (r) => r.by),
              fact(
                "date",
                "Decided on",
                (r) => formatDateTime(r.at),
                (r) => r.at,
              ),
            ]}
            filters={[
              {
                key: "status",
                label: "Status",
                value: (r) =>
                  r.verdict === "approved" ? "Approved" : "Rejected",
              },
              { key: "person", label: "Decided by", value: (r) => r.by },
              ...dateFilters<DecideInboxData["recent"][number]>((r) => r.at),
            ]}
            downloadNote="Includes the recent decisions in this view, not the complete decision history."
            load={async (signal) => (await load(signal)).recent}
          />
        </Card>
      ) : null}
    </div>
  );
}

/**
 * The sidebar and Waiting strip share this read and count every visible approval.
 * Refreshed when stock, van or till things change; disabled without Decide access.
 */
export function useDecideBadge(enabled: boolean): string | undefined {
  const inbox = useApi<DecideInboxData>(
    enabled ? ["decide", "inbox"] : null,
    ({ signal }) =>
      apiFetch<DecideInboxData>("/api/v1/decide/inbox", { signal }),
  );
  useLive(enabled ? ["inventory", "van", "storepos"] : null, [["decide"]]);
  return decideBadgeText(inbox.data);
}

const EMPTY: DecideForm = { verdict: "approve", reason: "", chargeTo: "" };

/** The Decide inbox: one queue for every approval (loads, transfer differences, counts, bad orders, till counts, overrides). */
export function DecideInbox({ heading = true }: { heading?: boolean }) {
  const inbox = useApi<DecideInboxData>(["decide", "inbox"], ({ signal }) =>
    apiFetch<DecideInboxData>("/api/v1/decide/inbox", { signal }),
  );
  useLive(["inventory", "van", "storepos"], [["decide"]]);
  const [kind, setKind] = useState<DecideKind | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [form, setForm] = useState<DecideForm>(EMPTY);
  const [done, setDone] = useState<string | null>(null);
  const write = useMutate();
  const intent = useIntent();
  if (inbox.error)
    return (
      <Notice
        tone="danger"
        title={inbox.error.userMessage || "The Decide list could not load."}
        meta="Check your connection and try again."
      />
    );
  if (!inbox.data) return <p className="text-sm text-muted">Loading…</p>;
  const path = "/api/v1/decide/act";
  return (
    <div className="grid gap-3">
      {done ? <Notice tone="success" title={done} /> : null}
      <DecideInboxView
        heading={heading}
        data={inbox.data}
        load={(signal) =>
          apiFetch<DecideInboxData>("/api/v1/decide/inbox", { signal })
        }
        kind={kind}
        onKind={setKind}
        openId={openId}
        form={form}
        onOpen={(item, verdict) => {
          setDone(null);
          setOpenId(item.id);
          setForm({ ...EMPTY, verdict });
        }}
        onForm={setForm}
        onCancel={() => setOpenId(null)}
        pending={write.pending}
        error={write.error?.message ?? null}
        onSend={async (item) => {
          const { idempotencyKey: unused, ...rest } = decideBody(
            item,
            form,
            "",
          );
          void unused;
          try {
            const res = await write.mutate<{ status: string }>(
              path,
              intent.withKey(path, rest),
              {
                invalidate: [["decide"], ["inventory"], ["van"], ["storepos"]],
              },
            );
            intent.done(path, rest);
            setOpenId(null);
            setDone(
              `${item.documentNumber ?? item.kindLabel}: ${res?.status ?? "Done."}`,
            );
          } catch {
            // The server's own words are shown under the form.
          }
        }}
      />
    </div>
  );
}
