"use client";

import { useState, type FormEvent } from "react";
import { apiFetch, useApi, useLive, useMutate } from "../lib/api";

export type NonVisitActivity = {
  id: string;
  name: string;
  active: boolean;
  version: number;
};
export type NonVisitCatalog = {
  canManage: boolean;
  activities: NonVisitActivity[];
};
const endpoint = "/api/v1/coverage/non-visit-activities";
const button = "rounded-lg border border-border px-3 py-2 disabled:opacity-50";

export function useNonVisitActivities(enabled = true) {
  const query = useApi<NonVisitCatalog>(
    enabled ? ["non-visit-activities"] : null,
    ({ signal }) => apiFetch(endpoint, { signal }),
  );
  useLive(enabled ? ["coverage"] : null, [["non-visit-activities"]]);
  return query;
}

/** The saved name is a snapshot, even after the office renames or turns off its choice. */
export function NonVisitActivityPicker({
  catalog,
  value,
  onChange,
  label = "Activity name",
  disabled = false,
}: {
  catalog?: NonVisitCatalog;
  value: string;
  onChange: (name: string) => void;
  label?: string;
  disabled?: boolean;
}) {
  const names = [
    "Work-With",
    ...(catalog?.activities.filter((a) => a.active).map((a) => a.name) ?? []),
  ];
  return (
    <select
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">Choose activity</option>
      {value && !names.includes(value) && (
        <option value={value}>{value} (saved name)</option>
      )}
      {names.map((name) => (
        <option key={name} value={name}>
          {name}
        </option>
      ))}
    </select>
  );
}

export function NonVisitActivitiesAdmin() {
  const { data, error } = useNonVisitActivities();
  const { mutate } = useMutate();
  const [editing, setEditing] = useState<{
    id?: string;
    name: string;
    active: boolean;
    version?: number;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing || busy || !data?.canManage) return;
    setBusy(true);
    setMessage("");
    try {
      await mutate(
        endpoint,
        {
          id: editing.id,
          name: editing.name.trim(),
          active: editing.active,
          baseVersion: editing.version,
        },
        { invalidate: [["non-visit-activities"]] },
      );
      setEditing(null);
      setMessage(
        "Saved. Active names are available in Coverage plans > Plan. Existing plans keep their saved names.",
      );
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section aria-label="Non-visit activities" className="grid gap-4">
      <h2 className="text-lg font-semibold">Non-visit activities</h2>
      <p>
        Maintain the choices for Coverage plans &gt; Plan &gt; Non-visit
        activities. The national office adds its own list; no company activities
        are supplied.
      </p>
      <p>
        Turn off a name to stop new selections. Existing plans keep their saved
        names. Work-With remains available with its named truck.
      </p>
      {error && <p role="alert">{error.message}</p>}
      {!data && !error && <p>Loading non-visit activities…</p>}
      {message && <p role="status">{message}</p>}
      {data && !data.canManage && (
        <p>Only national office administrators can change this list.</p>
      )}
      {data?.canManage && (
        <button
          className={button}
          type="button"
          onClick={() => setEditing({ name: "", active: true })}
        >
          Add non-visit activity
        </button>
      )}
      {data?.canManage && editing && (
        <form
          data-telemetry-id="non_visit_activities"
          onSubmit={save}
          className="grid gap-3 rounded border border-border p-3"
        >
          <label>
            Activity name
            <input
              aria-label="Non-visit activity name"
              required
              maxLength={200}
              value={editing.name}
              onChange={(e) => setEditing({ ...editing, name: e.target.value })}
            />
          </label>
          <label className="flex gap-2">
            <input
              type="checkbox"
              checked={editing.active}
              onChange={(e) =>
                setEditing({ ...editing, active: e.target.checked })
              }
            />
            Active
          </label>
          <div className="flex gap-2">
            <button className={button} disabled={busy}>
              Save activity
            </button>
            <button
              className={button}
              disabled={busy}
              type="button"
              onClick={() => setEditing(null)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      {data && !data.activities.length && (
        <p>
          No office activities yet. Add the office&apos;s first non-visit
          activity here.
        </p>
      )}
      <ul>
        {data?.activities.map((activity) => (
          <li
            key={activity.id}
            className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-2"
          >
            <span>
              {activity.name} · {activity.active ? "Active" : "Off"}
            </span>
            {data.canManage && (
              <button
                className={button}
                type="button"
                onClick={() => setEditing(activity)}
              >
                Edit {activity.name}
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
