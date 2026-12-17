import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({
  usePathname: () => "/decide",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
import { analyticsFixture, fixtureNow } from "../fixtures";
import { DecideView, ExceptionDetail } from "./decide";

const now = fixtureNow(Date.parse("2026-10-19T12:00:00+08:00"));
const data = () =>
  analyticsFixture("exceptions", { from: "2026-10-01", to: "2026-10-19" }, now);

describe("Decide follow-up presentation", () => {
  it("labels follow-ups separately from the menu's waiting approvals and moves prose into the open view", () => {
    const d = data();
    const out = renderToStaticMarkup(
      <DecideView data={d} kind={null} severity={null} />,
    );
    expect(out).toContain("Separate from waiting approvals");
    expect(out).toContain("Follow-up list");
    expect(out.match(/data-compact-queue-row/g)).toHaveLength(d.items.length);
    expect(out).not.toContain(d.items[0]!.detail.replaceAll("'", "&#x27;"));
    const detail = renderToStaticMarkup(
      <ExceptionDetail item={d.items[0]!} now={now} link={(h) => h} />,
    );
    expect(detail).toContain(d.items[0]!.detail.replaceAll("'", "&#x27;"));
    expect(detail).toContain("Owner");
    expect(detail).toContain("href=");
  });

  it("retains all filter and continuation controls", () => {
    const d = data();
    d.next = "next-page";
    const out = renderToStaticMarkup(
      <DecideView
        data={d}
        kind="order_approval"
        severity="high"
        onMore={() => {}}
        onFirst={() => {}}
      />,
    );
    expect(out).toContain('aria-label="Kind"');
    expect(out).toContain('aria-label="Urgency"');
    expect(out).toContain("Next items");
    expect(out).toContain("Back to first");
  });

  it("handles a filtered empty list without claiming there are no waiting approvals", () => {
    const d = data();
    d.items = [];
    const out = renderToStaticMarkup(
      <DecideView data={d} kind="order_approval" severity={null} />,
    );
    expect(out).toContain("Nothing matches these filters");
    expect(out).not.toContain("Nothing waiting");
  });
});
