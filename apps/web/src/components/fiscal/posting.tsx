import type { ReactNode } from "react";
export type FiscalSapPosting = {
  status: string;
  reference: string | null;
  source: string | null;
};
/** F-119: queueing is never an acknowledgement; mock acknowledgements stay visibly SAMPLE. */
export function FiscalPosting({
  posting,
}: {
  posting?: FiscalSapPosting | null;
}): ReactNode {
  if (!posting) return <span>No linked record</span>;
  if (
    posting.status === "completed" &&
    posting.reference &&
    ["sap", "sample"].includes(posting.source ?? "")
  )
    return (
      <span>
        {posting.source === "sample" ? "SAMPLE SAP accepted" : "SAP accepted"} ·{" "}
        {posting.reference}
      </span>
    );
  const words: Record<string, string> = {
    pending: "Waiting for accounts",
    processing: "Sending to accounts",
    failed: "Not sent · Try again",
    dead_letter: "Refused · Open Integration",
    quarantined: "Needs checking · Open Integration",
  };
  return <span>{words[posting.status] ?? "SAP result needs review"}</span>;
}
