"use client";

import { useState, type FormEvent } from "react";
import { apiFetch, useApi, useLive, useMutate } from "../lib/api";
import { countOf } from "../lib/format";
import { SetupRecords } from "./list-page/setup-records";
import { SetupTable, setupColumn } from "./list-page/setup-table";
import type { SlotInput, StoreWork } from "./coverage-model";

type Activity = {
  activityId: string;
  name: string;
  active: boolean;
  distributionChannelIds: string[];
};
export type StoreWorkChannel = {
  id: string;
  name: string;
  code: string;
  salesOrgCode: string;
};
type Routine = {
  routineId: string;
  name: string;
  activityIds: string[];
  active: boolean;
};
export type StoreWorkCatalog = {
  canManage: boolean;
  distributionChannels: StoreWorkChannel[];
  activities: Activity[];
  routines: Routine[];
};
const button = "rounded-lg border border-border px-3 py-2 disabled:opacity-50";
export function useStoreWorkCatalog(enabled = true) {
  const query = useApi<StoreWorkCatalog>(
    enabled ? ["store-work"] : null,
    ({ signal }) => apiFetch("/api/v1/store-work/catalog", { signal }),
  );
  useLive(enabled ? ["coverage", "masters"] : null, [["store-work"]]);
  return query;
}

export const channelLabel = (channel: StoreWorkChannel) =>
  `${channel.name} · ${channel.code}${channel.salesOrgCode ? ` · ${channel.salesOrgCode}` : ""}`;

export function catalogForChannel(
  catalog: StoreWorkCatalog,
  channelId?: string,
): StoreWorkCatalog {
  const activities = catalog.activities.filter(
    (a) =>
      a.active && !!channelId && a.distributionChannelIds?.includes(channelId),
  );
  const ids = new Set(activities.map((a) => a.activityId));
  return {
    ...catalog,
    activities,
    routines: catalog.routines.filter(
      (r) =>
        r.active &&
        r.activityIds.length > 0 &&
        r.activityIds.every((id) => ids.has(id)),
    ),
  };
}

export function StoreWorkChannelPicker({
  value,
  onChange,
  disabled = false,
  savedName,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  savedName?: string;
}) {
  const { data, error } = useStoreWorkCatalog();
  const channels = data?.distributionChannels ?? [];
  return (
    <label className="grid gap-1">
      Distribution Channel
      <select
        aria-label="Plan Distribution Channel"
        value={value}
        disabled={disabled || !data || !!error}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">Choose Distribution Channel</option>
        {value && !channels.some((c) => c.id === value) && (
          <option value={value}>{savedName ?? "Saved channel"} (saved)</option>
        )}
        {channels.map((channel) => (
          <option key={channel.id} value={channel.id}>
            {channelLabel(channel)}
          </option>
        ))}
      </select>
      {error && <span role="alert">{error.message}</span>}
      {data && !channels.length && (
        <span>No Distribution Channels are available in the master list.</span>
      )}
    </label>
  );
}

export function StoreWorkAdmin() {
  const catalog = useStoreWorkCatalog();
  const { data, error } = catalog;
  const { mutate } = useMutate();
  const [editing, setEditing] = useState<{
    kind: "activity" | "routine";
    id?: string;
    name: string;
    active: boolean;
    activityIds: string[];
    distributionChannelIds: string[];
  } | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing || busy) return;
    if (
      editing.kind === "activity" &&
      (!editing.id || editing.active) &&
      !editing.distributionChannelIds.length
    ) {
      setMessage("Select at least one Distribution Channel for the activity.");
      return;
    }
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setMessage("");
    try {
      await mutate(
        `/api/v1/store-work/${editing.kind}`,
        { ...editing, reason: String(form.get("reason") ?? "") },
        { invalidate: [["store-work"]] },
      );
      setEditing(null);
      setMessage(
        "Saved. Choose this routine or its activities when planning a customer stop.",
      );
    } catch (cause) {
      setMessage(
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
  return (
    <section className="grid gap-4" aria-label="Activities and routines">
      <h2 className="text-lg font-semibold">Activities and routines</h2>
      <p>Add activities, then group them into routines.</p>
      <p>
        Start with the office&apos;s standard activity list. Collection,
        Countering and Count stock are examples, not a supplied master list. A
        tick records what the salesman says he did; it does not replace a
        collection receipt or a stock count.
      </p>
      {error && <p role="alert">{error.message}</p>}
      {!data && !error && <p>Loading activities…</p>}
      {editing && data?.canManage && (
        <form
          data-telemetry-id="store_work"
          onSubmit={save}
          className="grid gap-3 rounded border border-border p-3"
        >
          <h3>
            {editing.id ? "Edit" : "New"} {editing.kind}
          </h3>
          <label>
            Name
            <input
              aria-label="Activity or routine name"
              required
              maxLength={200}
              value={editing.name}
              onChange={(e) => setEditing({ ...editing, name: e.target.value })}
            />
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={editing.active}
              onChange={(e) =>
                setEditing({ ...editing, active: e.target.checked })
              }
            />
            Active
          </label>
          {editing.kind === "activity" && (
            <fieldset disabled={busy}>
              <legend>Distribution Channels · select at least one</legend>
              <SetupRecords
                id="activity-channel-choices"
                noun="Distribution Channels"
                rows={data.distributionChannels ?? []}
                rowKey={(c) => c.id}
                load={async (signal) =>
                  (
                    await apiFetch<StoreWorkCatalog>(
                      "/api/v1/store-work/catalog",
                      { signal },
                    )
                  ).distributionChannels
                }
                facts={[
                  ["Channel", (c) => c.name],
                  ["Code", (c) => c.code],
                  ["Sales organization", (c) => c.salesOrgCode, true],
                  ["Next step", () => "Include or remove channel"],
                ]}
                actions={(channel) => (
                  <label
                    key={channel.id}
                    className="flex items-center gap-2 py-1"
                  >
                    <input
                      type="checkbox"
                      aria-label={channelLabel(channel)}
                      checked={editing.distributionChannelIds.includes(
                        channel.id,
                      )}
                      onChange={(e) =>
                        setEditing({
                          ...editing,
                          distributionChannelIds: e.target.checked
                            ? [...editing.distributionChannelIds, channel.id]
                            : editing.distributionChannelIds.filter(
                                (id) => id !== channel.id,
                              ),
                        })
                      }
                    />
                    {channelLabel(channel)}
                  </label>
                )}
              />
              {!(data.distributionChannels ?? []).length && (
                <p>
                  No Distribution Channels are available in the master list.
                </p>
              )}
            </fieldset>
          )}
          {editing.kind === "routine" && (
            <fieldset>
              <legend>Activities in this routine</legend>
              <SetupRecords
                id="routine-activity-choices"
                noun="Routine activities"
                rows={data.activities}
                rowKey={(a) => a.activityId}
                load={async (signal) =>
                  (
                    await apiFetch<StoreWorkCatalog>(
                      "/api/v1/store-work/catalog",
                      { signal },
                    )
                  ).activities
                }
                facts={[
                  ["Activity", (a) => a.name],
                  ["Status", (a) => (a.active ? "Active" : "Inactive"), true],
                  ["Next step", () => "Include or remove activity"],
                ]}
                actions={(a) => (
                  <label
                    key={a.activityId}
                    className="flex items-center gap-2 py-1"
                  >
                    <input
                      type="checkbox"
                      checked={editing.activityIds.includes(a.activityId)}
                      disabled={
                        !a.active && !editing.activityIds.includes(a.activityId)
                      }
                      onChange={(e) =>
                        setEditing({
                          ...editing,
                          activityIds: e.target.checked
                            ? [...editing.activityIds, a.activityId]
                            : editing.activityIds.filter(
                                (id) => id !== a.activityId,
                              ),
                        })
                      }
                    />
                    {a.name}
                    {!a.active && " (inactive)"}
                  </label>
                )}
              />
            </fieldset>
          )}
          <label>
            Reason for this change
            <input name="reason" maxLength={500} />
          </label>
          <div className="flex gap-2">
            <button className={button} disabled={busy}>
              Save {editing.kind}
            </button>
            <button
              className={button}
              type="button"
              disabled={busy}
              onClick={() => setEditing(null)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      <div className="grid min-w-0 gap-6">
        <section className="min-w-0">
          <h3 className="mb-3 font-semibold">Store activities</h3>
          <SetupTable<Activity>
            id="store-activities"
            noun={{ one: "activity", many: "activities" }}
            rows={data?.activities ?? null}
            rowKey={(a) => a.activityId}
            load={async (signal) =>
              (
                await apiFetch<StoreWorkCatalog>("/api/v1/store-work/catalog", {
                  signal,
                })
              ).activities
            }
            error={error?.userMessage}
            onRetry={() => void catalog.refetch()}
            onAdd={
              data?.canManage
                ? (name) =>
                    setEditing({
                      kind: "activity",
                      name,
                      active: true,
                      activityIds: [],
                      distributionChannelIds: [],
                    })
                : undefined
            }
            columns={[
              setupColumn("name", "Activity", (a) => a.name, { primary: true }),
              setupColumn(
                "status",
                "Status",
                (a) => (a.active ? "Active" : "Inactive"),
                { filter: true },
              ),
              setupColumn(
                "channels",
                "Distribution Channels",
                (a) =>
                  a.distributionChannelIds
                    ?.map(
                      (id) =>
                        data?.distributionChannels.find((c) => c.id === id)
                          ?.name ?? "Unavailable channel",
                    )
                    .join(", "),
                { filter: true },
              ),
              setupColumn(
                "count",
                "Channels",
                (a) => a.distributionChannelIds?.length ?? 0,
              ),
              setupColumn("next", "Next step", (a) =>
                !a.active
                  ? "Not offered for new plans"
                  : a.distributionChannelIds?.length
                    ? "Use in a routine or plan"
                    : "Choose Distribution Channels before using in new plans",
              ),
            ]}
            rowEnd={
              data?.canManage
                ? (a) => (
                    <button
                      type="button"
                      className={button}
                      onClick={() =>
                        setEditing({
                          kind: "activity",
                          id: a.activityId,
                          name: a.name,
                          active: a.active,
                          activityIds: [],
                          distributionChannelIds:
                            a.distributionChannelIds ?? [],
                        })
                      }
                    >
                      Edit
                    </button>
                  )
                : undefined
            }
          />
        </section>
        <section className="min-w-0">
          <h3 className="mb-3 font-semibold">Reusable routines</h3>
          <SetupTable<Routine>
            id="store-routines"
            noun={{ one: "routine", many: "routines" }}
            rows={data?.routines ?? null}
            rowKey={(r) => r.routineId}
            load={async (signal) =>
              (
                await apiFetch<StoreWorkCatalog>("/api/v1/store-work/catalog", {
                  signal,
                })
              ).routines
            }
            error={error?.userMessage}
            onRetry={() => void catalog.refetch()}
            onAdd={
              data?.canManage
                ? (name) =>
                    setEditing({
                      kind: "routine",
                      name,
                      active: true,
                      activityIds: [],
                      distributionChannelIds: [],
                    })
                : undefined
            }
            columns={[
              setupColumn("name", "Routine", (r) => r.name, { primary: true }),
              setupColumn(
                "status",
                "Status",
                (r) => (r.active ? "Active" : "Inactive"),
                { filter: true },
              ),
              setupColumn("activities", "Activities", (r) =>
                r.activityIds
                  .map(
                    (id) =>
                      data?.activities.find((a) => a.activityId === id)?.name ??
                      "Unavailable activity",
                  )
                  .join(", "),
              ),
              setupColumn(
                "count",
                "Activity count",
                (r) => r.activityIds.length,
              ),
              setupColumn("next", "Next step", (r) =>
                r.active
                  ? "Choose when planning a customer stop"
                  : "Not offered for new plans",
              ),
            ]}
            rowEnd={
              data?.canManage
                ? (r) => (
                    <button
                      type="button"
                      className={button}
                      onClick={() =>
                        setEditing({
                          kind: "routine",
                          id: r.routineId,
                          name: r.name,
                          active: r.active,
                          activityIds: r.activityIds,
                          distributionChannelIds: [],
                        })
                      }
                    >
                      Edit
                    </button>
                  )
                : undefined
            }
          />
        </section>
      </div>
      {data && !data.canManage && (
        <p>The national office maintains this shared list.</p>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}

export function changeStopWork(
  slot: SlotInput,
  catalog: StoreWorkCatalog,
  routineId: string | undefined,
  extras: string[],
): SlotInput {
  const routine = catalog.routines.find((r) => r.routineId === routineId);
  const ids = [...new Set([...(routine?.activityIds ?? []), ...extras])];
  return {
    ...slot,
    storeWork: {
      routineId,
      routineName: routine?.name,
      routineActivityIds: routine?.activityIds,
      activityIds: extras,
      activities: ids.map((activityId) => ({
        activityId,
        name:
          catalog.activities.find((a) => a.activityId === activityId)?.name ??
          "Unavailable activity",
      })),
    },
  };
}

export function StopWorkChecklist({
  slot,
  catalog,
  error,
  readOnly,
  onChange,
}: {
  slot: SlotInput;
  catalog?: StoreWorkCatalog;
  error?: Error;
  readOnly: boolean;
  onChange: (slot: SlotInput) => void;
}) {
  const work: StoreWork = slot.storeWork ?? { activities: [] };
  const extras = (
    work.activityIds ??
    work.activities
      .filter((a) => !work.routineActivityIds?.includes(a.activityId))
      .map((a) => a.activityId)
  ).filter((id) => catalog?.activities.some((a) => a.activityId === id));
  const update = (routineId: string | undefined, activityIds: string[]) => {
    if (catalog && !readOnly)
      onChange(changeStopWork(slot, catalog, routineId, activityIds));
  };
  const unavailable = work.activities.filter(
    (a) =>
      !catalog?.activities.some(
        (r) => r.active && r.activityId === a.activityId,
      ),
  );
  return (
    <div
      className="grid min-w-0 gap-2 border-t border-border pt-2"
      aria-label={`Activity checklist ${slot.slotKey}`}
    >
      <p className="text-sm font-medium">
        {countOf(work.activities.length, "activity", "activities")} selected
      </p>
      {!readOnly && !work.activities.length && (
        <p className="text-sm text-danger">
          Choose at least one activity before saving.
        </p>
      )}
      {readOnly ? (
        <>
          <p>{work.routineName}</p>
          <ul>
            {work.activities.map((a) => (
              <li key={a.activityId}>{a.name}</li>
            ))}
          </ul>
          {!work.activities.length && <p>No store activities planned.</p>}
        </>
      ) : (
        <>
          {error && (
            <p role="alert">
              Could not load activities. Reload this page to try again.
            </p>
          )}
          {!catalog && !error && <p>Loading activities…</p>}
          {catalog && (
            <>
              {!catalog.activities.length && (
                <p>
                  No activities apply to this Distribution Channel. Choose and
                  save the plan&apos;s channel, or assign activities in Setup
                  &gt; Field work &gt; Activities and routines.
                </p>
              )}
              <label>
                Routine
                <select
                  className="w-full min-w-0"
                  aria-label={`Routine ${slot.slotKey}`}
                  value={work.routineId ?? ""}
                  onChange={(e) => update(e.target.value || undefined, extras)}
                >
                  <option value="">Individual activities only</option>
                  {work.routineId &&
                    !catalog.routines.some(
                      (r) => r.active && r.routineId === work.routineId,
                    ) && (
                      <option value={work.routineId}>
                        {work.routineName} (previously saved)
                      </option>
                    )}
                  {catalog.routines
                    .filter((r) => r.active)
                    .map((r) => (
                      <option key={r.routineId} value={r.routineId}>
                        {r.routineId === work.routineId
                          ? work.routineName
                          : r.name}
                      </option>
                    ))}
                </select>
              </label>
              <fieldset>
                <legend>Activities for this visit</legend>
                {catalog.activities
                  .filter((a) => a.active)
                  .map((a) => {
                    const inRoutine =
                      work.routineActivityIds?.includes(a.activityId) ?? false;
                    return (
                      <label
                        className="flex items-start gap-2 py-1 text-sm break-words"
                        key={a.activityId}
                      >
                        <input
                          type="checkbox"
                          aria-label={`${a.name} ${slot.slotKey}`}
                          checked={inRoutine || extras.includes(a.activityId)}
                          disabled={inRoutine}
                          onChange={(e) =>
                            update(
                              work.routineId,
                              e.target.checked
                                ? [...extras, a.activityId]
                                : extras.filter((id) => id !== a.activityId),
                            )
                          }
                        />
                        <span>
                          {work.activities.find(
                            (task) => task.activityId === a.activityId,
                          )?.name ?? a.name}
                          {inRoutine && " · From routine"}
                        </span>
                      </label>
                    );
                  })}
              </fieldset>
              {!!unavailable.length && (
                <div>
                  <p>
                    Previously saved activities (not available for new
                    selections):
                  </p>
                  <ul>
                    {unavailable.map((a) => (
                      <li key={a.activityId}>{a.name}</li>
                    ))}
                  </ul>
                  <button
                    type="button"
                    className={button}
                    onClick={() => update(undefined, extras)}
                  >
                    Use available activities only
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

export function StopWorkPlanner({
  slots,
  onChange,
  readOnly,
  nameFor,
  distributionChannelId,
}: {
  slots: SlotInput[];
  onChange: (slots: SlotInput[]) => void;
  readOnly: boolean;
  nameFor: (id: string) => string;
  distributionChannelId?: string;
}) {
  const { data: catalog, error } = useStoreWorkCatalog(!readOnly);
  const data = catalog && catalogForChannel(catalog, distributionChannelId);
  return (
    <section aria-label="Activities at each stop" className="grid gap-3">
      <h3 className="font-semibold">Activities at each stop</h3>
      <p>
        {readOnly
          ? "Store activities agreed for each dated visit. Changes need a new plan revision and approval."
          : "Choose a routine or individual activities for each dated visit. Save dated slots below, then submit the plan for approval."}
      </p>
      {error && <p role="alert">{error.message}</p>}
      {!readOnly && !distributionChannelId && (
        <p>
          Choose and save this plan&apos;s Distribution Channel before selecting
          activities. Existing saved activities stay unchanged.
        </p>
      )}
      {!readOnly &&
        distributionChannelId &&
        data &&
        !data.activities.length && (
          <p>
            No activities apply to this Distribution Channel. Assign channels in
            Setup &gt; Field work &gt; Activities and routines first.
          </p>
        )}
      {slots
        .filter((s) => s.kind === "outlet_visit")
        .map((s) => {
          const work: StoreWork = s.storeWork ?? { activities: [] };
          const routine = data?.routines.find(
            (r) => r.routineId === work.routineId,
          );
          const extras = (work.activityIds ?? []).filter((id) =>
            data?.activities.some((a) => a.activityId === id),
          );
          const unavailable = work.activities.filter(
            (a) =>
              !data?.activities.some(
                (choice) => choice.activityId === a.activityId,
              ),
          );
          const update = (
            routineId: string | undefined,
            activityIds: string[],
          ) =>
            data &&
            onChange(
              slots.map((row) =>
                row.slotKey === s.slotKey
                  ? changeStopWork(row, data, routineId, activityIds)
                  : row,
              ),
            );
          return (
            <details
              key={s.slotKey}
              className="rounded border border-border p-3"
            >
              <summary>
                {s.serviceDate} · {nameFor(s.outletId!)} ·{" "}
                {countOf(work.activities.length, "activity", "activities")}
              </summary>
              {!readOnly && distributionChannelId && data ? (
                <div className="grid gap-2 py-2">
                  <label>
                    Routine
                    <select
                      aria-label={`Routine ${s.slotKey}`}
                      value={work.routineId ?? ""}
                      onChange={(e) =>
                        update(e.target.value || undefined, extras)
                      }
                    >
                      <option value="">Individual activities only</option>
                      {work.routineId &&
                        !data.routines.some(
                          (r) => r.active && r.routineId === work.routineId,
                        ) && (
                          <option value={work.routineId}>
                            {work.routineName} (saved; not available for new
                            selection)
                          </option>
                        )}
                      {data.routines
                        .filter((r) => r.active)
                        .map((r) => (
                          <option key={r.routineId} value={r.routineId}>
                            {r.routineId === work.routineId
                              ? work.routineName
                              : r.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  {!!unavailable.length && (
                    <p>
                      Previously saved:{" "}
                      {unavailable.map((a) => a.name).join(", ")}. These are not
                      offered for new selection in this channel. Choosing a new
                      selection replaces them.
                    </p>
                  )}
                  <fieldset>
                    <legend>Activities for this visit</legend>
                    {data.activities
                      .filter(
                        (a) =>
                          a.active ||
                          work.activities.some(
                            (w) => w.activityId === a.activityId,
                          ),
                      )
                      .map((a) => {
                        const inRoutine =
                          (
                            work.routineActivityIds ?? routine?.activityIds
                          )?.includes(a.activityId) ?? false;
                        return (
                          <label
                            className="flex items-center gap-2 py-1"
                            key={a.activityId}
                          >
                            <input
                              type="checkbox"
                              checked={
                                inRoutine || extras.includes(a.activityId)
                              }
                              disabled={inRoutine}
                              onChange={(e) =>
                                update(
                                  work.routineId,
                                  e.target.checked
                                    ? [...extras, a.activityId]
                                    : extras.filter(
                                        (id) => id !== a.activityId,
                                      ),
                                )
                              }
                            />
                            {work.activities.find(
                              (task) => task.activityId === a.activityId,
                            )?.name ?? a.name}
                            {inRoutine && " · From routine"}
                            {!a.active && " · Inactive"}
                          </label>
                        );
                      })}
                  </fieldset>
                </div>
              ) : (
                <>
                  <p>{work.routineName}</p>
                  <ul>
                    {work.activities.map((a) => (
                      <li key={a.activityId}>{a.name}</li>
                    ))}
                  </ul>
                  {!work.activities.length && (
                    <p>No store activities planned.</p>
                  )}
                </>
              )}
            </details>
          );
        })}
    </section>
  );
}
