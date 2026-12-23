import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  GUIDE_FILES,
  GUIDE_GROUPS,
  absoluteGuideUrl,
  downloadName,
} from "../../config/guides";
import { canAccessWebModule, APP_ROLES } from "../../lib/module-access";
import { getWebNavigation, primaryIdFor } from "../../config/navigation";
import { GuidesLink, GuidesPage, copyGuideLink } from "./guides-page";

const publicDir = fileURLToPath(new URL("../../../public", import.meta.url));
const sourceDir = new URL(
  "../../../../../docs/guides/site/md/",
  import.meta.url,
);
const guideSource = (name: string) =>
  readFileSync(new URL(`${name}.md`, sourceDir), "utf8");
const escapedText = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("'", "&#x27;")
    .replaceAll('"', "&quot;");

describe("Guides page (SP-0201)", () => {
  const html = renderToStaticMarkup(createElement(GuidesPage));

  it("has the three audience groups in order", () => {
    expect(GUIDE_GROUPS.map((g) => g.title)).toEqual([
      "For salesmen",
      "For managers",
      "For the office",
    ]);
    let at = -1;
    for (const group of GUIDE_GROUPS) {
      const next = html.indexOf(`>${group.title}</h2>`);
      expect(next).toBeGreaterThan(at);
      at = next;
    }
  });

  it("renders every item with title, line, Open in a new tab, Download and copy link", () => {
    for (const group of GUIDE_GROUPS) {
      expect(group.guides.length).toBeGreaterThan(0);
      for (const guide of group.guides) {
        expect(html).toContain(escapedText(guide.title));
        expect(html).toContain(escapedText(guide.line));
        expect(html).toContain(
          `href="${guide.href}" target="_blank" rel="noopener"`,
        );
        expect(html).toContain(
          `href="${guide.href}" download="${downloadName(guide.href)}"`,
        );
        expect(html).toContain(`data-testid="copy-${guide.id}"`);
      }
    }
    const items = GUIDE_GROUPS.reduce((n, g) => n + g.guides.length, 0);
    expect(html.match(/>Open<\/a>/g)).toHaveLength(items);
    expect(html.match(/>Download<\/a>/g)).toHaveLength(items);
  });

  it("lists the how-tos the issue asks for", () => {
    const titles = GUIDE_GROUPS.flatMap((g) => g.guides.map((x) => x.title));
    for (const want of [
      "Install Field app",
      "Update Field app",
      "Reset password",
      "Phone modes",
      "Add customers",
    ])
      expect(titles).toContain(want);
  });

  it("lists Territories and routes under For the office with its stable PDF link (SP-0212)", () => {
    const office = GUIDE_GROUPS.find((group) => group.id === "office");
    expect(
      office?.guides.find((guide) => guide.id === "territories-and-routes"),
    ).toEqual({
      id: "territories-and-routes",
      title: "Territories & routes",
      line: "Set up coverage, routes and salesperson changes.",
      href: "/docs/sunpride-territories-and-routes.pdf",
    });
    expect(
      GUIDE_GROUPS.filter((group) => group.id !== "office").flatMap((group) =>
        group.guides.filter((guide) => guide.id === "territories-and-routes"),
      ),
    ).toEqual([]);
    const officeHtml = html.slice(html.indexOf('id="office"'));
    expect(officeHtml).toContain(
      'href="/docs/sunpride-territories-and-routes.pdf" target="_blank" rel="noopener"',
    );
    expect(officeHtml).toContain(
      'download="sunpride-territories-and-routes.pdf"',
    );
    expect(officeHtml).toContain('data-testid="copy-territories-and-routes"');
  });

  it("lists the screenshot products and prices guide for the office (SP-0351)", () => {
    const guide = GUIDE_GROUPS.find((g) => g.id === "office")?.guides.find(
      (g) => g.id === "products-and-prices",
    );
    expect(guide?.href).toBe("/docs/sunpride-products-and-prices.pdf");
    expect(guide?.title).toBe("Products & prices");
    const src = readFileSync(
      new URL(
        "../../../../../docs/guides/site/md/products-and-prices.md",
        import.meta.url,
      ),
      "utf8",
    );
    for (const path of [
      "Imports > Products",
      "Imports > Prices",
      "Prices > Price conditions",
      "Check a price",
    ])
      expect(src).toContain(path);
    expect(src.match(/!\[/g)).toHaveLength(4);
    for (const name of ["products", "lists", "conditions", "check"])
      expect(
        existsSync(
          new URL(
            `../../../../../docs/guides/site/img/w-products-prices-${name}.png`,
            import.meta.url,
          ),
        ),
      ).toBe(true);
  });

  it.each([
    {
      group: "salesmen",
      id: "monthly-coverage-plan",
      title: "Monthly plans",
      terms: [
        "Work > Coverage plans > My plan",
        "Covered month",
        "Distribution Channel",
        "Add plan",
        "Plot assigned stores",
        "Add selected store",
        "each dated store card",
        "Required",
        "Scheduled",
        "Remaining",
        "Adopt previous month",
        "Apply weekly routine",
        "Download plotting template",
        "Store Code",
        "Visit Date",
        "Sequence",
        "Import plotting CSV",
        "Save dated slots",
        "Submit for approval",
        "Assignment period",
        "Save assignment",
        "before the month begins",
      ],
      images: 2,
    },
    {
      group: "managers",
      id: "approve-coverage-plan",
      title: "Approve plans",
      terms: [
        "Work > Coverage plans > Plans",
        "Submitted",
        "Review",
        "Visit frequency check",
        "Required",
        "Planned",
        "Short by",
        "Return reason",
        "Return plan",
        "Approve",
        "Daily routes from this approved plan",
        "start date",
        "sync",
        "Field visits",
        "Truck selling",
        "does not wait for this plan",
      ],
      images: 4,
    },
  ])(
    "publishes the illustrated $id guide for $group (SP-0358)",
    ({ group, id, title, terms, images }) => {
      const guides = GUIDE_GROUPS.find((g) => g.id === group)?.guides;
      expect(guides?.filter((g) => g.id === id)).toEqual([
        expect.objectContaining({ title, href: `/docs/sunpride-${id}.pdf` }),
      ]);
      expect(
        GUIDE_GROUPS.filter((g) => g.id !== group).flatMap((g) =>
          g.guides.filter((guide) => guide.id === id),
        ),
      ).toEqual([]);
      const srcUrl = new URL(
        `../../../../../docs/guides/site/md/${id}.md`,
        import.meta.url,
      );
      const src = readFileSync(srcUrl, "utf8");
      expect(src).toMatch(/(?:16|23) December 2026/);
      expect(src).toContain("made-up SAMPLE data");
      expect(src).toContain("Business Processes walkthrough");
      expect(src).toContain("14–31 December");
      for (const term of terms) expect(src, term).toContain(term);
      const shots = [...src.matchAll(/!\[[^\]]+\]\(([^\s)]+)/g)];
      expect(shots).toHaveLength(images);
      for (const [, path] of shots) {
        const png = readFileSync(new URL(path!, srcUrl));
        expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
      }
    },
  );

  it.each([
    {
      id: "store-visits-and-orders",
      title: "Visits & orders",
      steps: [
        "Start day",
        "Location sharing on",
        "Start visit",
        "checklist",
        "Must-stock availability",
        "Present",
        "Absent",
        "Suggested order",
        "Add order",
        "Save draft",
        "Review order",
        "Send order",
        "End call",
        "Confirm end",
        "End day",
        "More > Remit cash",
        "Reference number",
        "Take photo",
        "Save remittance",
      ],
      pictures: 11,
    },
    {
      id: "route-sales",
      title: "Route sales",
      steps: [
        "Loaded stock",
        "Actual",
        "Confirm",
        "Start day",
        "Opening cash",
        "Odometer · km",
        "No meter",
        "Stock",
        "Start visit",
        "Sell",
        "Checkout",
        "Complete",
        "Show receipt",
        "Print receipt",
        "Did it print?",
        "REPRINT",
        "Next store",
        "Return",
        "Save return",
        "Batch",
        "Store contact",
        "Count cash",
        "Count stock",
        "Counted",
        "Sellable",
        "Damaged",
        "I checked",
        "Day ended",
        "End day",
        "Send now",
        "Saved work",
      ],
      pictures: 5,
    },
  ])(
    "publishes the illustrated $title walkthrough for salesmen (SP-0359)",
    ({ id, title, steps, pictures }) => {
      const salesmen = GUIDE_GROUPS.find((group) => group.id === "salesmen");
      expect(salesmen?.guides.filter((guide) => guide.id === id)).toEqual([
        expect.objectContaining({
          id,
          title,
          href: `/docs/sunpride-${id}.pdf`,
        }),
      ]);
      expect(
        GUIDE_GROUPS.filter((group) => group.id !== "salesmen").flatMap(
          (group) => group.guides.filter((guide) => guide.id === id),
        ),
      ).toEqual([]);
      const salesmenHtml = html.slice(
        html.indexOf('id="salesmen"'),
        html.indexOf('id="managers"'),
      );
      expect(salesmenHtml).toContain(
        `href="/docs/sunpride-${id}.pdf" target="_blank" rel="noopener"`,
      );
      expect(salesmenHtml).toContain(`download="sunpride-${id}.pdf"`);
      expect(salesmenHtml).toContain(`data-testid="copy-${id}"`);

      const sourceUrl = new URL(
        `../../../../../docs/guides/site/md/${id}.md`,
        import.meta.url,
      );
      const source = readFileSync(sourceUrl, "utf8");
      expect(source).toMatch(/(?:16|23) December 2026/);
      expect(source).toContain("SAMPLE data in a separate test copy");
      expect(source).toContain(
        id === "route-sales"
          ? "SAMPLE data in a separate test copy"
          : "Business Processes walkthrough",
      );
      expect(source.toLowerCase()).toContain("never uninstall or clear data");
      for (const step of steps) expect(source, step).toContain(step);
      const numbers = [...source.matchAll(/^(\d+)\. /gm)].map((match) =>
        Number(match[1]),
      );
      expect(numbers).toEqual(
        Array.from({ length: numbers.length }, (_, index) => index + 1),
      );
      const images = [
        ...source.matchAll(/!\[[^\]]+\]\((\.\.\/img\/[^\s)]+\.png) "tall"\)/g),
      ];
      expect(images).toHaveLength(pictures);
      for (const [, image] of images) {
        // Only the supplied walkthrough pictures; exclude its misleading zero-total/review examples.
        expect(image).toMatch(
          /\/(?:g415-[a-z-]+|\d{2}-(?:salesman-day|preselling|route-sales)-[a-z0-9-]+)\.png$/,
        );
        expect(image).not.toMatch(/\/(48|49|76)-/);
        expect(readFileSync(new URL(image!, sourceUrl)).subarray(0, 8)).toEqual(
          Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        );
      }
    },
  );

  it("keeps order sending before ending the call and distinguishes saving from office receipt (SP-0359)", () => {
    const source = readFileSync(
      new URL(
        "../../../../../docs/guides/site/md/store-visits-and-orders.md",
        import.meta.url,
      ),
      "utf8",
    );
    const action = (label: string) => source.indexOf(`Tap **${label}**`);
    expect(action("Save draft")).toBeGreaterThan(0);
    expect(action("Review order")).toBeGreaterThan(action("Save draft"));
    expect(action("Send order")).toBeGreaterThan(action("Review order"));
    expect(action("End call")).toBeGreaterThan(action("Send order"));
    expect(source).toContain("A sent order cannot be edited");
    expect(source).toContain(
      "saving is not Finance confirmation or a money transfer",
    );
    const route = readFileSync(
      new URL(
        "../../../../../docs/guides/site/md/route-sales.md",
        import.meta.url,
      ),
      "utf8",
    );
    expect(route).toContain(
      "Record what is on the van, not what was requested",
    );
    expect(route).toContain(
      "closing on the phone is not the same as those checks being finished",
    );
    expect(route).toContain("A preview does not print paper");
  });

  it("publishes the new walkthrough guides in the correct audience (SP-0360)", () => {
    for (const [audience, id, title] of [
      ["office", "activities-and-routines", "Activities & routines"],
      ["office", "approve-orders", "Approve orders"],
      ["office", "van-day-and-settlement", "Vans & cash"],
      ["managers", "manager-dashboards", "Dashboards & reports"],
    ]) {
      const groups = GUIDE_GROUPS.filter((group) =>
        group.guides.some((guide) => guide.id === id),
      );
      expect(groups.map((group) => group.id)).toEqual([audience]);
      expect(groups[0]?.guides.find((guide) => guide.id === id)).toMatchObject({
        title,
        href: `/docs/sunpride-${id}.pdf`,
      });
    }
  });

  it("covers the office and manager workflow steps, not just their names (SP-0360)", () => {
    const topics: Record<string, string[]> = {
      "activities-and-routines": [
        "Setup > Field work > Activities and routines",
        "Add activity",
        "Save activity",
        "Add routine",
        "Save routine",
        "Edit routine",
        "distribution channels",
        "Setup > Field work > Non-visit activities",
        "Add non-visit activity",
        "Existing plans keep",
      ],
      "approve-orders": [
        "Work > Orders",
        "Waiting for my approval",
        "Apply filters",
        "History",
        "Retry after setup",
        "Request financial review",
        "Decision",
        "Reason",
        "Save decision",
        "cannot approve it themselves",
        "not invoiced sales",
      ],
      "van-day-and-settlement": [
        "Operations > Van day > Board",
        "Van day > Roster",
        "Add roster line",
        "Van day > Suggested loads",
        "Save changes",
        "Approve load",
        "Approve reload request",
        "Dispatch governed FEFO batches",
        "Confirm exact dispatched quantities received",
        "Decision note",
        "Confirm physical receipt",
        "Confirm cash received",
        "Hand-in reference",
        "Print settlement",
        "Sign off",
        "Return for correction",
        "Prepare correction for a second reviewer",
        "Weekly truck stock",
        "POS trips included in this week",
        "Actually loaded",
        "Saturday count",
      ],
      "manager-dashboards": [
        "Today",
        "Sales & targets",
        "Coverage & people",
        "Vans & cash",
        "Live map",
        "Reports",
        "Work > Activity reports",
        "Team submissions",
        "Print / Save PDF",
        "Show report",
        "Export CSV",
        "Decide",
        "Stale",
        "not zero",
      ],
      "field-app-guide": [
        "Save as draft",
        "signal drops",
        "address choices",
        "Submit for approval",
        "More > Account",
        "name, email and role",
        "More > Switch mode",
        "Truck selling",
        "Confirm",
        "End day",
        "Send now",
      ],
      "manager-guide": [
        "Customers > Prospects",
        "Drafts",
        "Work > Coverage plans",
        "Review",
        "Visit frequency check",
        "sample rows are already Active or Approved",
        "visit shortfalls still need correction",
        "Return reason",
        "Return plan",
        "mid-month",
        "Decide",
        "Guides > For managers > Dashboards & reports",
      ],
    };
    for (const [name, required] of Object.entries(topics)) {
      const source = guideSource(name);
      expect(source).toMatch(/(?:16|23) December 2026/);
      expect(source).toContain("sample data");
      for (const topic of required)
        expect(source, `${name}: ${topic}`).toContain(topic);
      const images = [...source.matchAll(/!\[[^\]]+\]\(([^\s)]+)/g)];
      expect(images.length, name).toBeGreaterThan(0);
      for (const [, path] of images) {
        const image = readFileSync(new URL(path!, sourceDir));
        expect(image.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
        expect(image.readUInt32BE(16)).toBeGreaterThan(100);
        expect(image.readUInt32BE(20)).toBeGreaterThan(100);
        expect(path).not.toMatch(/process-(48|49|76)-/);
      }
    }
  });

  it("replaces tester-only installation and keeps Play updates on Play (SP-0360)", () => {
    for (const name of ["install-field-app", "update-field-app"]) {
      const source = guideSource(name);
      expect(source).toMatch(/(?:16|23) December 2026/);
      expect(source).toContain(
        "https://play.google.com/store/apps/details?id=com.sunpride.field.beta",
      );
      expect(source).not.toMatch(
        /apps\/internaltest|Accept invite|unreviewed|only works with a Gmail|drive\.google\.com/,
      );
      expect(source).toMatch(
        /not replace it with a (download from Drive|Drive download)/,
      );
    }
    const install = GUIDE_GROUPS[0]?.guides.find(
      (guide) => guide.id === "install-field-app",
    );
    expect(install?.line).toContain("Google Play");
    expect(guideSource("field-app-guide")).not.toContain("**Save customer**");
    expect(guideSource("manager-guide")).not.toContain("**New customers**");
  });

  it("every file exists in public/ as a real PDF with a stable, URL-friendly name", () => {
    expect(GUIDE_FILES.length).toBeGreaterThan(5);
    for (const href of GUIDE_FILES) {
      expect(href).toMatch(/^\/docs\/[a-z0-9-]+\.pdf$/);
      const file = `${publicDir}${href}`;
      expect(existsSync(file), file).toBe(true);
      expect(readFileSync(file).subarray(0, 5).toString()).toBe("%PDF-");
    }
  });

  it("copy link copies the absolute address on the current site", async () => {
    const writeText = vi.fn(async () => undefined);
    const copied = await copyGuideLink(
      "/docs/sunpride-add-customers.pdf",
      "https://sunpride.cauldnclark.com",
      { writeText },
    );
    expect(copied).toBe(
      "https://sunpride.cauldnclark.com/docs/sunpride-add-customers.pdf",
    );
    expect(writeText).toHaveBeenCalledWith(copied);
    expect(
      absoluteGuideUrl("http://localhost:5181", "/docs/sunpride-x.pdf"),
    ).toBe("http://localhost:5181/docs/sunpride-x.pdf");
    await expect(
      copyGuideLink("/docs/a.pdf", "http://x", undefined),
    ).rejects.toThrow("Copy is not available");
    // No Clipboard API (or it refuses): the text-box fallback gets the same absolute address.
    const fallback = vi.fn(() => true);
    const refused = {
      writeText: vi.fn(async () => {
        throw new Error("NotAllowedError");
      }),
    };
    await expect(
      copyGuideLink(
        "/docs/b.pdf",
        "https://sunpride.cauldnclark.com",
        refused,
        fallback,
      ),
    ).resolves.toBe("https://sunpride.cauldnclark.com/docs/b.pdf");
    expect(fallback).toHaveBeenCalledWith(
      "https://sunpride.cauldnclark.com/docs/b.pdf",
    );
  });

  it("is in the sidebar for every signed-in role, and GuidesLink points at it", () => {
    for (const role of APP_ROLES) {
      expect(canAccessWebModule("guides", role)).toBe(true);
      const items = getWebNavigation("/guides", (slug) =>
        canAccessWebModule(slug, role),
      ).navGroups.flatMap((g) => g.items);
      expect(items.find((i) => i.id === "guides")?.href).toBe("/guides");
    }
    expect(primaryIdFor("/guides")).toBe("guides");
    expect(renderToStaticMarkup(createElement(GuidesLink, {}))).toContain(
      'href="/guides"',
    );
  });

  it("the stale static guide site is gone", () => {
    expect(existsSync(`${publicDir}/guides`)).toBe(false);
  });
});
