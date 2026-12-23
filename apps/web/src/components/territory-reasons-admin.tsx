"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { Card, FormField, Notice } from "@sunpride/ui";
import { mutate, useApi, useLive } from "../lib/api";
import { api, useQuery } from "./master-data/api";

export type TerritoryReason = { id: string; name: string; version: number };
const button =
  "rounded-lg border border-border px-3 py-2 text-sm disabled:opacity-50";

export function useTerritoryReasons(enabled: boolean) {
  useLive(["masters"], [["territory-reasons"]]);
  return useApi<{ rows: TerritoryReason[] }>(
    enabled ? ["territory-reasons"] : null,
    "/api/v1/territories/reasons",
  );
}

export function territoryReasonSaveBody(
  form: Pick<FormData, "get">,
  current?: TerritoryReason,
) {
  const name = String(form.get("name") ?? "").trim();
  if (!name) throw new Error("Enter a reason name.");
  return {
    name,
    ...(current ? { id: current.id, baseVersion: current.version } : {}),
  };
}

export function TerritoryReasonField() {
  const reasons = useTerritoryReasons(true);
  return (
    <FormField label="Reason (required)">
      <select name="reason" required defaultValue="" disabled={!reasons.data}>
        <option value="">Select reason</option>
        {reasons.data?.rows.map((reason) => (
          <option key={reason.id} value={reason.name}>
            {reason.name}
          </option>
        ))}
      </select>
      {reasons.error ? (
        <>
          <p role="alert">
            {reasons.error.userMessage ||
              "Could not load reasons. Try again before saving."}
          </p>
          <button type="button" className={button} onClick={reasons.refetch}>
            Reload reasons
          </button>
        </>
      ) : !reasons.data ? (
        <p>Loading reasons…</p>
      ) : !reasons.data.rows.length ? (
        <p>Add a reason in Setup &gt; Territory reasons before saving.</p>
      ) : null}
      <Link
        href="/admin?section=territory-reasons"
        className="text-sm underline"
      >
        Maintain choices in Setup &gt; Territory reasons
      </Link>
    </FormField>
  );
}

export function TerritoryReasonsAdmin() {
  const permissions = useQuery(api.lib.capabilities.currentPermissions, {});
  const canManage = permissions?.capabilities.includes("admin.manage") ?? false;
  const reasons = useTerritoryReasons(canManage);
  const [current, setCurrent] = useState<TerritoryReason>();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [requestKey, setRequestKey] = useState<string>();
  const [formRevision, setFormRevision] = useState(0);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManage || busy) return;
    setError("");
    try {
      const body = territoryReasonSaveBody(
        new FormData(event.currentTarget),
        current,
      );
      const key = requestKey ?? crypto.randomUUID();
      setRequestKey(key);
      setBusy(true);
      await mutate("/api/v1/masters/reference/territory-reason-save", body, {
        idempotencyKey: key,
        invalidate: [["territory-reasons"], ["masters"]],
      });
      setCurrent(undefined);
      setRequestKey(undefined);
      setFormRevision((value) => value + 1);
      setMessage("Reason saved. It is now available for territory changes.");
    } catch (cause) {
      setError(
        cause instanceof Error
          ? "userMessage" in cause
            ? String(cause.userMessage)
            : cause.message
          : "Could not save. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  if (!permissions) return <p>Loading access…</p>;
  if (!canManage) return <p>Administrator access required.</p>;
  return (
    <Card label="Territory reasons">
      <div className="grid gap-4">
        <p>Maintain reasons for territory changes.</p>
        {reasons.error ? (
          <Notice title={reasons.error.userMessage} tone="danger" />
        ) : !reasons.data ? (
          <p>Loading reasons…</p>
        ) : (
          <>
            <button
              type="button"
              className={button}
              disabled={busy}
              onClick={() => {
                setCurrent(undefined);
                setRequestKey(undefined);
                setError("");
                setFormRevision((value) => value + 1);
              }}
            >
              Add territory reason
            </button>
            <ul className="grid gap-2">
              {reasons.data.rows.map((reason) => (
                <li
                  key={reason.id}
                  className="flex flex-wrap items-center justify-between gap-2"
                >
                  <span>{reason.name}</span>
                  <button
                    type="button"
                    className={button}
                    disabled={busy}
                    onClick={() => {
                      setCurrent(reason);
                      setRequestKey(undefined);
                      setError("");
                    }}
                  >
                    Edit {reason.name}
                  </button>
                </li>
              ))}
            </ul>
            <form
              data-telemetry-id="territory_reasons"
              key={`${current?.id ?? "new"}:${formRevision}`}
              className="grid gap-3 border-t border-border pt-4"
              onSubmit={save}
              onChange={() => setRequestKey(undefined)}
            >
              <h3>
                {current ? "Edit territory reason" : "New territory reason"}
              </h3>
              <FormField label="Reason name">
                <input
                  name="name"
                  required
                  maxLength={120}
                  defaultValue={current?.name}
                  disabled={busy}
                />
              </FormField>
              <button className={button} disabled={busy}>
                {busy ? "Saving…" : "Save territory reason"}
              </button>
              {error && <p role="alert">{error}</p>}
            </form>
          </>
        )}
        {message && <p role="status">{message}</p>}
      </div>
    </Card>
  );
}
