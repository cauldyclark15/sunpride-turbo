import { apiFetch } from "../../lib/api";
import { fact, dateFact, type RecordColumn } from "../list-page/records-table";
import { words, money } from "./kit";
import type { Claim, Finance, PartnerDocument, Partner } from "./types";
export const partnerColumns: RecordColumn<Partner>[] = [
  fact("name", "Distributor", (p) => p.name, { primary: true }),
  fact("code", "Code", (p) => p.code),
  fact("status", "Status", (p) => words(p.status), { filter: "select" }),
  fact("branch", "Branch", (p) => p.branch ?? "Not assigned", {
    filter: "select",
  }),
  fact("staff", "Staff", (p) => p.staff_count),
  fact("stores", "Stores", (p) => p.store_count),
  fact("source", "Data", (p) => words(p.source), { filter: "select" }),
  dateFact("updated", "Updated", (p) => p.updatedAt),
  fact("next", "Next step", (p) =>
    p.status === "accredited"
      ? "Review orders and balances"
      : "Review accreditation",
  ),
];
export function readPartner<T>(
  id: string,
  section: string,
  signal: AbortSignal,
) {
  return apiFetch<T>(`/api/v1/distributors/${section}`, {
    query: { distributorId: id },
    signal,
  });
}
export const partnerClaimColumns: RecordColumn<Claim>[] = [
  fact("reference", "Reference", (r) => r.claim_number, { primary: true }),
  fact("type", "Type", (r) => words(r.kind), { filter: "select" }),
  fact("reason", "Reason", (r) => r.reason),
  fact("amount", "Amount", (r) => r.amount_centavos, {
    text: (r) => money(r.amount_centavos),
    render: (r) => money(r.amount_centavos),
  }),
  fact("status", "Status", (r) => words(r.status), { filter: "select" }),
  fact(
    "settlement",
    "Settlement reference",
    (r) => r.settlement_reference ?? "Not settled",
  ),
  fact("settled", "Settled amount", (r) => r.settled_centavos, {
    text: (r) => money(r.settled_centavos),
    render: (r) => money(r.settled_centavos),
  }),
  fact("next", "Next step", (r) =>
    r.settlement_reference ? "Review settlement" : "Finance to review",
  ),
];
export const partnerStatementColumns: RecordColumn<Finance["items"][number]>[] =
  [
    fact("invoice", "Invoice", (r) => r.invoice_number, { primary: true }),
    dateFact("due", "Due date", (r) => r.due_date),
    fact("balance", "Balance", (r) => r.balance_centavos, {
      text: (r) => money(r.balance_centavos),
      render: (r) => money(r.balance_centavos),
    }),
    fact(
      "source",
      "Source",
      (r) => (r.source === "sample" ? "Mock SAP" : "SAP"),
      { filter: "select" },
    ),
    fact("version", "Copy", (r) => r.version),
    fact("next", "Next step", (r) =>
      r.balance_centavos > 0 ? "Follow up payment" : "Recorded",
    ),
  ];
export const partnerRemittanceColumns: RecordColumn<
  Finance["remittances"][number]
>[] = [
  fact("reference", "Bank reference", (r) => r.deposit_reference, {
    primary: true,
  }),
  dateFact("date", "Deposit date", (r) => r.deposit_date),
  fact("amount", "Amount", (r) => r.amount_centavos, {
    text: (r) => money(r.amount_centavos),
    render: (r) => money(r.amount_centavos),
  }),
  fact("status", "Status", (r) => words(r.status), { filter: "select" }),
  fact("dispute", "Dispute", (r) => r.dispute ?? "None"),
  fact("next", "Next step", (r) =>
    r.status === "acknowledged"
      ? "Await refreshed statement"
      : "Finance follow-up",
  ),
];
export const partnerDocumentColumns: RecordColumn<PartnerDocument>[] = [
  fact("title", "Document", (r) => r.title, { primary: true }),
  fact("kind", "Type", (r) => words(r.kind), { filter: "select" }),
  fact("version", "Version", (r) => r.version),
  dateFact("date", "Date", (r) => r.created_at),
  fact("read", "Status", (r) => (r.read ? "Read" : "Unread"), {
    filter: "select",
  }),
  fact("next", "Next step", (r) => (r.read ? "Recorded" : "Read document")),
];
