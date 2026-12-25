/**
 * Annex B "Daily Sales Report" helpers for the web: money, labels, Manila date, CSV. Pure so
 * the Node test runner covers them without a DOM. The server report (dsr/report:day) is
 * authoritative; every amount it returns is in PHP centavos.
 */

export type DsrCallStatus =
  "productive" | "nonproductive" | "open" | "not_visited" | "off_plan";

export type DsrReport = {
  trend?: import("../components/supervision/depth-model").SalesTrend[];
  priorMtd?: number;
  serviceDate: string;
  localMonth: string;
  salesman: {
    name: string;
    employeeCode: string | null;
    position: string | null;
  };
  areaCovered: string[];
  invoiceNumbers: string[];
  sellingDay: boolean;
  sellingDaysInMonth: number;
  targets: {
    daily: number | null;
    dailySource: "set" | "derived_from_monthly" | null;
    monthly: number | null;
    sourceRef: string | null;
  };
  totals: {
    todaySales: number;
    todayPct: number | null;
    mtdSales: number;
    mtdPct: number | null;
    balanceToSell: number | null;
  };
  calls: {
    planned: number;
    calls: number;
    productiveCalls: number;
    productivePct: number | null;
    dailyCallsTarget: number | null;
    productiveCallTargetPct: number | null;
  };
  customers: Array<{
    key: string;
    outletCode: string | null;
    customerCode: string | null;
    name: string;
    inRoutePlan: boolean;
    callStatus: DsrCallStatus | null;
    matchedCodes: string[];
    todaySales: number;
    mtdSales: number;
    invoiceNumbers: string[];
    reasonCode: string | null;
    remarks: string[];
  }>;
  categories: Array<{
    category: string;
    todaySales: number;
    todayQuantity: number;
    mtdSales: number;
    mtdQuantity: number;
  }>;
  programs: Array<{
    programRef: string;
    executed: number;
    notExecuted: number;
    notApplicable: number;
  }>;
};

/** Current Asia/Manila date as YYYY-MM-DD (UTC+08, no DST). */
export function manilaToday(now = Date.now()): string {
  return new Date(now + 8 * 3_600_000).toISOString().slice(0, 10);
}

const peso = new Intl.NumberFormat("en-PH", {
  style: "currency",
  currency: "PHP",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Centavos to "₱1,234.50"; null is a dash. */
export function pesoText(centavos: number | null): string {
  return centavos === null ? "—" : peso.format(centavos / 100);
}

/** Centavos to a plain "1234.50" for spreadsheets. */
export function pesoPlain(centavos: number | null): string {
  return centavos === null ? "" : (centavos / 100).toFixed(2);
}

export function percentText(value: number | null): string {
  return value === null ? "—" : `${value}%`;
}

export const CALL_STATUS_LABELS: Record<DsrCallStatus, string> = {
  productive: "Productive",
  nonproductive: "Not productive",
  open: "In progress",
  not_visited: "Not visited",
  off_plan: "Off plan",
};

export function callStatusText(status: DsrCallStatus | null): string {
  return status === null ? "No visit" : CALL_STATUS_LABELS[status];
}

const ACTIVITY_LABELS: Record<string, string> = {
  purchase_order: "PO",
  merchandising: "Merchandising",
  inventory_retrieval: "Inventory",
  suggested_order: "ICO",
  negotiation: "Negotiation",
  bad_order_pickup: "BO pickup",
  collection: "Collection",
  meeting: "Meeting",
};

/** Remarks column: what made the call productive, the reason code, and the notes. */
export function remarksText(row: DsrReport["customers"][number]): string {
  const parts: string[] = [];
  if (row.matchedCodes.length)
    parts.push(
      row.matchedCodes.map((code) => ACTIVITY_LABELS[code] ?? code).join(", "),
    );
  if (row.reasonCode)
    parts.push(`Reason: ${row.reasonCode.replaceAll("_", " ")}`);
  parts.push(...row.remarks);
  return parts.join(" · ");
}

export function dateLabel(serviceDate: string): string {
  const [year, month, day] = serviceDate.split("-").map(Number);
  if (!year || !month || !day) return serviceDate;
  return new Intl.DateTimeFormat("en-PH", {
    weekday: "short",
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(Date.UTC(year, month - 1, day));
}

export function dailyTargetNote(report: DsrReport): string {
  if (report.targets.dailySource === "set") return "Daily target";
  if (report.targets.dailySource === "derived_from_monthly")
    return `Monthly target ÷ ${report.sellingDaysInMonth} selling days`;
  if (!report.sellingDay) return "Not a selling day";
  return "No target set";
}
