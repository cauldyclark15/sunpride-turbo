import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { stage } from "./model";

/** SP-0426: a status without its own word read "Needs review", so that filter never matched it. */
describe("order status words", () => {
  it("names every stored order status, and only review shows as Needs review", () => {
    const sql = readFileSync(
      join(
        __dirname,
        "../../../../../packages/db/migrations/0109_pricing_orders.sql",
      ),
      "utf8",
    );
    const list = sql.match(/status in \(('draft', 'submitted'[^)]*)\)/)![1]!;
    const statuses = [...list.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!);
    expect(statuses).toContain("returned");
    expect(statuses.filter((s) => stage(s) === "Needs review")).toEqual([
      "review_required",
    ]);
  });
});
