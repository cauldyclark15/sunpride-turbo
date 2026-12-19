"use client";
import { useState } from "react";
import { Card, FormField, Notice } from "@sunpride/ui";
import { mutate, useApi } from "../../lib/api";

export function StockRequestSeries() {
  const settings = useApi<{ seriesScope: "depot" | "company" }>(
    ["stock-request-settings"],
    "/api/v1/stock-requests/settings",
  );
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  if (settings.error)
    return <Notice title={settings.error.userMessage} tone="danger" />;
  if (!settings.data) return <p>Loading series…</p>;
  return (
    <Card label="Stock request series">
      <div className="grid gap-3">
        <FormField label="Numbering scope">
          <select
            aria-label="Numbering scope"
            disabled={busy}
            value={settings.data.seriesScope}
            onChange={async (e) => {
              setBusy(true);
              setMessage("");
              try {
                await mutate(
                  "/api/v1/stock-requests/settings",
                  { seriesScope: e.target.value },
                  {
                    idempotencyKey: crypto.randomUUID(),
                    invalidate: [
                      ["stock-request-settings"],
                      ["stock-requests"],
                    ],
                  },
                );
                setMessage("Series saved");
              } catch (e) {
                setMessage(
                  e instanceof Error
                    ? "userMessage" in e
                      ? String(e.userMessage)
                      : e.message
                    : "Could not save",
                );
              } finally {
                setBusy(false);
              }
            }}
          >
            <option value="depot">Per depot</option>
            <option value="company">Company-wide</option>
          </select>
        </FormField>
        <p className="text-xs text-muted">Existing numbers stay unchanged</p>
        {message && <p role="status">{message}</p>}
      </div>
    </Card>
  );
}
