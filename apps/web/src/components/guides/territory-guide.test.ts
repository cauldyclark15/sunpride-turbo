import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

const root = new URL("../../../../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");
const source = read("docs/guides/site/md/territories-and-routes.md");
const territory = read("apps/web/src/components/territory-admin.tsx");
const route = read("apps/web/src/components/route-admin.tsx");

describe("Territories and routes guide matches current setup (SP-0212)", () => {
  it("distinguishes required territory choices from optional route notes", () => {
    expect(source).toContain(
      "For **territories**, choose **Reason (required)**",
    );
    expect(source).toContain(
      "For **routes**, **Reason (optional)** may be blank",
    );
    expect(source).toContain("Setup > Territory reasons");
    expect(territory).toContain("<TerritoryReasonField />");
    expect(
      read("apps/web/src/components/territory-reasons-admin.tsx"),
    ).toContain('<select name="reason" required');
    expect(route).toContain('<FormField label="Reason (optional)">');
    expect(read("apps/api/src/domains/org/index.js")).toContain(
      "b.reason = await selectedTerritoryReason(c, b.reason)",
    );
  });

  it("finds territories by name or reference, with the reference in the list (SP-0422)", () => {
    expect(source).toContain("The list shows it under **Code**");
    expect(source).not.toContain("by name, not by reference");
    expect(territory).toContain('setupColumn("code", "Code", (r) => r.code)');
  });

  it("documents the maintained Distribution Channel selector and optional create salesperson", () => {
    expect(source).toContain("Choose **Distribution Channel** from the list");
    expect(source).toContain("**Select channel (optional)**");
    expect(source).toContain("**Assign Salesperson**");
    const field = read("apps/web/src/components/territory-channel-field.tsx");
    expect(field).toContain('<FormField label="Distribution Channel">');
    expect(field).toContain('name="channel"');
    expect(field).toContain("lists.distribution_channel");
    expect(territory).toContain("<TerritoryCreateSalespersonField");
  });

  it("checks the already selected removal name, with territory-only replacement", () => {
    expect(source).toContain("there is no **Assignment** list");
    expect(source).toContain("**New salesperson (optional)**");
    expect(source).toContain("**No new salesperson**");
    expect(source).toContain(
      "Removal and an optional replacement are saved together",
    );
    for (const form of [territory, route]) {
      expect(form).toContain("Remove salesperson: {removal.name}");
      expect(form).not.toContain('<FormField label="Assignment">');
    }
    expect(territory).toContain('optional={action === "end"}');
    expect(route).not.toContain("replacementProfileId");
  });

  it("keeps today's dates, the branch-limited territory list and actual coverage-plan boundary", () => {
    expect(source).toContain("**today or later**");
    expect(source).toContain(
      "lists only active people in the owning branch and the units under it",
    );
    expect(source).not.toContain("even from another branch");
    expect(read("apps/api/src/domains/org/readers.js")).toContain(
      "const eligibleUnits = territoryOwner",
    );
    expect(source).toContain(
      "This does not freeze every route or salesperson change",
    );
    const command = read("apps/api/src/domains/org/commands.js");
    expect(command).toContain(
      "export async function assertUnlocked(_c, _outlets, _routes, _from) {}",
    );
    expect(command).toContain("export async function assertPlansKept");
    expect(read("apps/web/src/lib/manila-date.ts")).toContain(
      "return todayOrFutureManilaDateToUtcMs(value)",
    );
  });

  it("opens details by name and the edit form by Edit, as the lists do", () => {
    expect(source).toContain("click its **name** in the list");
    expect(source).toContain("click **Edit** at the far right of its row");
    expect(source).not.toMatch(
      /> Edit > |with \*\*Edit\*\*|\*\*Edit\*\*, then \*\*Add/,
    );
    for (const form of [territory, route]) {
      // Row click only shows the details; the row's Edit button opens the form.
      expect(form).toMatch(
        /onRow=\{\(r\) => \{\s*setSelected\(r\._id\);\s*setAction\(null\);/,
      );
      expect(form).toMatch(/setSelected\(r\._id\);\s*setAction\("edit"\);/);
      expect(form).toContain('assign: "Add salesperson"');
    }
    for (const label of [
      "Edit territory",
      "Remove territory",
      "Edit route",
      "Remove route",
    ]) {
      expect(source).toContain(`**${label}**`);
      expect(territory + route).toContain(`"${label}"`);
    }
  });

  it("retains all requested setup topics and continuous steps with current pictures", () => {
    for (const term of [
      "Owning branch",
      "Ownership history",
      "Weekday template (Monday=1)",
      "7 = Sunday",
      "Cycle days (optional, 1–366)",
      "Primary owner",
      "Move to another territory",
      "Remove route",
      "Remove territory",
      "Common messages",
    ])
      expect(source).toContain(term);
    const steps = [...source.matchAll(/^(\d+)\. /gm)].map((m) => Number(m[1]));
    expect(steps).toEqual(Array.from({ length: 43 }, (_, i) => i + 1));
    const images = [...source.matchAll(/!\[[^\]]+\]\(([^\s)]+)/g)];
    expect(images).toHaveLength(15);
    for (const [, image] of images) {
      const bytes = readFileSync(new URL(`docs/guides/site/md/${image}`, root));
      expect(bytes.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    }
  });

  it("checks every published source for the same retired setup instructions", () => {
    const files = readdirSync(new URL("docs/guides/site/md/", root)).filter(
      (name) => name.endsWith(".md"),
    );
    expect(files).toHaveLength(20);
    for (const file of files) {
      const text = read(`docs/guides/site/md/${file}`);
      expect(text, file).not.toMatch(
        /generated reference in the list|wording agreed by your office|choose the person under.*Assignment|Person outside owner hierarchy|An approved coverage plan can protect a route/i,
      );
    }
  });
});
