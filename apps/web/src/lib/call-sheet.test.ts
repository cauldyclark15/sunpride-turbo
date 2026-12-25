import { describe, expect, it } from "vitest";
import { manilaMonth, monthLabel, weekRange } from "./call-sheet";

describe("call sheet helpers", () => {
  it("names the Manila month and its four week columns", () => {
    expect(manilaMonth(Date.parse("2026-09-30T16:30:00Z"))).toBe("2026-10");
    expect(manilaMonth(Date.parse("2026-09-30T15:59:00Z"))).toBe("2026-09");
    expect(monthLabel("2026-09")).toBe("September 2026");
    expect([1, 2, 3, 4].map((week) => weekRange("2026-02", week))).toEqual([
      "1–7",
      "8–14",
      "15–21",
      "22–28",
    ]);
    expect(weekRange("2026-10", 4)).toBe("22–31");
  });
});
