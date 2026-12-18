"use client";

import { PageHeader, WorkspaceModuleTabs } from "@sunpride/ui";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import {
  getWebModuleTabs,
  LEGACY_REDIRECTS,
  operationsSectionFor,
  type WebModuleSlug,
} from "../config/navigation";
import { OperationsTabs } from "./ops/operations-workspace";
import { useSession } from "../lib/auth/session";
import { usePermissions } from "../lib/auth";
import { ShortRow } from "./page-visuals";
import { canAccessWebModule } from "../lib/module-access";
import { ActivityReportsWorkspace } from "./activity-reports/activity-reports-workspace";
import { PlanActualWorkspace } from "./plan-actual/workspace";
import { AdminWorkspace } from "./admin-workspace";
import { DistributorWorkspace } from "./distributors/workspace";
import {
  TradeMarketingWorkspace,
  FinanceClaimsWorkspace,
} from "./tpm/tpm-workspace";
import { CensusReview } from "./spec-masters/review";
import { RetailWorkspace } from "./retail-workspace";
import { CallSheetsWorkspace } from "./call-sheets/call-sheets-workspace";
import { lazyWorkspace } from "./cockpit/lazy-workspace";
import { SalesForcePanels } from "./coverage-workspace";
import { DailySalesWorkspace } from "./daily-sales/daily-sales-workspace";
import { IntegrationWorkspace } from "./integration/integration-workspace";
import { ImportsWorkspace } from "./imports-workspace";
import { InventoryWorkspace } from "./inventory-workspace";
import { LiveMapWorkspace } from "./live-map/live-map-workspace";
import { OutsideCallOrders } from "./outside-call-orders";
import { ModernTradeWorkspace } from "./modern-trade";
import { PanelErrorBoundary } from "./panel-error-boundary";
import { ProgrammeWorkspace } from "./programme/programme-workspace";
import { SupervisionWorkspace } from "./supervision/supervision-workspace";
import { RemittancesWorkspace } from "./remittances/remittances";
import { TrainingWorkspace } from "./training/trainer-forms";
import { VanCashApproval } from "./van-cash-approval";
import { VanDamageApprovals } from "./van-damage-approvals";
import { VanStockApproval } from "./van-stock-approval";
import { VanVoidApproval } from "./van-void-approval";
import { VanRefundApproval } from "./van-refund-approval";
import { StockRequests } from "./van/stock-requests";
import { WeeklyTruckStock } from "./van/weekly-truck-stock";

/**
 * The Work and Setup pages (`app/(dashboard)/[module]`). The owner pages have
 * their own routes and live in `components/cockpit`. Workspaces that other v2
 * lanes rebuild are mounted by export name through `lazyWorkspace`.
 */

// MOUNT: MasterDataWorkspace from "@/components/master-data" → /master-data
const MasterDataWorkspace = lazyWorkspace("MasterDataWorkspace");
// MOUNT: OrdersWorkspace from "@/components/orders" → /orders, and with view="approvals" on /workflows
const OrdersWorkspace = lazyWorkspace("OrdersWorkspace");
// MOUNT: PricingWorkspace from "@/components/pricing" → /pricing
const PricingWorkspace = lazyWorkspace("PricingWorkspace");
// MOUNT: VanTripsWorkspace from "@/components/van" → /van-trips (reads ?trip=<tripId>)
const VanTripsWorkspace = lazyWorkspace("VanTripsWorkspace");

const TITLES = {
  "stock-requests": "Stock requests",
  orders: "Orders",
  workflows: "Approvals",
  "sales-force": "Coverage plans",
  supervision: "Field team",
  "call-sheets": "Call sheets",
  "daily-sales": "Daily sales",
  "activity-reports": "Activity reports",
  reports: "Reports",
  training: "Training",
  inventory: "Inventory",
  imports: "Imports",
  "outside-calls": "Extra orders",
  "modern-trade": "Modern trade",
  "van-trips": "Van trips",
  "retail-execution": "Store checks",
  "live-map": "Live map",
  admin: "Admin",
  "master-data": "Master lists",
  pricing: "Prices",
  "trade-promotions": "Trade Marketing",
  "finance-claims": "Claims & Finance",
  remittances: "Cash remittances",
  "sap-integration": "SAP records",
  programme: "Progress",
  distributors: "Distributors",
  agencies: "Agency billing",
} satisfies Record<WebModuleSlug, string>;

export function moduleTitle(module: WebModuleSlug) {
  return TITLES[module];
}

function MovedNotice({ to }: { to: string }) {
  return (
    <section className="rounded-lg border border-border bg-surface p-8">
      <h1 className="text-xl font-semibold text-foreground">This page moved</h1>
      <p className="mt-2 text-sm text-muted">
        Open{" "}
        <Link href={to} className="font-medium text-foreground underline">
          {to === "/today" ? "Today" : "Sales & targets"}
        </Link>
        .
      </p>
    </section>
  );
}

/** Access-denied card shared by workspace and cockpit routes. */
export function AccessDenied() {
  return (
    <section className="rounded-lg border border-border bg-surface p-8">
      <h1 className="text-xl font-semibold text-foreground">Access denied</h1>
      <p className="mt-2 text-sm text-muted">
        Page unavailable. Ask the office for access.
      </p>
    </section>
  );
}

/**
 * Mounts nothing module-specific until the signed-in profile is known and its
 * role may open the page (UX only; the API authorizes every call).
 */
export function ModuleWorkspace({
  module,
}: {
  module: WebModuleSlug | keyof typeof LEGACY_REDIRECTS;
}) {
  const { profile } = useSession();
  if (module === "dashboard" || module === "analytics")
    return <MovedNotice to={LEGACY_REDIRECTS[module]} />;
  if (!profile)
    return <div className="text-[13px] text-muted">Checking access…</div>;
  if (!profile.active || !canAccessWebModule(module, profile.role))
    return <AccessDenied />;
  return <AllowedModuleWorkspace module={module} role={profile.role} />;
}

function AllowedModuleWorkspace({
  module,
  role,
}: {
  module: WebModuleSlug;
  role: string;
}) {
  const pathname = usePathname();
  const router = useRouter();
  // A tab the role cannot open would only lead to "Access denied".
  const tabs = getWebModuleTabs(pathname).filter((tab) =>
    canAccessWebModule(tab.href.slice(1), role),
  );
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 text-foreground">
      {/* Inventory and the rebuilt Orders workspace draw their own header. */}
      {module === "inventory" ||
      module === "orders" ||
      module === "modern-trade" ? null : (
        <PageHeader title={TITLES[module]} />
      )}
      {/* Inventory, Van trips and Approvals live under a verb of Operations: same two rows as the new screens. */}
      {operationsSectionFor(pathname) ? (
        <OperationsTabs role={role} />
      ) : tabs.length > 1 ? (
        <WorkspaceModuleTabs
          activeHref={pathname}
          items={tabs}
          onNavigate={(href) => router.push(href)}
        />
      ) : null}
      <ModuleContent module={module} />
    </div>
  );
}

function OrdersRoute() {
  const query = useSearchParams();
  return <OrdersWorkspace initialOrderId={query.get("orderId")} />;
}

export function VanTripRoute() {
  const query = useSearchParams();
  return (
    <VanTripsWorkspace
      initialDate={query.get("date") ?? undefined}
      initialTripId={query.get("tripId") ?? query.get("trip")}
      initialDispatch={query.get("view") === "dispatch"}
    />
  );
}

/** r6web5 sweep: Today's "order waiting" link (/workflows?order=…) opens that order. */
export function WorkflowOrders() {
  const query = useSearchParams();
  return (
    <OrdersWorkspace view="approvals" initialOrderId={query.get("order")} />
  );
}

function TruckApprovalTools() {
  const { can } = usePermissions();
  const tools = [
    {
      capability: "van.void.approve",
      name: "Sale void",
      content: <VanVoidApproval />,
    },
    {
      capability: "van.refund.approve",
      name: "Item refund",
      content: <VanRefundApproval />,
    },
    {
      capability: "van.cash.approve",
      name: "Cash count",
      content: <VanCashApproval />,
    },
    {
      capability: "van.stock.approve",
      name: "Stock count",
      content: <VanStockApproval />,
    },
  ];
  return (
    <section
      aria-label="Truck approval codes"
      className="divide-y divide-separator rounded-xl border border-border bg-surface"
    >
      {tools
        .filter((t) => can(t.capability))
        .map((t) => (
          <ShortRow
            key={t.name}
            name={t.name}
            meta="Supervisor code"
            amount=""
            status="Code"
          >
            {t.content}
          </ShortRow>
        ))}
    </section>
  );
}

function ModuleContent({ module }: { module: WebModuleSlug }): ReactNode {
  switch (module) {
    case "stock-requests":
      return <StockRequests />;
    case "orders":
      return <OrdersRoute />;
    case "distributors":
      return <DistributorWorkspace />;
    case "modern-trade":
      return <ModernTradeWorkspace />;
    case "workflows":
      return (
        <>
          <PanelErrorBoundary label="Orders waiting for approval">
            <WorkflowOrders />
          </PanelErrorBoundary>
          <PanelErrorBoundary label="Truck damage">
            <VanDamageApprovals />
          </PanelErrorBoundary>
          <TruckApprovalTools />
          <CensusReview />
        </>
      );
    case "master-data":
      return <MasterDataWorkspace />;
    case "trade-promotions":
      return <TradeMarketingWorkspace />;
    case "finance-claims":
      return <FinanceClaimsWorkspace />;
    case "remittances":
      return <RemittancesWorkspace />;
    case "pricing":
      return <PricingWorkspace />;
    case "van-trips":
      return (
        <>
          <PanelErrorBoundary label="Stock requests">
            <StockRequests />
          </PanelErrorBoundary>
          <VanTripRoute />
          <PanelErrorBoundary label="Weekly truck stock">
            <WeeklyTruckStock />
          </PanelErrorBoundary>
        </>
      );
    case "retail-execution":
      return <RetailWorkspace />;
    case "inventory":
      return <InventoryWorkspace setupMessage="" />;
    case "imports":
      return <ImportsWorkspace setupMessage="" />;
    case "admin":
      return <AdminWorkspace />;
    case "sales-force":
      return <SalesForcePanels />;
    case "supervision":
      return <SupervisionWorkspace />;
    case "call-sheets":
      return <CallSheetsWorkspace />;
    case "daily-sales":
      return <DailySalesWorkspace />;
    case "training":
      return <TrainingWorkspace />;
    case "reports":
      return <PlanActualWorkspace />;
    case "activity-reports":
      return <ActivityReportsWorkspace />;
    case "live-map":
      return (
        <PanelErrorBoundary label="Live map">
          <LiveMapWorkspace />
        </PanelErrorBoundary>
      );
    case "outside-calls":
      return <OutsideCallOrders />;
    case "sap-integration":
      return <IntegrationWorkspace />;
    case "programme":
      return (
        <PanelErrorBoundary label="Programme">
          <ProgrammeWorkspace />
        </PanelErrorBoundary>
      );
  }
}
