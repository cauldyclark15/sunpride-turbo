import { formatStatus } from "../../lib/format";

/** Mirrors the server's remittance codes; labels are for people, not the wire. */
export const REMITTANCE_CHANNELS = [
  { code: "palawan", label: "Palawan Express" },
  { code: "cebuana", label: "Cebuana Lhuillier" },
  { code: "gcash", label: "GCash" },
  { code: "bank_deposit", label: "Bank deposit" },
  { code: "other", label: "Other" },
] as const;

export function channelLabel(r: {
  channel: string;
  channelOther?: string | null;
}) {
  if (r.channel === "other" && r.channelOther?.trim())
    return r.channelOther.trim();
  return (
    REMITTANCE_CHANNELS.find((c) => c.code === r.channel)?.label ??
    formatStatus(r.channel)
  );
}
