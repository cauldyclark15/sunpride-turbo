import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GUIDE_FILES, GUIDE_GROUPS } from "../../config/guides";

const root = new URL("../../../../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");
const guide = (name: string) => read(`docs/guides/site/md/${name}.md`);
const phone = "apps/field-android/app/src/main/java/com/sunpride/field/";

// Keep checks tied to the shipped Field screens, not the separate legacy Van app,
// tests, or an unrelated label elsewhere in the repository. Runtime rendering and
// PDF-page inspection are recorded separately in docs/guides/site/SP-0415-verification.md.
const labels = [
  [
    "route-sales",
    "Start visit",
    `${phone}sell/ui/VanCallPanel.kt`,
    'SecondaryButton("Start visit"',
    "Check in",
  ],
  [
    "route-sales",
    "Sell",
    `${phone}sell/ui/StockCustomers.kt`,
    'else "Sell"',
    "Start sale",
  ],
  [
    "route-sales",
    "Counts",
    `${phone}sell/ui/CloseTripScreens.kt`,
    'SectionCard("Counts")',
    "Before you close",
  ],
  [
    "route-sales",
    "Odometer · km",
    `${phone}sell/ui/CloseTripScreens.kt`,
    'LabeledField("Odometer · km"',
    "Closing odometer km",
  ],
  [
    "route-sales",
    "Batch",
    `${phone}sell/ui/ReturnScreens.kt`,
    '"Batch (required)"',
    "Batch / lot number",
  ],
  [
    "route-sales",
    "Counted",
    `${phone}sell/ui/RouteCountScreens.kt`,
    'LabeledField("Counted"',
    "Sellable counted",
  ],
  [
    "route-sales",
    "Damaged",
    `${phone}sell/ui/RouteCountScreens.kt`,
    'else "Damaged"',
    "Damaged counted",
  ],
  [
    "route-sales",
    "Show receipt",
    `${phone}sell/ui/FiscalPreview.kt`,
    'SecondaryButton("Show receipt"',
    "Invoice preview",
  ],
  [
    "route-sales",
    "the reason that actually applies",
    `${phone}sell/pos/Returns.kt`,
    '"Wrong item delivered"',
    "Customer rejected",
  ],
  [
    "store-visits-and-orders",
    "Amount (₱)",
    `${phone}ui/RemitCashScreen.kt`,
    'Text("Amount (₱)")',
    "Amount remitted",
  ],
  [
    "store-visits-and-orders",
    "Change",
    `${phone}ui/RemitCashScreen.kt`,
    '" · Change"',
    "Date and time remitted",
  ],
  [
    "store-visits-and-orders",
    "Take photo",
    `${phone}ui/RemitCashScreen.kt`,
    'PrimaryBottomButton("Take photo"',
    "Take receipt photo",
  ],
  [
    "store-visits-and-orders",
    "Scan barcode or enter product code",
    "packages/domain-contracts/native/retail/RetailAvailabilityStep.kt",
    'Text("Scan barcode or enter product code")',
    "",
  ],
  [
    "store-visits-and-orders",
    "Must-stock availability",
    "packages/domain-contracts/native/retail/RetailAvailabilityStep.kt",
    'Text("Must-stock availability"',
    "",
  ],
  [
    "store-visits-and-orders",
    "Mark scanned product present",
    "packages/domain-contracts/native/retail/RetailAvailabilityStep.kt",
    'Text("Mark scanned product present")',
    "",
  ],
  [
    "van-day-and-settlement",
    "Approved",
    "apps/web/src/components/van/trips-workspace.tsx",
    'approved_pending_sap: "Approved"',
    "Approved — SAP pending",
  ],
  [
    "van-day-and-settlement",
    "Approved",
    "apps/web/src/components/van/trips-workspace.tsx",
    'posted: "Approved"',
    "Posted to SAP",
  ],
  [
    "van-day-and-settlement",
    "Sign off",
    "apps/web/src/components/van/route-operations.tsx",
    '? "Sign off"',
    "Sign off this version",
  ],
  [
    "van-day-and-settlement",
    "Prepare a correction",
    "apps/web/src/components/van/reconciliation-corrections.tsx",
    "Prepare a correction",
    "Prepare new settlement version",
  ],
  [
    "van-day-and-settlement",
    "View trip",
    "apps/api/src/domains/van/dayboard.js",
    'label: "View trip"',
    "",
  ],
  [
    "manager-dashboards",
    "Cash difference",
    "apps/api/src/domains/decide/index.js",
    'cash_variance: "Cash difference"',
    "Cash review",
  ],
  [
    "manager-dashboards",
    "Transfer difference",
    "apps/api/src/domains/decide/index.js",
    'transfer_variance: "Transfer difference"',
    "",
  ],
  [
    "manager-dashboards",
    "target shown for that period",
    "apps/api/src/domains/analytics/sales-coverage.js",
    '"Target for selected period"',
    "",
  ],
] as const;

describe("published guide wording (SP-0415)", () => {
  it.each(labels)(
    "%s documents %s against its actual screen source",
    (name, current, source, fragment, stale) => {
      expect(guide(name)).toContain(current);
      expect(read(source)).toContain(fragment);
      if (stale) expect(guide(name)).not.toContain(stale);
    },
  );

  it("distinguishes activities from routines, including their dynamically rendered buttons", () => {
    const source = read("apps/web/src/components/store-work.tsx");
    expect(source).toContain('["activity", "routine"]');
    expect(source).toContain("Add {kind}");
    expect(source).toContain("Save {editing.kind}");
    for (const label of [
      "Add activity",
      "Save activity",
      "Add routine",
      "Save routine",
    ])
      expect(guide("activities-and-routines")).toContain(`**${label}**`);
    expect(guide("activities-and-routines")).toContain(
      "Setup > Field work > Activities and routines",
    );
  });

  it("uses the main phone's Send work / Send now path and office issue reporting in every guide", () => {
    const all = readdirSync(new URL("docs/guides/site/md/", root))
      .filter((name) => name.endsWith(".md"))
      .map((name) => guide(name.replace(/\.md$/, "")))
      .join("\n");
    expect(all).not.toMatch(/More > (Sync|Report an issue)/);
    expect(all).not.toContain("**Sync now**");
    expect(read(`${phone}ui/MoreScreen.kt`)).toContain('ListRow("Send work"');
    expect(read(`${phone}ui/syncstatus/SyncDetails.kt`)).toContain(
      'else "Send now"',
    );
    for (const name of [
      "route-sales",
      "store-visits-and-orders",
      "field-app-guide",
      "add-customers",
      "set-app-mode",
    ]) {
      expect(guide(name)).toContain("More > Send work");
      expect(guide(name)).toContain("Send now");
    }
    expect(guide("issues-guide")).toContain("The office records the issue");
  });

  it("does not make Wave 1 wait for a plan, a required closing reading or SAP posting", () => {
    expect(guide("route-sales")).toContain(
      "Wave 1 visits do not need a coverage plan",
    );
    expect(guide("route-sales")).toContain(
      "A missing closing reading can be left blank",
    );
    expect(guide("van-day-and-settlement")).toContain(
      "no SAP posting step to wait for",
    );
    expect(guide("activities-and-routines")).toContain(
      "not a requirement to start Wave 1",
    );
  });

  it("publishes exactly twenty stable PDFs, each with a rebuildable source and valid PDF ending", () => {
    expect(GUIDE_FILES).toHaveLength(20);
    const sources = readdirSync(new URL("docs/guides/site/md/", root)).filter(
      (name) => name.endsWith(".md"),
    );
    expect(
      new Set(
        sources.map(
          (name) => `/docs/sunpride-${name.replace(/\.md$/, ".pdf")}`,
        ),
      ),
    ).toEqual(new Set(GUIDE_FILES));
    for (const href of GUIDE_FILES) {
      const pdf = readFileSync(new URL(`apps/web/public${href}`, root));
      expect(pdf.subarray(0, 5).toString(), href).toBe("%PDF-");
      expect(pdf.subarray(-1024).toString(), href).toContain("%%EOF");
    }
  });

  it("all guide-to-guide menu paths use titles actually offered on Guides", () => {
    for (const group of GUIDE_GROUPS) {
      const offered = new Set(group.guides.map((g) => g.title));
      for (const href of GUIDE_FILES) {
        const source = guide(href.split("sunpride-")[1]!.replace(/\.pdf$/, ""));
        for (const [, title] of source.matchAll(
          new RegExp(`\\*\\*Guides > ${group.title} > ([^*]+)\\*\\*`, "g"),
        ))
          expect(offered.has(title!), `${href}: ${title}`).toBe(true);
      }
    }
  });
});
