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

const state = vi.hoisted(() => ({ canEdit: true }));
vi.mock("../../lib/api", () => ({
  useLive: vi.fn(),
  apiFetch: vi.fn(),
  mutate: vi.fn(),
  useApi: (key: unknown[] | null) => ({
    data: !key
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
              label: "Default, awaiting Sunpride confirmation",
              order: ["customer", "price_list", "general", "plant"],
              vatProcedures: { "1": "exclusive", "2": "inclusive" },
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
            : { rows: [], next: null },
  }),
}));
beforeEach(() => {
  state.canEdit = true;
});
it("shows the supplied order, configurable default mapping, sample source, filters and price checker", () => {
  const html = renderToStaticMarkup(createElement(PriceConditions));
  expect(html).toContain("Default, awaiting Sunpride confirmation");
  expect(html.indexOf("/Customer/Material")).toBeLessThan(
    html.indexOf("/Pricelist/Material"),
  );
  expect(html.indexOf("Channel/Material")).toBeLessThan(
    html.indexOf("/Plant/Material"),
  );
  for (const label of [
    "1 = VAT exclusive",
    "2 = VAT inclusive",
    "before VAT",
    "Sample data",
    "Active on date",
    "Sales organization",
    "Distribution channel code",
    "Add price condition",
    "Replace / end-date",
    "Check a price",
  ])
    expect(html).toContain(label);
});
it("keeps maintained prices and the checker read-only when the office authority refuses editing", () => {
  state.canEdit = false;
  const html = renderToStaticMarkup(createElement(PriceConditions));
  expect(html).toContain("SAMPLE SP-0317 material");
  expect(html).toContain("Check a price");
  expect(html).not.toContain("Add price condition");
  expect(html).not.toContain("Replace / end-date");
});
it("explains every level and the exclusive amount without inventing a rate", () => {
  const trace: PriceTrace = {
    reason: null,
    vatBasis: "exclusive",
    applied: {
      unitPriceCentavos: 1250,
      source: "hierarchy_sample",
      sourceLabel: "Sample · Material price · before VAT",
    },
    attempts: [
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
    ],
  };
  const html = renderToStaticMarkup(createElement(PriceCheckResult, { trace }));
  for (const text of [
    "before VAT",
    "₱12.50",
    "no price-list assignment",
    "higher level matched first",
    "No VAT rate or tax amount is calculated",
  ])
    expect(html).toContain(text);
  expect(html).not.toContain("12%");
});
it("customer assignment is optional and editable only with the returned national authority", () => {
  const html = renderToStaticMarkup(
    createElement(CustomerPriceList, { outletId: "sample-customer" }),
  );
  expect(html).toContain("No price-list assignment");
  expect(html).toContain("Save price list");
  expect(html).toContain("awaiting Sunpride confirmation");
  state.canEdit = false;
  const read = renderToStaticMarkup(
    createElement(CustomerPriceList, { outletId: "sample-customer" }),
  );
  expect(read).toContain("SAMPLE-LIST");
  expect(read).not.toContain("Save price list");
});
it("never adds before-VAT subtotals to a known gross credit exposure", () => {
  const text = creditExposureLines({
    status: "draft",
    totalCentavos: 1250,
    pricing: { requiresVatCalculation: true },
    credit: { limit: 10000, exposure: 0 },
  }).join(" · ");
  expect(text).toContain("Gross amount unknown");
  expect(text).not.toContain("including this order");
});
