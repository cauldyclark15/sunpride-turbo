"use client";

import { FormField } from "@sunpride/ui";
import { optionLabel } from "@sunpride/customer-master";
import { useApi, useLive } from "../lib/api";
import { actionErrorMessage } from "../lib/api/errors";
import type { RefOption } from "./customers/model";

/** Territory/target channel keys are names, unlike customer SAP channel codes. */
export function TerritoryChannelField({
  initialValue = "",
}: {
  initialValue?: string;
}) {
  const reference = useApi<{ lists: Record<string, RefOption[]> }>(
    ["customers", "reference"],
    "/api/v1/customers/reference",
  );
  useLive(["masters"], [["customers", "reference"]]);
  // A territory has no sales organization. Shared names appear only once even
  // when the same distribution channel is offered in several organizations.
  const channels = [
    ...new Map(
      (reference.data?.lists.distribution_channel ?? [])
        .filter((row) => row.active !== false)
        .map((row) => [row.name, row]),
    ).values(),
  ];
  const loading = !reference.data && !reference.error;
  return (
    <FormField label="Distribution Channel">
      <select
        name="channel"
        defaultValue={initialValue}
        aria-busy={loading}
        disabled={loading || !!reference.error}
      >
        <option value="">
          {loading
            ? "Loading distribution channels…"
            : "Select channel (optional)"}
        </option>
        {initialValue && !channels.some((row) => row.name === initialValue) && (
          <option value={initialValue}>{initialValue} (current)</option>
        )}
        {channels.map((row) => (
          <option key={row.name} value={row.name}>
            {optionLabel(row)}
          </option>
        ))}
      </select>
      {reference.error ? (
        <p role="alert" className="text-sm text-danger">
          {actionErrorMessage(
            reference.error,
            "Distribution channels could not be loaded.",
          )}{" "}
          <button
            type="button"
            className="underline"
            onClick={() => void reference.refetch()}
          >
            Try again
          </button>
        </p>
      ) : reference.data && !channels.length ? (
        <p className="text-sm text-muted">
          No distribution channels available.
        </p>
      ) : null}
    </FormField>
  );
}
