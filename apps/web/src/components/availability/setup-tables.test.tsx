import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RetailSetup } from "./types";

const state = vi.hoisted(() => ({
  search: "",
  data: null as RetailSetup | null,
}));
const fetcher = vi.hoisted(() => vi.fn());
vi.mock("../../lib/api", () => ({
  apiFetch: fetcher,
  mutate: vi.fn(),
  useLive: vi.fn(),
  useApi: (key: unknown[]) => ({
    data: key?.[1] === "setup" ? state.data : null,
    refetch: vi.fn(),
  }),
}));
vi.mock("../list-page/table-location", () => ({
  useTableLocation: () => new URLSearchParams(state.search),
  setTableLocation: vi.fn(),
}));
import { AvailabilityEditor } from "./editor";
import {
  releaseColumns,
  launchColumns,
  readPreviewRows,
  type Preview,
} from "./setup-tables";
import { sortTableRows } from "../list-page/table-model";

beforeEach(() => {
  fetcher.mockReset();
  state.search = "";
  state.data = {
    rows: Array.from({ length: 56 }, (_, n) => ({
      id: "list-" + n,
      kind: n % 2 ? "msl" : "launch",
      policy_key: "SAMPLE-" + n,
      label: "SAMPLE list " + n,
      version: n + 1,
      status: n % 2 ? "draft" : "published",
      sample: true,
      effective_from: "2026-12-23T04:00:00Z",
      source_ref: "SAMPLE Trade Marketing",
      payload: { lines: [], channel: "SAMPLE channel" },
    })),
    products: Array.from({ length: 56 }, (_, n) => ({
      id: "product-" + n,
      code: "SAMPLE-P" + n,
      name: "SAMPLE product " + n,
    })),
    outlets: Array.from({ length: 56 }, (_, n) => ({
      id: "store-" + n,
      code: "SAMPLE-S" + n,
      name: "SAMPLE store " + n,
      channel: "SAMPLE channel",
      subchannel: null,
      classification: "SAMPLE A",
      enrolment_status: "approved",
      territoryId: "territory",
    })),
    territories: [
      { id: "territory", code: "SAMPLE-T", name: "SAMPLE territory" },
    ],
  };
});
const html = () =>
  renderToStaticMarkup(createElement(AvailabilityEditor)).replaceAll(
    "<!-- -->",
    "",
  );
describe("SP-0422 Trade Marketing shared tables", () => {
  it("uses independent shared tables for products, stores, weights and published lists without nested forms", () => {
    const view = html();
    for (const id of [
      "marketing-products",
      "marketing-stores",
      "marketing-weights",
      "marketing-lists",
    ])
      expect(view).toContain(`data-table-id="${id}"`);
    expect(view.match(/role="search"/g)).toHaveLength(4);
    expect(view.match(/<form\b/g)).toHaveLength(1);
    expect(view).toContain("56 products");
    expect(view).toContain("56 stores");
    expect(view).toContain("56 lists");
    expect(view).toContain("SAMPLE territory");
    expect(view).toContain("Include SAMPLE product 0");
    expect(view).toContain("Next step");
    expect(view).toContain("View launch");
  });
  it("retains independent URL search, filters and pagination and shows separate facts", () => {
    state.search =
      "marketing-products.page=2&marketing-stores.q=SAMPLE+store+55&marketing-lists.status=Draft";
    const view = html();
    expect(view).toContain("51–56 of 56 products");
    expect(view).toContain("1 store");
    expect(view).toContain("28 lists");
    expect(view).toContain("Remove Status: Draft");
    expect(view).toContain("SAMPLE product 55");
    for (const label of [
      "Code",
      "Policy",
      "Version",
      "Channel",
      "Approved by",
      "Starts",
      "Ends",
      "Data label",
    ])
      expect(view).toContain(label);
  });
  it("sorts quantities and versions as numbers and keeps unknown first-order dates out of a false zero", () => {
    const rows = state.data!.rows;
    const sorted = sortTableRows(rows, releaseColumns, {
      key: "version",
      direction: "desc",
    });
    expect(sorted[0]!.version).toBe(56);
    const first = launchColumns.find((c) => c.key === "first")!;
    expect(
      first.text!({
        outletId: "store",
        name: "SAMPLE",
        firstOrderDate: null,
        repeatPurchase: false,
        orders: 0,
      }),
    ).toBe("Not recorded");
  });
  it("reauthorizes preview files and refuses changed publication facts", async () => {
    const preview: Preview = {
      releaseId: "list",
      kind: "focus",
      hash: "sample-hash",
      rows: [
        {
          outletId: "store",
          code: "SAMPLE",
          name: "SAMPLE store",
          label: "SAMPLE focus",
          lines: 2,
        },
      ],
    };
    fetcher.mockResolvedValueOnce(preview);
    const signal = new AbortController().signal;
    expect(await readPreviewRows(preview, ["store"], signal)).toEqual(
      preview.rows,
    );
    expect(fetcher).toHaveBeenLastCalledWith(
      "/api/v1/availability/releases/preview",
      {
        method: "POST",
        body: { releaseId: "list", outletIds: ["store"] },
        signal,
      },
    );
    fetcher.mockResolvedValueOnce({ ...preview, hash: "changed" });
    await expect(readPreviewRows(preview, ["store"], signal)).rejects.toThrow(
      "preview changed",
    );
    fetcher.mockRejectedValueOnce(new Error("No access"));
    await expect(readPreviewRows(preview, ["store"], signal)).rejects.toThrow(
      "No access",
    );
  });
});
