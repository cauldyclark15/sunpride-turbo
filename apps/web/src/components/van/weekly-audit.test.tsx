/* eslint-disable turbo/no-undeclared-env-vars -- Optional local evidence output, not application configuration. */
import { readFileSync, writeFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import {
  VarianceFacts,
  SignaturePad,
  WeeklyAudit,
  type WeekAudit,
} from "./weekly-audit";
import { useApi } from "../../lib/api";
vi.mock("../../lib/api", () => ({ useApi: vi.fn(), mutate: vi.fn() }));
const sign = {
  strokes: [
    [
      [100, 200],
      [2000, 5000],
      [5000, 1500],
      [9000, 7000],
    ],
  ],
};
const sample: WeekAudit = {
  weekId: "sample-week",
  locked: true,
  status: "Approved",
  canLock: true,
  contentHash: "sample-hash",
  basis: null,
  check: { id: "sample-check", signature: sign },
  remittances: [],
  remittancesTruncated: false,
  amendments: [],
  facts: {
    seller: "SAMPLE seller",
    weekStart: "2026-12-14",
    cashMinor: "7000",
    checker: "SAMPLE checker",
    manager: "SAMPLE manager",
    salesmanSignature: sign,
    checkerSignature: sign,
    managerSignature: sign,
    lines: [
      {
        productId: "p",
        name: "SAMPLE weekly stock",
        code: "SAMPLE",
        uom: "PC",
        quantityScale: "1",
        loadedBase: 100,
        soldBase: 70,
        returnedBase: 30,
        remainingBase: 0,
        varianceBase: 0,
        salesmanBase: 31,
        checkerBase: 30,
        reason: "One extra in salesman count",
        unsoldBase: 25,
        damagedBase: 3,
        expiredBase: 2,
        customerReturnsBase: 4,
        empties: 6,
      },
    ],
  },
};
it("shows independent counts, server variance, signatures and immutable state without editable cells", () => {
  const html = renderToStaticMarkup(<VarianceFacts audit={sample} />);
  for (const text of [
    "Salesman",
    "Checker",
    "Warehouse manager",
    "Signed record",
    "Locked",
    "Approved",
    "Remaining",
    "Variance",
    "Print variance",
  ])
    expect(html).toContain(text);
  expect(html).not.toContain("SAP pending");
  expect(html.match(/<polyline/g)).toHaveLength(3);
  expect(html).not.toContain("<input");
  expect(html).not.toContain("contenteditable");
  expect(html).toContain("31");
  expect(html).toContain("30");
  const confirmed = renderToStaticMarkup(
    <VarianceFacts
      audit={{
        ...sample,
        facts: {
          ...sample.facts!,
          checkerSignature: {
            confirmedBy: "sample-checker",
            name: "SAMPLE checker",
            at: 1,
          },
        },
      }}
    />,
  );
  expect(confirmed).toContain("Confirmed by SAMPLE checker");
  expect(confirmed.match(/<polyline/g)).toHaveLength(2);
});
it("keeps the signed cash details visible after locking, not later remittance choices", () => {
  const html = renderToStaticMarkup(
    <VarianceFacts
      audit={{
        ...sample,
        remittances: [
          {
            id: "later",
            amountMinor: "9999",
            channel: "gcash",
            reference: "LATER-REFERENCE",
          },
        ],
        facts: {
          ...sample.facts!,
          remittances: [
            {
              id: "signed",
              amount_minor: "7000",
              channel: "other",
              channel_other: "SAMPLE centre",
              reference_number: "SIGNED-REFERENCE",
            },
          ],
        },
      }}
    />,
  );
  expect(html).toContain("Signed cash remittances");
  expect(html).toContain("Cash collected · ₱70.00");
  expect(html).toContain("SAMPLE centre");
  expect(html).toContain("SIGNED-REFERENCE");
  expect(html).not.toContain("LATER-REFERENCE");
  expect(html).not.toContain("<input");
});
it("does not invent remittance details for a retained signed report", () => {
  const html = renderToStaticMarkup(<VarianceFacts audit={sample} />);
  expect(html).toContain("Remittance details not recorded");
  expect(html).not.toContain("No cash remittances linked");
});
it("leaves missing count and signature unknown", () => {
  const f = {
    ...sample.facts!,
    salesmanSignature: undefined,
    checkerSignature: undefined,
    managerSignature: undefined,
  };
  const html = renderToStaticMarkup(
    <VarianceFacts
      audit={{
        ...sample,
        facts: f,
        check: null,
        locked: false,
        status: "Awaiting checker",
      }}
    />,
  );
  expect(html.match(/Not signed/g)).toHaveLength(3);
  expect(html).not.toContain("Signed record");
});
it("offers a touch signature box with an explicit clear", () => {
  const html = renderToStaticMarkup(<SignaturePad onChange={() => {}} />);
  expect(html).toContain("Sign here");
  expect(html).toContain("touch-none");
  expect(html).toContain("Clear signature");
});
it("retires signature and remittance selection when week, checker count or lock changes", () => {
  const renderKey = (weekId: string, checkId: string, locked: boolean) => {
    vi.mocked(useApi).mockReturnValue({
      data: { ...sample, check: { id: checkId, signature: sign }, locked },
      error: undefined,
      status: "success",
      isLoading: false,
      isFetching: false,
      refetch: async () => {},
    });
    return WeeklyAudit({ weekId }).key;
  };
  const original = renderKey("week-a", "check-a", false);
  expect(renderKey("week-a", "check-a", false)).toBe(original);
  expect(renderKey("week-b", "check-a", false)).not.toBe(original);
  expect(renderKey("week-a", "check-b", false)).not.toBe(original);
  expect(renderKey("week-a", "check-a", true)).not.toBe(original);
});
it("renders the exact API proof response when requested, never a substitute", () => {
  if (!process.env.SP_AUDIT_PROOF_DIR) return;
  const dir = process.env.SP_AUDIT_PROOF_DIR;
  const actual = JSON.parse(
    readFileSync(dir + "/audit.json", "utf8"),
  ) as WeekAudit;
  expect(actual.locked).toBe(true);
  const html = renderToStaticMarkup(<VarianceFacts audit={actual} />);
  expect(html).toContain(actual.facts!.seller);
  expect(html).toContain("Approved");
  writeFileSync(
    dir + "/web-audit.html",
    `<!doctype html><html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Weekly audit · sample proof</title><style>body{font:14px system-ui;margin:28px;color:#222}table{border-collapse:collapse;width:100%;min-width:1000px}td,th{padding:12px;border-bottom:1px solid #ddd;text-align:right}td:first-child,th:first-child{text-align:left;min-width:176px}svg{width:210px;height:100px}h3{font-size:26px;font-weight:600}.flex{display:flex;flex-wrap:wrap;gap:32px}.justify-between{justify-content:space-between}.overflow-x-auto{overflow-x:auto}small{display:block;color:#666}p{line-height:1.5}a,button{display:inline-block;padding:10px;border:1px solid #ddd;border-radius:10px;color:inherit}details{margin:16px 0}.grid{display:grid;gap:16px}</style>${html}</html>`,
  );
});
