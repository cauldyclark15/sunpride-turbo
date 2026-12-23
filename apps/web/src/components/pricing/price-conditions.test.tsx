import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import {
  PriceConditions,
  PriceCheckResult,
  type PriceTrace,
} from "./price-conditions";
import { CustomerPriceList } from "../customers/customer-price-list";
import { creditExposureLines } from "../orders/model";
import { ConditionUploadRows } from "./condition-file-upload";
import { useApi } from "../../lib/api";
import { ApiError, errorFromResponse } from "../../lib/api/errors";

const state = vi.hoisted(() => ({
  canEdit: true,
  loading: false,
  pageError: undefined as ApiError | undefined,
}));
vi.mock("../../lib/api", () => ({
  useLive: vi.fn(),
  apiFetch: vi.fn(),
  mutate: vi.fn(),
  useApi: vi.fn((key: unknown[] | null) => ({
    error: key?.[1] === "conditions" ? state.pageError : undefined,
    refetch: vi.fn(),
    data:
      !key || (key[1] === "conditions" && state.loading)
        ? undefined
        : key[1] === "conditions"
          ? {
              canEdit: state.canEdit,
              rows: [
                {
                  id: "sample-condition",
                  productId: "sample-material",
                  productName: "SAMPLE SP-0317 material",
                  productCode: "SAMPLE",
                  uom: "PC",
                  combination: "general",
                  salesOrgCode: "1000",
                  distributionChannelCode: "10",
                  vatBasis: "exclusive",
                  unitPriceCentavos: 1250,
                  source: "sample",
                  effectiveFrom: 1791475200000,
                  effectiveTo: null,
                },
              ],
              next: null,
              config: {
                label: "Sunpride's pricing rules",
                order: ["customer", "price_list", "general", "plant"],
                vatProcedures: { "1": "exclusive", "2": "inclusive" },
                procedureNames: {
                  "1": "Standard Exclusive Tax",
                  "2": "Standard Inclusive Tax",
                },
                vat: { rateBasisPoints: 1200, rule: "sample" },
              },
              combinations: {
                customer: "Sales Org./Dist. Channel/Customer/Material",
                price_list: "Sales Org./Dist. Channel/Pricelist/Material",
                general: "Sales Org./Dist. Channel/Material",
                plant: "Sales Org./Dist. Channel/Plant/Material",
              },
            }
          : key[1] === "reference"
            ? { lists: {} }
            : key[1] === "customer-list"
              ? { priceListCode: "SAMPLE-LIST", canEdit: state.canEdit }
              : key[1] === "vat-exempt"
                ? {
                    rows: [
                      {
                        id: "sample-exempt",
                        code: "SAMPLE-EXEMPT",
                        name: "SAMPLE SP-0317 exempt material",
                      },
                    ],
                    next: null,
                    canEdit: state.canEdit,
                  }
                : { rows: [], next: null },
  })),
}));
beforeEach(() => {
  vi.clearAllMocks();
  state.canEdit = true;
  state.loading = false;
  state.pageError = undefined;
});
const activeQueries = () =>
  vi.mocked(useApi).mock.calls.flatMap(([key]) => (key ? [key] : []));
it.each([false, true])(
  "explains national-office-only access once and does not load price tools after a scope refusal, loading=%s (SP-0413)",
  (loading) => {
    state.loading = loading;
    state.pageError = errorFromResponse(403, {
      error: {
        code: "out_of_scope",
        message: "Price conditions are maintained at national office scope",
        retryable: false,
      },
    });
    // The store can retain a prior successful page beside a new refusal.
    const html = renderToStaticMarkup(createElement(PriceConditions));
    expect(html).toContain("Price conditions are kept by the national office.");
    expect(html).toContain(
      "Ask the national office to check or change a price.",
    );
    expect(html).toContain('href="/pricing"');
    expect(html).toContain("Back to Price lists");
    expect(html.match(/role="alert"/g)).toHaveLength(1);
    for (const hidden of [
      "Could not finish",
      "Check a price",
      "Maintained prices",
      "VAT-exempt materials",
      "Find customer",
      "Find material",
      "Add price condition",
      "Upload price conditions",
      "SAMPLE SP-0317 material",
      "Try again",
      "out_of_scope",
    ])
      expect(html).not.toContain(hidden);
    expect(activeQueries()).toEqual([["pricing", "conditions", "table"]]);
  },
);
it("waits for access before loading pickers, VAT exemptions or the checker (SP-0413)", () => {
  state.loading = true;
  const html = renderToStaticMarkup(createElement(PriceConditions));
  expect(html).toContain("Loading price conditions…");
  expect(html).not.toContain("Check a price");
  expect(html).not.toContain("national office");
  expect(activeQueries()).toEqual([["pricing", "conditions", "table"]]);
});
it("keeps connection failures distinct from national-office access and offers a retry (SP-0413)", () => {
  state.loading = true;
  state.pageError = new ApiError({
    code: "network_error",
    message: "Could not reach the server",
    retryable: true,
  });
  const html = renderToStaticMarkup(createElement(PriceConditions));
  expect(html).toContain("No connection. Check your signal, then try again.");
  expect(html).toContain("Try again");
  expect(html).not.toContain("national office");
  expect(html).not.toContain("Check a price");
  expect(activeQueries()).toEqual([["pricing", "conditions", "table"]]);
});
it("states Sunpride's confirmed rules without any provisional notice, with sample source, filters and price checker", () => {
  const html = renderToStaticMarkup(createElement(PriceConditions));
  expect(
    html.replace(/<[^>]+>/g, "").replace(/Default order/g, ""),
  ).not.toMatch(/awaiting|default|provisional|unconfirmed/i);
  expect(html).toContain("The first available price wins");
  expect(html.indexOf("/Customer/Material")).toBeLessThan(
    html.indexOf("/Pricelist/Material"),
  );
  expect(html.indexOf("Channel/Material")).toBeLessThan(
    html.indexOf("/Plant/Material"),
  );
  for (const label of [
    "Standard Exclusive Tax = VAT exclusive",
    "Standard Inclusive Tax = VAT inclusive",
    "price list assigned to the customer",
    "delivering plant",
    "add 12% VAT unless the material is VAT exempt",
    "Before VAT",
    "Sample data",
    "Filters",
    "Sales organization",
    "Channel",
    "Upload price conditions",
    "Download price conditions template",
    "Download example rows",
    "Upload checked prices",
    "Check file",
    "Price in pesos",
    "Add price condition",
    "Edit",
    "Check a price",
    "VAT-exempt materials",
    "SAMPLE SP-0317 exempt material",
    "Mark VAT exempt",
    "Remove VAT exempt",
  ])
    expect(html).toContain(label);
});
it("keeps maintained prices, VAT-exempt materials and the checker read-only when the office authority refuses editing", () => {
  state.canEdit = false;
  const html = renderToStaticMarkup(createElement(PriceConditions));
  expect(html).toContain("SAMPLE SP-0317 material");
  expect(html).toContain("SAMPLE SP-0317 exempt material");
  expect(html).toContain("Check a price");
  expect(html).not.toContain("Upload price conditions");
  expect(html).not.toContain("Upload checked prices");
  expect(html).not.toContain("Add price condition");
  expect(html).not.toContain("Replace / end-date");
  expect(html).not.toContain("Mark VAT exempt");
  expect(html).not.toContain("Remove VAT exempt");
});
it("shows every checked row and correction without claiming a preview is saved (SP-0351)", () => {
  const rows = Array.from({ length: 8 }, (_, i) => ({
    rowNumber: i + 2,
    materialCode: `SAMPLE-${i}`,
    status: i === 6 ? "fix" : "ready",
    message: i === 6 ? "Choose an active material" : "Ready to upload",
  }));
  const html = renderToStaticMarkup(
    createElement(ConditionUploadRows, {
      report: { ok: false, total: 8, imported: 0, fileErrors: [], rows },
    }),
  );
  expect(html).toContain("Nothing was uploaded");
  expect(html).toContain("Please fix");
  expect(html).toContain("Choose an active material");
  for (const row of rows) expect(html).toContain(row.materialCode);
  const ready = renderToStaticMarkup(
    createElement(ConditionUploadRows, {
      report: {
        ok: true,
        total: 8,
        imported: 0,
        fileErrors: [],
        rows: rows.map((r) => ({ ...r, status: "ready" })),
      },
    }),
  );
  expect(ready).toContain("8 rows checked");
  expect(ready).toContain("nothing has been saved yet");
  const saved = renderToStaticMarkup(
    createElement(ConditionUploadRows, {
      report: { ok: true, total: 8, imported: 8, fileErrors: [], rows },
    }),
  );
  expect(saved).toContain("8 prices uploaded");
});
const attempts: PriceTrace["attempts"] = [
  {
    combination: "customer",
    label: "Customer",
    matched: false,
    reason: "No active price",
    unitPriceCentavos: null,
  },
  {
    combination: "price_list",
    label: "Pricelist",
    matched: false,
    reason: "Customer has no price-list assignment",
    unitPriceCentavos: null,
  },
  {
    combination: "general",
    label: "Material",
    matched: true,
    reason: "Applied",
    unitPriceCentavos: 1250,
  },
  {
    combination: "plant",
    label: "Plant",
    matched: false,
    reason: "A higher level matched first",
    unitPriceCentavos: 1500,
  },
];
it("explains every level and the exclusive amount with 12% VAT and the gross selling price", () => {
  const trace: PriceTrace = {
    reason: null,
    vatBasis: "exclusive",
    pricingProcedure: { code: "1", name: "Standard Exclusive Tax" },
    applied: {
      unitPriceCentavos: 1400,
      source: "hierarchy_sample",
      sourceLabel: "Sample · Material price · ₱12.50 before VAT + 12% VAT",
      vatBasis: "exclusive",
      grossKnown: true,
      vatExempt: false,
      sourceUnitPriceCentavos: 1250,
      unitVatCentavos: 150,
      taxBasisPoints: 1200,
    },
    attempts,
  };
  const html = renderToStaticMarkup(createElement(PriceCheckResult, { trace }));
  for (const text of [
    "Standard Exclusive Tax",
    "Price before VAT",
    "₱12.50",
    "VAT 12%",
    "₱1.50",
    "Selling price",
    "₱14.00",
    "no price-list assignment",
    "higher level matched first",
  ])
    expect(html).toContain(text);
  expect(html).not.toContain("No VAT rate or tax amount is calculated");
});
it("shows no VAT amount or rate for a VAT-exempt material", () => {
  const trace: PriceTrace = {
    reason: null,
    vatBasis: "exclusive",
    applied: {
      unitPriceCentavos: 1250,
      source: "hierarchy_sample",
      sourceLabel: "Sample · Material price · before VAT, VAT exempt",
      vatBasis: "exclusive",
      grossKnown: true,
      vatExempt: true,
      sourceUnitPriceCentavos: 1250,
      unitVatCentavos: 0,
      taxBasisPoints: 0,
    },
    attempts,
  };
  const html = renderToStaticMarkup(createElement(PriceCheckResult, { trace }));
  expect(html).toContain("VAT (VAT exempt)");
  expect(html).toContain("None");
  expect(html).not.toContain("VAT 12%");
  expect(html).not.toContain("₱1.50");
});
it("customer assignment is optional and editable only with the returned national authority", () => {
  const html = renderToStaticMarkup(
    createElement(CustomerPriceList, { outletId: "sample-customer" }),
  );
  expect(html).toContain("No price-list assignment");
  expect(html).toContain("Save price list");
  expect(html).not.toMatch(/awaiting|default|provisional/i);
  state.canEdit = false;
  const read = renderToStaticMarkup(
    createElement(CustomerPriceList, { outletId: "sample-customer" }),
  );
  expect(read).toContain("SAMPLE-LIST");
  expect(read).not.toContain("Save price list");
});
it("orders saved before VAT was added never add their subtotal to a known gross credit exposure", () => {
  const text = creditExposureLines({
    status: "draft",
    totalCentavos: 1250,
    pricing: { requiresVatCalculation: true },
    credit: { limit: 10000, exposure: 0 },
  }).join(" · ");
  expect(text).toContain("Gross amount unknown");
  expect(text).not.toContain("including this order");
});
