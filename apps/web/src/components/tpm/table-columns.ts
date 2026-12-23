import { fact, dateFact, type RecordColumn } from "../list-page/records-table";
import { formatStatus } from "../../lib/format";
import {
  peso,
  type Campaign,
  type Claim,
  type Liability,
  type Deduction,
  type Incentives,
} from "./model";
export const campaignColumns: RecordColumn<Campaign>[] = [
  fact("name", "Campaign", (r) => r.name, { primary: true }),
  fact("code", "Code", (r) => r.code),
  fact("status", "Status", (r) => formatStatus(r.status), { filter: "select" }),
  fact("mechanic", "Mechanic", (r) => formatStatus(r.mechanic), {
    filter: "select",
  }),
  dateFact("from", "Starts", (r) => r.effectiveFrom),
  dateFact("to", "Ends", (r) => r.effectiveTo),
  fact("budget", "Budget", (r) => r.budgetCentavos, {
    text: (r) => peso(r.budgetCentavos),
    render: (r) => peso(r.budgetCentavos),
  }),
  fact("committed", "Spent", (r) => r.committedCentavos, {
    text: (r) => peso(r.committedCentavos),
    render: (r) => peso(r.committedCentavos),
  }),
  fact("source", "Data", (r) => formatStatus(r.source), { filter: "select" }),
  fact("next", "Next step", (r) =>
    r.status === "draft" ? "Review campaign" : "Review performance",
  ),
];
export const claimColumns: RecordColumn<Claim>[] = [
  fact("reference", "Reference", (r) => r.reference, { primary: true }),
  fact("name", "Claimant", (r) => r.partyName, { filter: "select" }),
  fact("party", "Claimant type", (r) => formatStatus(r.partyType), {
    filter: "select",
  }),
  fact("type", "Type", (r) => formatStatus(r.type), { filter: "select" }),
  fact("status", "Status", (r) => formatStatus(r.status), { filter: "select" }),
  fact("amount", "Amount", (r) => r.amountCentavos, {
    text: (r) => peso(r.amountCentavos),
    render: (r) => peso(r.amountCentavos),
  }),
  dateFact("from", "Period start", (r) => r.periodFrom),
  dateFact("to", "Period end", (r) => r.periodTo),
  dateFact("received", "Received", (r) => r.createdAt),
  fact("next", "Next step", (r) =>
    r.status === "needs_evidence"
      ? "Add evidence"
      : r.status === "settled"
        ? "Settled"
        : "Review claim",
  ),
];
export const liabilityColumns: RecordColumn<Liability>[] = [
  fact("name", "Campaign", (r) => r.campaignName, { primary: true }),
  fact("account", "Account", (r) => r.accountKey, { filter: "select" }),
  fact("promotion", "Promotion", (r) => r.promotionName, { filter: "select" }),
  ...(
    [
      ["acknowledgedEarnedCentavos", "SAP-earned"],
      ["acknowledgedReversedCentavos", "SAP-reversed"],
      ["releasedCentavos", "SAP-released"],
      ["openCentavos", "Open"],
      ["operationalOpenCentavos", "Operational exposure"],
    ] as const
  ).map(([key, label]) =>
    fact<Liability>(key, label, (r) => r[key], {
      text: (r) => peso(r[key]),
      render: (r) => peso(r[key]),
    }),
  ),
  fact("status", "Status", (r) => (r.pendingSap ? "Pending" : "Confirmed"), {
    filter: "select",
  }),
  fact("next", "Next step", (r) =>
    r.pendingSap ? "Retry SAP posting" : "Review reconciliation with SAP",
  ),
];
export const statementColumns: RecordColumn<
  Incentives["statements"][number]
>[] = [
  fact("person", "Person", (r) => r.personName, {
    primary: true,
    filter: "select",
  }),
  fact("plan", "Plan", (r) => r.planName, { filter: "select" }),
  fact("status", "Status", (r) => formatStatus(r.status), { filter: "select" }),
  dateFact("from", "Period start", (r) => r.periodFrom),
  dateFact("to", "Period end", (r) => r.periodTo),
  fact("amount", "Amount", (r) => r.amountCentavos, {
    text: (r) => peso(r.amountCentavos),
    render: (r) => peso(r.amountCentavos),
  }),
  fact("next", "Next step", (r) =>
    r.status === "calculated" ? "Approve statement" : "Review statement",
  ),
];
export const deductionColumns: RecordColumn<Deduction>[] = [
  fact("account", "Account", (r) => r.accountKey, { primary: true }),
  fact("type", "Type", (r) => formatStatus(r.classification), {
    filter: "select",
  }),
  fact("owner", "Responsible", (r) => r.ownerName, { filter: "select" }),
  fact("age", "Days open", (r) => r.ageDays),
  fact("status", "Status", (r) => formatStatus(r.status), { filter: "select" }),
  ...(
    [
      ["amountCentavos", "Amount"],
      ["recoveredCentavos", "Recovered"],
      ["writtenOffCentavos", "SAP write-off"],
    ] as const
  ).map(([key, label]) =>
    fact<Deduction>(key, label, (r) => r[key], {
      text: (r) => peso(r[key]),
      render: (r) => peso(r[key]),
    }),
  ),
  fact(
    "outstanding",
    "Outstanding",
    (r) => r.amountCentavos - r.recoveredCentavos - (r.writtenOffCentavos ?? 0),
    {
      text: (r) =>
        peso(
          r.amountCentavos - r.recoveredCentavos - (r.writtenOffCentavos ?? 0),
        ),
      render: (r) =>
        peso(
          r.amountCentavos - r.recoveredCentavos - (r.writtenOffCentavos ?? 0),
        ),
    },
  ),
  fact("next", "Next step", (r) =>
    r.status === "resolved" ? "Closed" : "Review deduction",
  ),
];
