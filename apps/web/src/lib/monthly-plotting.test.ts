import { describe, expect, it } from "vitest";
import type { PlottingContext, SlotInput } from "../components/coverage-model";
import {
  addPlottedVisit,
  adoptPlotting,
  importPlotting,
  nextPlanningMonth,
  plottingProblems,
  resequence,
} from "./monthly-plotting";
const context: PlottingContext = {
  assigneeProfileId: "sample",
  assigneeName: "SAMPLE salesperson",
  distributionChannel: "SAMPLE",
  territories: [],
  dateFrom: "2027-01-01",
  dateTo: "2027-01-31",
  outlets: [
    {
      outletId: "one",
      outletCode: "001",
      outletName: "SAMPLE Store",
      territoryId: "t",
      required: 2,
      intervalDays: 15,
      cadence: "biweekly",
      expectedDurationMinutes: 30,
      requiredObjectives: [],
    },
  ],
};
describe("monthly MCP plotting", () => {
  it("defaults to the succeeding Manila month including December rollover", () => {
    expect(nextPlanningMonth(new Date("2026-12-31T16:01:00Z"))).toBe("2027-02");
    expect(nextPlanningMonth(new Date("2026-12-09T00:00:00Z"))).toBe("2027-01");
  });
  it("click and drop use the same required count and spacing rules, and removal restores remaining visits", () => {
    const first = addPlottedVisit(context, [], "one", "2027-01-01");
    expect(() => addPlottedVisit(context, first, "one", "2027-01-08")).toThrow(
      "15 days",
    );
    const complete = addPlottedVisit(context, first, "one", "2027-01-16");
    expect(plottingProblems(context, complete, true)).toEqual([]);
    expect(() =>
      addPlottedVisit(context, complete, "one", "2027-01-31"),
    ).toThrow("no more than 2");
    expect(
      plottingProblems(context, complete.slice(0, 1), true).join(),
    ).toContain("1 required visits");
    expect(() => addPlottedVisit(context, first, "one", "2027-01-01")).toThrow(
      "once per day",
    );
  });
  it("rejects partial, over-frequency, duplicate, foreign and malformed imports without producing a replacement", () => {
    const header = "Store Code,Visit Date,Sequence\n";
    const good = importPlotting(
      header + "001,2027-01-01,1\n001,2027-01-16,1",
      context,
    );
    expect(good.map((s) => s.serviceDate)).toEqual([
      "2027-01-01",
      "2027-01-16",
    ]);
    for (const rows of [
      "001,2027-01-01,1",
      "001,2027-01-01,1\n001,2027-01-08,1",
      "001,2027-01-01,1\n001,2027-01-01,2",
      "OTHER,2027-01-01,1",
      "001,2027-02-01,1",
      "001,2027-01-01,1.5",
    ])
      expect(() => importPlotting(header + rows, context)).toThrow();
    expect(() =>
      importPlotting(
        "Visit Date,Store Code,Sequence\n2027-01-01,001,1",
        context,
      ),
    ).toThrow("original order");
  });
  it("retains day order when importing and changing the arranged cards", () => {
    const two = {
      ...context,
      outlets: [
        ...context.outlets,
        { ...context.outlets[0]!, outletId: "two", outletCode: "002" },
      ],
    };
    let slots = addPlottedVisit(two, [], "one", "2027-01-01");
    slots = addPlottedVisit(two, slots, "two", "2027-01-01");
    const ordered = resequence(slots, "2027-01-01", slots[1]!.slotKey, -1);
    expect(ordered.find((s) => s.outletId === "two")!.sequence).toBe(1);
    expect(ordered.find((s) => s.outletId === "one")!.sequence).toBe(2);
  });
  it("adopts previous month into the new month and revalidates cadence and assignment", () => {
    const slots = importPlotting(
      "Store Code,Visit Date,Sequence\n001,2027-01-01,1\n001,2027-01-16,1",
      context,
    );
    const feb = { ...context, dateFrom: "2027-02-01", dateTo: "2027-02-28" };
    expect(adoptPlotting(feb, slots).map((s) => s.serviceDate)).toEqual([
      "2027-02-01",
      "2027-02-16",
    ]);
    expect(() =>
      adoptPlotting(feb, [{ ...slots[0]!, serviceDate: "2027-01-31" }]),
    ).toThrow("does not exist");
    expect(() => adoptPlotting({ ...feb, outlets: [] }, slots)).toThrow(
      "no longer assigned",
    );
    expect(() =>
      adoptPlotting(feb, [
        slots[0]!,
        { ...slots[1]!, serviceDate: "2027-01-08" },
      ]),
    ).toThrow("15 days");
  });
  it("includes immutable earlier-month visits in revision counts and refuses editing them", () => {
    const first = addPlottedVisit(context, [], "one", "2027-01-01");
    const revision = {
      ...context,
      editableFrom: "2027-01-15",
      retainedSlots: first,
    };
    const suffix = addPlottedVisit(revision, [], "one", "2027-01-16");
    expect(plottingProblems(revision, suffix, true)).toEqual([]);
    expect(() =>
      addPlottedVisit(revision, suffix, "one", "2027-01-31"),
    ).toThrow("no more than 2");
    expect(() => addPlottedVisit(revision, [], "one", "2027-01-02")).toThrow(
      "can only change visits",
    );
  });
  it("requires separately maintained cadence and an unambiguous daily sequence", () => {
    const one = addPlottedVisit(context, [], "one", "2027-01-01");
    expect(
      plottingProblems(
        { ...context, outlets: [{ ...context.outlets[0]!, required: null }] },
        one,
        true,
      ).join(),
    ).toContain("office setup");
    expect(
      plottingProblems(context, [
        ...one,
        { ...one[0]!, outletId: "foreign" } as SlotInput,
      ]).join(),
    ).toContain("different positive sequence");
  });
});
