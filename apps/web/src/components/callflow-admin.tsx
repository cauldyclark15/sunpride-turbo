"use client";
import { formatDate } from "../lib/format";

import { useState, type FormEvent } from "react";
import { apiFetch, mutate, useApi, useLive } from "../lib/api";
import { useSession } from "../lib/auth/session";
import { SetupRecords } from "./list-page/setup-records";
import { SetupTable, setupColumn } from "./list-page/setup-table";

type Step = {
  key: string;
  adapter: string;
  label: string;
  required: boolean;
  condition: string;
};
type Definition = {
  id: string;
  channelProfile: string;
  version: number;
  label: string;
  steps: Step[];
  effectiveFrom: number;
  effectiveTo: number | null;
  source: string;
};
type Policy = {
  id: string;
  channel_profile: string;
  outlet_class: string;
  version: number;
  radius_meters: number;
  max_accuracy_meters: number;
  max_fix_age_ms: number;
  min_dwell_ms: number;
  effective_from: string;
  source: string;
};
type Reason = {
  id: string;
  code: string;
  label: string;
  version: number;
  effective_from: string;
  source: string;
};
type Binding = {
  id: string;
  app: string;
  channel_code: string;
  outlet_class: string;
  channel_profile: string;
  version: number;
  effective_from: string;
};
type AdminData = {
  bindings: Binding[];
  definitions: Definition[];
  policies: Policy[];
  reasons: Reason[];
};
const panel = "rounded-xl border border-border bg-surface p-5 grid gap-4";
const input =
  "w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-foreground";
const button =
  "rounded-md border border-border px-3 py-2 text-sm disabled:opacity-40";
const adapters = [
  "check_in",
  "stock_check",
  "order_build",
  "discount",
  "invoice",
  "payment",
  "return_pickup",
  "evidence",
  "note",
  "availability",
  "planogram",
  "posm",
  "price_check",
  "competitor",
  "issue_log",
  "check_out",
];

/** F-006 F-107: one publication surface for all channel configurations. */
export function CallFlowAdmin() {
  const { profile } = useSession();
  const allowed =
    profile?.active && ["super_admin", "admin"].includes(profile.role);
  const result = useApi<AdminData>(
    allowed ? ["callflow", "admin"] : null,
    "/api/v1/callflow/admin",
  );
  useLive(["callflow"], [["callflow"]]);
  const [selected, setSelected] = useState<Definition | null>(null);
  const [editing, setEditing] = useState(false);
  const [steps, setSteps] = useState<Step[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function publish(event: FormEvent<HTMLFormElement>, kind: string) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const payload: Record<string, unknown> = Object.fromEntries(data.entries());
    payload.effectiveFrom = new Date(
      String(data.get("effectiveFrom")),
    ).getTime();
    if (kind === "definition") payload.steps = steps;
    if (kind === "policy")
      for (const key of [
        "radiusMeters",
        "maxAccuracyMeters",
        "maxFixAgeMs",
        "minDwellMs",
      ])
        payload[key] = Number(data.get(key));
    setBusy(true);
    setMessage("");
    try {
      const saved = await mutate<{ id: string; version: number }>(
        `/api/v1/callflow/${kind}/publish`,
        payload,
        { invalidate: [["callflow"]] },
      );
      // Read the exact saved target back before claiming publication succeeded.
      const fresh = await apiFetch<AdminData>("/api/v1/callflow/admin");
      if (
        ![
          ...fresh.definitions,
          ...fresh.policies,
          ...fresh.reasons,
          ...fresh.bindings,
        ].some((row) => row.id === saved.id)
      )
        throw new Error(
          "Could not confirm publication. Refresh before retrying.",
        );
      setMessage(`Saved. Copy ${saved.version} starts on the chosen date.`);
      if (kind === "definition") setEditing(false);
      await result.refetch();
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Could not publish. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  if (!allowed)
    return (
      <section className={panel}>
        Administrator access is required to publish call flows.
      </section>
    );
  return (
    <div className="grid gap-5">
      <section className={panel}>
        <h2 className="text-lg font-semibold">Call flows</h2>
        <p className="text-sm text-muted">
          Only a national administrator can save changes.
        </p>
        {message && <p role="status">{message}</p>}
        {result.error && <p role="alert">{result.error.userMessage}</p>}
        <SetupTable<Definition>
          id="call-flows"
          onAdd={() => {
            setSelected(null);
            setSteps([]);
            setEditing(true);
          }}
          noun={{ one: "call flow", many: "call flows" }}
          rows={result.data?.definitions ?? null}
          rowKey={(d) => d.id}
          load={async (signal) =>
            (await apiFetch<AdminData>("/api/v1/callflow/admin", { signal }))
              .definitions
          }
          error={result.error?.userMessage}
          onRetry={() => void result.refetch()}
          columns={[
            setupColumn("name", "Call flow", (d) => d.label, { primary: true }),
            setupColumn("code", "Code", (d) => d.channelProfile, {
              filter: true,
            }),
            setupColumn("version", "Copy", (d) => d.version),
            setupColumn("steps", "Steps", (d) =>
              d.steps.map((s) => s.label).join(", "),
            ),
            setupColumn("count", "Step count", (d) => d.steps.length),
            setupColumn("from", "Starts", (d) => d.effectiveFrom, {
              filter: "date",
            }),
            setupColumn("to", "Ends", (d) => d.effectiveTo, { filter: "date" }),
            setupColumn(
              "source",
              "Data",
              (d) =>
                d.source === "sample"
                  ? "Sample rules — needs Sunpride approval"
                  : "Office published",
              { filter: true },
            ),
            setupColumn("next", "Next step", () => "Review configured steps"),
          ]}
          rowEnd={(d) => (
            <button
              type="button"
              className={button}
              onClick={() => {
                setSelected(d);
                setSteps(d.steps.map((s) => ({ ...s })));
                setEditing(true);
              }}
            >
              Edit
            </button>
          )}
        />
      </section>
      {editing ? (
        <form
          data-telemetry-id="callflow_1"
          key={selected?.id ?? "new"}
          className={panel}
          onSubmit={(event) => void publish(event, "definition")}
        >
          <h3 className="font-semibold">
            {selected ? `Edit ${selected.label}` : "Add call flow"}
          </h3>
          <label>
            Channel profile
            <input
              name="channelProfile"
              defaultValue={selected?.channelProfile ?? "field_selling"}
              className={input}
              required
              pattern="[a-z][a-z0-9_]*"
            />
          </label>
          <label>
            Name
            <input
              name="label"
              defaultValue={selected?.label ?? ""}
              className={input}
              required
              maxLength={100}
            />
          </label>
          <label>
            Effective from (local time)
            <input
              type="datetime-local"
              name="effectiveFrom"
              className={input}
              required
            />
          </label>
          <p className="text-sm text-muted">
            Start with Check in, finish with Check out.
          </p>
          <SetupRecords
            id="call-flow-steps"
            noun="Call flow steps"
            rows={steps.map((s, index) => ({ ...s, index }))}
            rowKey={(s) => s.key}
            scope={selected?.id ?? "new"}
            load={async (signal) => {
              await apiFetch<AdminData>("/api/v1/callflow/admin", { signal });
              return steps.map((s, index) => ({ ...s, index }));
            }}
            facts={[
              ["Step", (s) => s.label],
              ["Order", (s) => s.index + 1],
              ["Action", (s) => s.adapter.replaceAll("_", " "), true],
              ["Required", (s) => (s.required ? "Yes" : "No"), true],
              ["When", (s) => s.condition.replaceAll("_", " "), true],
              ["Next step", () => "Edit step"],
            ]}
            actionLabel="Edit"
          >
            {(step) => {
              const index = step.index;
              return (
                <div
                  key={`${index}-${step.key}`}
                  className="grid gap-2 rounded-lg border border-border p-3 sm:grid-cols-2"
                >
                  <label>
                    Step name
                    <input
                      className={input}
                      value={step.label}
                      onChange={(e) =>
                        setSteps(
                          steps.map((s, i) =>
                            i === index ? { ...s, label: e.target.value } : s,
                          ),
                        )
                      }
                      required
                    />
                  </label>
                  <label>
                    Action
                    <select
                      className={input}
                      value={step.adapter}
                      onChange={(e) =>
                        setSteps(
                          steps.map((s, i) =>
                            i === index ? { ...s, adapter: e.target.value } : s,
                          ),
                        )
                      }
                    >
                      {adapters.map((a) => (
                        <option key={a} value={a}>
                          {a.replaceAll("_", " ")}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={step.required}
                      onChange={(e) =>
                        setSteps(
                          steps.map((s, i) =>
                            i === index
                              ? { ...s, required: e.target.checked }
                              : s,
                          ),
                        )
                      }
                    />{" "}
                    Required
                  </label>
                  <label>
                    When
                    <select
                      className={input}
                      value={step.condition}
                      onChange={(e) =>
                        setSteps(
                          steps.map((s, i) =>
                            i === index
                              ? { ...s, condition: e.target.value }
                              : s,
                          ),
                        )
                      }
                    >
                      <option value="always">Every call</option>
                      <option value="has_order">With an order</option>
                      <option value="no_order">Without an order</option>
                    </select>
                  </label>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className={button}
                      disabled={index === 0}
                      onClick={() => {
                        const next = [...steps];
                        [next[index - 1], next[index]] = [
                          next[index]!,
                          next[index - 1]!,
                        ];
                        setSteps(next);
                      }}
                    >
                      Move up
                    </button>
                    <button
                      type="button"
                      className={button}
                      onClick={() =>
                        setSteps(steps.filter((_, i) => i !== index))
                      }
                    >
                      Remove
                    </button>
                  </div>
                </div>
              );
            }}
          </SetupRecords>
          <button
            type="button"
            className={button}
            onClick={() =>
              setSteps([
                ...steps,
                {
                  key: `step_${crypto.randomUUID().slice(0, 8)}`,
                  adapter: steps.length === 0 ? "check_in" : "check_out",
                  label: steps.length === 0 ? "Check in" : "Check out",
                  required: true,
                  condition: "always",
                },
              ])
            }
          >
            Add step
          </button>
          <div className="flex gap-2">
            <button className={button} disabled={busy || steps.length < 2}>
              Save
            </button>
            <button
              type="button"
              className={button}
              onClick={() => setEditing(false)}
            >
              Cancel
            </button>
          </div>
          {steps.length < 2 ? (
            <p className="text-[13px] text-muted">Add at least two steps.</p>
          ) : null}
        </form>
      ) : null}
      <section className={panel}>
        <h3 className="font-semibold">
          Choose a flow by channel and store class
        </h3>
        <p className="text-sm text-muted">
          A channel match wins over a class match; * means all.
        </p>
        <SetupTable<Binding>
          id="call-flow-bindings"
          noun={{ one: "channel choice", many: "channel choices" }}
          rows={result.data?.bindings ?? null}
          rowKey={(b) => b.id}
          load={async (signal) =>
            (await apiFetch<AdminData>("/api/v1/callflow/admin", { signal }))
              .bindings
          }
          error={result.error?.userMessage}
          onRetry={() => void result.refetch()}
          columns={[
            setupColumn(
              "name",
              "Call flow",
              (b) => b.channel_profile.replaceAll("_", " "),
              { primary: true, filter: true },
            ),
            setupColumn("code", "Code", (b) => b.channel_profile),
            setupColumn(
              "app",
              "App",
              (b) => (b.app === "van-android" ? "Van app" : "Field app"),
              { filter: true },
            ),
            setupColumn(
              "channel",
              "Channel",
              (b) => (b.channel_code === "*" ? "All channels" : b.channel_code),
              { filter: true },
            ),
            setupColumn(
              "class",
              "Store class",
              (b) =>
                b.outlet_class === "*" ? "All store classes" : b.outlet_class,
              { filter: true },
            ),
            setupColumn("version", "Copy", (b) => b.version),
            setupColumn("from", "Starts", (b) => b.effective_from, {
              filter: "date",
            }),
            setupColumn("next", "Next step", () => "Review channel choice"),
          ]}
        />
        <form
          data-telemetry-id="callflow_2"
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => void publish(e, "binding")}
        >
          <label>
            App
            <select name="app" className={input}>
              <option value="field-android">Field app</option>
              <option value="van-android">Van app</option>
            </select>
          </label>
          <label>
            Channel code (* means all)
            <input
              name="channelCode"
              defaultValue="*"
              className={input}
              required
            />
          </label>
          <label>
            Outlet class (* means all)
            <input
              name="outletClass"
              defaultValue="*"
              className={input}
              required
            />
          </label>
          <label>
            Published channel profile
            <input
              name="channelProfile"
              defaultValue="field_selling"
              className={input}
              required
            />
          </label>
          <label>
            Effective from
            <input
              name="effectiveFrom"
              type="datetime-local"
              className={input}
              required
            />
          </label>
          <button className={button} disabled={busy}>
            Save
          </button>
        </form>
        <h3 className="font-semibold">Radius and time in store</h3>
        <SetupTable<Policy>
          id="call-flow-policies"
          noun={{ one: "policy", many: "policies" }}
          rows={result.data?.policies ?? null}
          rowKey={(p) => p.id}
          load={async (signal) =>
            (await apiFetch<AdminData>("/api/v1/callflow/admin", { signal }))
              .policies
          }
          error={result.error?.userMessage}
          onRetry={() => void result.refetch()}
          columns={[
            setupColumn(
              "name",
              "Call flow",
              (p) => p.channel_profile.replaceAll("_", " "),
              { primary: true, filter: true },
            ),
            setupColumn("code", "Code", (p) => p.channel_profile),
            setupColumn(
              "class",
              "Store class",
              (p) =>
                p.outlet_class === "*" ? "All store classes" : p.outlet_class,
              { filter: true },
            ),
            setupColumn("version", "Copy", (p) => p.version),
            setupColumn("radius", "Radius (metres)", (p) => p.radius_meters),
            setupColumn(
              "accuracy",
              "Location accuracy (metres)",
              (p) => p.max_accuracy_meters,
            ),
            setupColumn(
              "age",
              "Location age (seconds)",
              (p) => p.max_fix_age_ms / 1000,
            ),
            setupColumn(
              "time",
              "Minimum time (minutes)",
              (p) => p.min_dwell_ms / 60000,
            ),
            setupColumn("from", "Starts", (p) => p.effective_from, {
              filter: "date",
            }),
            setupColumn(
              "source",
              "Data",
              (p) => (p.source === "sample" ? "Sample" : "Office published"),
              { filter: true },
            ),
            setupColumn("next", "Next step", () => "Review radius and time"),
          ]}
        />
        <form
          data-telemetry-id="callflow_3"
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => void publish(e, "policy")}
        >
          <label>
            Channel profile
            <input
              className={input}
              name="channelProfile"
              defaultValue="field_selling"
              required
            />
          </label>
          <label>
            Outlet class (* means all)
            <input
              className={input}
              name="outletClass"
              defaultValue="*"
              required
            />
          </label>
          {[
            ["radiusMeters", "Radius (metres)", 100, 1, 500],
            ["maxAccuracyMeters", "Maximum fix accuracy (metres)", 50, 1, 100],
            [
              "maxFixAgeMs",
              "Maximum fix age (milliseconds)",
              60000,
              1000,
              300000,
            ],
            ["minDwellMs", "Minimum time (milliseconds)", 180000, 0, 14400000],
          ].map(([key, label, value, min, max]) => (
            <label key={String(key)}>
              {label}
              <input
                className={input}
                name={String(key)}
                type="number"
                defaultValue={value}
                min={min}
                max={max}
                required
              />
            </label>
          ))}
          <label>
            Effective from
            <input
              className={input}
              name="effectiveFrom"
              type="datetime-local"
              required
            />
          </label>
          <button className={button} disabled={busy}>
            Publish policy
          </button>
        </form>
      </section>
      <section className={panel}>
        <h3 className="font-semibold">No-order reasons</h3>
        <p className="text-sm text-muted">
          A saved draft is not an order. Calls with no saved order require one
          of these reasons; photos remain optional unless the flow requires
          evidence.
        </p>
        <SetupTable<Reason>
          id="call-flow-reasons"
          noun={{ one: "reason", many: "reasons" }}
          rows={result.data?.reasons ?? null}
          rowKey={(r) => r.id}
          load={async (signal) =>
            (await apiFetch<AdminData>("/api/v1/callflow/admin", { signal }))
              .reasons
          }
          error={result.error?.userMessage}
          onRetry={() => void result.refetch()}
          columns={[
            setupColumn("name", "Reason", (r) => r.label, { primary: true }),
            setupColumn("code", "Code", (r) => r.code),
            setupColumn("version", "Copy", (r) => r.version),
            setupColumn("from", "Starts", (r) => r.effective_from, {
              filter: "date",
            }),
            setupColumn(
              "source",
              "Data",
              (r) => (r.source === "sample" ? "Sample" : "Office published"),
              { filter: true },
            ),
            setupColumn(
              "next",
              "Next step",
              () => "Review reason shown on phones",
            ),
          ]}
        />
        <form
          data-telemetry-id="callflow_4"
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => void publish(e, "reason")}
        >
          <label>
            Stable code
            <input
              name="code"
              className={input}
              required
              pattern="[a-z][a-z0-9_]*"
            />
          </label>
          <label>
            Reason shown on phones
            <input name="label" className={input} required maxLength={100} />
          </label>
          <label>
            Effective from
            <input
              name="effectiveFrom"
              className={input}
              type="datetime-local"
              required
            />
          </label>
          <button className={button} disabled={busy}>
            Publish reason
          </button>
        </form>
      </section>
    </div>
  );
}

type CallReport = {
  from: string;
  to: string;
  counts: Record<"planned" | "deviated" | "unplanned", number>;
  items: {
    callId: string;
    person: string;
    outlet: string;
    serviceDate: string;
    source: string;
    state: string;
    reason: string | null;
    zeroSaleReason: string | null;
    durationMs: number | null;
    shortCallReason: string | null;
  }[];
};
export function CallFlowReport() {
  const result = useApi<CallReport>(
    ["callflow", "report"],
    "/api/v1/callflow/report",
  );
  return (
    <section className={panel}>
      <h2 className="text-lg font-semibold">Configured calls by plan status</h2>
      <p className="text-sm text-muted">Calls from the last seven days.</p>
      {result.error && <p role="alert">{result.error.userMessage}</p>}
      {result.data ? (
        (["deviated", "unplanned", "planned"] as const).map((source) => (
          <details key={source}>
            <summary className="cursor-pointer font-medium">
              {source === "deviated"
                ? "Planned, out of sequence"
                : source === "unplanned"
                  ? "Unplanned stores"
                  : "In planned sequence"}{" "}
              · {result.data!.counts[source]}
            </summary>
            <div className="grid gap-3 py-3">
              {result
                .data!.items.filter((c) => c.source === source)
                .map((call) => (
                  <article
                    key={call.callId}
                    className="rounded-md border border-border p-3"
                  >
                    <p>
                      {call.person} · {call.outlet} ·{" "}
                      {formatDate(call.serviceDate)}
                    </p>
                    <p className="text-sm text-muted">
                      {call.state === "open"
                        ? "In progress"
                        : call.state === "interrupted"
                          ? "Missing checkout — reconcile"
                          : "Closed"}
                      {call.reason ? ` · ${call.reason}` : ""}
                      {call.zeroSaleReason
                        ? ` · No order: ${call.zeroSaleReason}`
                        : ""}
                      {call.durationMs !== null
                        ? ` · ${Math.floor(call.durationMs / 60000)} min`
                        : ""}
                      {call.shortCallReason
                        ? ` · Short call: ${call.shortCallReason}`
                        : ""}
                    </p>
                    {call.state === "open" && (
                      <CloseStuckCall
                        callId={call.callId}
                        onClosed={() => void result.refetch()}
                      />
                    )}
                  </article>
                ))}
            </div>
          </details>
        ))
      ) : (
        <p>Loading call breakdown…</p>
      )}
    </section>
  );
}

/** FLD-176: a call left open on the server (its End was refused) blocks the person's next Start. A supervisor
 * closes it with a reason; the server marks it "Missing checkout — reconcile", never inventing an End, and audits it. */
function CloseStuckCall({
  callId,
  onClosed,
}: {
  callId: string;
  onClosed: () => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function close() {
    setBusy(true);
    setMessage("");
    try {
      await mutate(
        "/api/v1/callflow/calls/close-stuck",
        { callId, reason },
        { invalidate: [["callflow"]] },
      );
      setMessage("Call closed. The person can start their next call.");
      onClosed();
    } catch (error) {
      setMessage(
        error instanceof Error
          ? "userMessage" in error
            ? String(error.userMessage)
            : error.message
          : "Could not close the call. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mt-2 flex flex-wrap items-end gap-2">
      <label className="grid gap-1 text-sm">
        Reason to close this call
        <input
          className={input}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={500}
        />
      </label>
      <button
        className={button}
        disabled={busy || !reason.trim()}
        onClick={() => void close()}
      >
        Close stuck call
      </button>
      {message && <p role="status">{message}</p>}
    </div>
  );
}

type Review = {
  id: string;
  kind: string;
  person: string;
  outlet: string;
  reason: string;
  durationMs: number | null;
  source: string;
  canDecide: boolean;
};
/** F-106 F-204 F-205 F-207: part of the existing Decide queue, not a second approval app. */
export function CallFlowReviews() {
  const result = useApi<{ items: Review[] }>(
    ["callflow", "reviews"],
    "/api/v1/callflow/reviews",
  );
  useLive(["callflow"], [["callflow"]]);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function decide(row: Review, decision: string) {
    setBusy(true);
    setMessage("");
    try {
      await mutate(
        "/api/v1/callflow/reviews/decide",
        { reviewId: row.id, decision, reason: reasons[row.id] },
        { invalidate: [["callflow"]] },
      );
      await result.refetch();
      setMessage("Decision saved. The original call evidence is unchanged.");
    } catch (error) {
      setMessage(
        error instanceof Error
          ? "userMessage" in error
            ? String(error.userMessage)
            : error.message
          : "Decision not saved. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  const labels: Record<string, string> = {
    geofence_start: "Outside-radius start",
    geofence_end: "Outside-radius end",
    location_unavailable_start: "No location at start",
    location_unavailable_end: "No location at end",
    short_call: "Short call",
    sequence: "Out-of-sequence call",
    unplanned: "Unplanned call",
  };
  return (
    <section className={panel}>
      <h2 className="text-lg font-semibold">Call exceptions</h2>
      <p className="text-sm text-muted">Check calls, then approve or return.</p>
      {(message || result.error) && (
        <p role="status">{message || result.error?.message}</p>
      )}
      {!result.data ? (
        <p>Loading call exceptions…</p>
      ) : result.data.items.length === 0 ? (
        <p>No pending call exceptions in your current scope.</p>
      ) : (
        result.data.items.map((row) => (
          <article
            key={row.id}
            className="grid gap-3 rounded-lg border border-border p-4"
          >
            <h3 className="font-medium">
              {labels[row.kind] ?? "Call review"} · {row.outlet}
            </h3>
            <p>
              {row.person} · {row.reason}
            </p>
            {row.durationMs !== null && (
              <p>{Math.floor(row.durationMs / 60000)} minutes in store</p>
            )}
            {row.canDecide && (
              <>
                <label>
                  Decision reason
                  <input
                    className={input}
                    value={reasons[row.id] ?? ""}
                    onChange={(e) =>
                      setReasons({ ...reasons, [row.id]: e.target.value })
                    }
                    maxLength={500}
                  />
                </label>
                <div className="flex gap-2">
                  <button
                    className={button}
                    disabled={busy || !reasons[row.id]?.trim()}
                    onClick={() => void decide(row, "approve")}
                  >
                    Approve exception
                  </button>
                  <button
                    className={button}
                    disabled={busy || !reasons[row.id]?.trim()}
                    onClick={() => void decide(row, "reject")}
                  >
                    Reject exception
                  </button>
                </div>
              </>
            )}
          </article>
        ))
      )}
    </section>
  );
}
