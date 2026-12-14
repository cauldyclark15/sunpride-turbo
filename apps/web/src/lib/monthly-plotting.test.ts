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
  it("keeps each unchanged stop's activity snapshot and identity when importing a new sequence", () => {
    const previous = importPlotting(
      "Store Code,Visit Date,Sequence\n001,2027-01-01,1\n001,2027-01-16,1",
      context,
    );
    previous[0] = {
      ...previous[0]!,
      slotKey: "saved-before-monthly-plotting",
      storeWork: {
        routineId: "retired-routine",
        routineName: "Agreed follow-up",
        routineActivityIds: ["collection"],
        activityIds: ["stock"],
        activities: [
          { activityId: "collection", name: "Agreed collection name" },
          { activityId: "stock", name: "Count stock" },
        ],
      },
    };
    const before = structuredClone(previous);
    const imported = importPlotting(
      "Store Code,Visit Date,Sequence\n001,2027-01-16,3\n001,2027-01-01,2",
      context,
      previous,
    );
    expect(imported[0]).toMatchObject({
      slotKey: previous[0].slotKey,
      sequence: 2,
      storeWork: previous[0].storeWork,
    });
    expect(imported[1]?.sequence).toBe(3);
    expect(imported[1]?.storeWork).toBeUndefined();
    expect(previous).toEqual(before);
  });
  it("never transfers a checklist to a different date or store during import", () => {
    const previous = addPlottedVisit(context, [], "one", "2027-01-01");
    previous[0]!.storeWork = {
      activities: [{ activityId: "collection", name: "Collection" }],
    };
    const imported = importPlotting(
      "Store Code,Visit Date,Sequence\n001,2027-01-02,1\n001,2027-01-17,1",
      context,
      previous,
    );
    expect(imported.every((s) => s.storeWork === undefined)).toBe(true);
    const other = {
      ...context,
      outlets: [{ ...context.outlets[0]!, outletId: "other" }],
    };
    expect(
      importPlotting(
        "Store Code,Visit Date,Sequence\n001,2027-01-01,1\n001,2027-01-16,1",
        other,
        previous,
      ).every((s) => s.storeWork === undefined),
    ).toBe(true);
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
  it("SP-0327 accepts two visits in each week and rejects a matching monthly total clustered in one period", () => {
    const weekly: PlottingContext = {
      ...context,
      outlets: [
        {
          ...context.outlets[0]!,
          required: 10,
          intervalDays: null,
          cadence: "weekly",
          visitsPerPeriod: 2,
          periods: [1, 8, 15, 22, 29].map((day) => ({
            from: `2027-01-${String(day).padStart(2, "0")}`,
            to: `2027-01-${String(Math.min(day + 6, 31)).padStart(2, "0")}`,
            required: 2,
          })),
        },
      ],
    };
    let slots: SlotInput[] = [];
    for (const day of [1, 2, 8, 9, 15, 16, 22, 23, 29, 30])
      slots = addPlottedVisit(
        weekly,
        slots,
        "one",
        `2027-01-${String(day).padStart(2, "0")}`,
      );
    expect(plottingProblems(weekly, slots, true)).toEqual([]);
    const misplaced = slots.map((s, i) => ({
      ...s,
      serviceDate: `2027-01-${String(i + 1).padStart(2, "0")}`,
    }));
    expect(plottingProblems(weekly, misplaced, true).join()).toContain(
      "2027-01-01 to 2027-01-07",
    );
    expect(() =>
      addPlottedVisit(weekly, slots.slice(0, 2), "one", "2027-01-03"),
    ).toThrow("2 required visits");
    expect(plottingProblems(weekly, slots.slice(1), true).join()).toContain(
      "required visits",
    );
    const csv =
      "Store Code,Visit Date,Sequence\n" +
      slots.map((s) => `001,${s.serviceDate},1`).join("\n");
    expect(importPlotting(csv, weekly)).toHaveLength(10);
    const revision = {
      ...weekly,
      editableFrom: "2027-01-08",
      retainedSlots: slots.slice(0, 2),
    };
    expect(plottingProblems(revision, slots.slice(2), true)).toEqual([]);
  });
  it("SP-0342 completes a partial-month count and CSV without requiring elapsed days or weakening spacing", () => {
    const partial: PlottingContext = {
      ...context,
      dateFrom: "2027-01-14",
      editableFrom: "2027-01-14",
      outlets: [{ ...context.outlets[0]!, required: 3, intervalDays: 6 }],
    };
    let slots: SlotInput[] = [];
    for (const day of [14, 20, 26])
      slots = addPlottedVisit(partial, slots, "one", `2027-01-${day}`);
    expect(plottingProblems(partial, slots, true)).toEqual([]);
    expect(plottingProblems(partial, slots.slice(1), true).join()).toContain(
      "1 required visits",
    );
    expect(() =>
      addPlottedVisit(partial, slots.slice(0, 1), "one", "2027-01-19"),
    ).toThrow("6 days");
    expect(() => addPlottedVisit(partial, [], "one", "2027-01-13")).toThrow();
    expect(() => addPlottedVisit(partial, slots, "one", "2027-01-31")).toThrow(
      "no more than 3",
    );
    const csv =
      "Store Code,Visit Date,Sequence\n" +
      slots.map((s) => `001,${s.serviceDate},1`).join("\n");
    expect(importPlotting(csv, partial)).toEqual(slots);
    const revision = {
      ...partial,
      editableFrom: "2027-01-21",
      retainedSlots: slots.slice(0, 2),
    };
    expect(plottingProblems(revision, slots.slice(2), true)).toEqual([]);
    const weekly = {
      ...partial,
      outlets: [
        {
          ...partial.outlets[0]!,
          intervalDays: null,
          periods: [14, 21, 28].map((day) => ({
            from: `2027-01-${day}`,
            to: `2027-01-${Math.min(day + 6, 31)}`,
            required: 1,
          })),
        },
      ],
    };
    const weeklySlots = [14, 21, 28].reduce(
      (rows, day) => addPlottedVisit(weekly, rows, "one", `2027-01-${day}`),
      [] as SlotInput[],
    );
    expect(plottingProblems(weekly, weeklySlots, true)).toEqual([]);
    expect(plottingProblems(weekly, slots, true).join()).toContain(
      "2027-01-14 to 2027-01-20",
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
