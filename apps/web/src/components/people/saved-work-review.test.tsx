import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect, vi } from "vitest";
vi.mock("../../lib/api", async (original) => ({
  ...(await original<typeof import("../../lib/api")>()),
  useApi: () => ({ data: { rows: [], nextCursor: null }, refetch: vi.fn() }),
}));
import {
  SavedWorkDecision,
  SavedWorkReviewTable,
  InlineEvidence,
  type SavedWorkReview,
} from "./saved-work-review";
const sample: SavedWorkReview = {
  id: "sample",
  salesman: "SAMPLE Ana",
  phone: "SAMPLE H10",
  store: "SAMPLE corner store",
  what: "Sale",
  phoneTime: Date.UTC(2026, 11, 22, 10),
  receivedAt: Date.UTC(2026, 11, 23, 9),
  status: "pending",
  decidedBy: null,
  decidedAt: null,
  reason: null,
  timing: "Time needs review",
  evidence: [{ label: "Photo", state: "missing" }],
  values: {},
};
const html = (element: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(element).replace(/<!-- -->/g, "");
describe("SP-0419 saved phone work review", () => {
  it("previews nested and serialized saved signatures and inline pictures without rendering invalid coordinates", () => {
    const out = html(
      createElement(InlineEvidence, {
        values: {
          customerAcknowledgement: {
            name: "SAMPLE customer",
            strokes: [
              [
                [100, 100],
                [200, 300],
              ],
            ],
          },
          driverSignature: JSON.stringify({
            name: "SAMPLE driver",
            strokes: [
              [
                [300, 300],
                [400, 500],
                ["<script>", 0],
              ],
            ],
          }),
          proof: { photo: { base64: "SAMPLE" } },
          photoJpegBase64: "SAMPLE-FLAT-PHOTO",
        },
      }),
    );
    expect(out).toContain("SAMPLE customer");
    expect(out).toContain("SAMPLE driver");
    expect(out.match(/aria-label="Saved signature"/g)).toHaveLength(2);
    expect(out).toContain('points="300,300 400,500 ');
    expect(out.match(/alt="Picture saved with this work"/g)).toHaveLength(2);
    expect(out).not.toContain("script");
  });
  it("uses the shared table to show who, phone, store, saved work, phone time, arrival and result", () => {
    const out = html(
      createElement(SavedWorkReviewTable, { rows: [sample], open: vi.fn() }),
    );
    for (const text of [
      "SAMPLE Ana",
      "SAMPLE H10",
      "SAMPLE corner store",
      "Sale",
      "Phone&#x27;s own time",
      "Arrived at the office",
      "Waiting for review",
      "Review saved work",
    ])
      expect(out).toContain(text);
  });
  it("offers explicit Approve and Reject, explains no access restoration and keeps optional photo choices with the ordinary checks", () => {
    const out = html(
      createElement(SavedWorkDecision, { row: sample, refresh: vi.fn() }),
    );
    expect(out).toContain(">Approve<");
    expect(out).toContain(">Reject<");
    expect(out).toContain("usual sales, stock and cash checks");
    expect(out).toContain("does not turn the phone or person back on");
    expect(out).not.toContain("disabled");
  });
  it("shows the final decision with who, when and the rejection reason instead of active decision buttons", () => {
    const out = html(
      createElement(SavedWorkDecision, {
        row: {
          ...sample,
          status: "rejected",
          decidedBy: "SAMPLE office admin",
          decidedAt: Date.UTC(2026, 11, 23, 10),
          reason: "Saved after access ended",
        },
        refresh: vi.fn(),
      }),
    );
    for (const text of [
      "Rejected",
      "SAMPLE office admin",
      "2026",
      "Saved after access ended",
    ])
      expect(out).toContain(text);
    expect(out).not.toContain(">Approve<");
    expect(out).not.toContain(">Reject<");
  });
});
