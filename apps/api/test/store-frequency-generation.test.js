import { expect, test } from "bun:test";
import { schedulePjp } from "../src/domains/coverage/pjp-schedule.js";

const template = {
  effective_from: "2030-02-01T00:00:00+08:00",
  effective_to: "2030-03-01T00:00:00+08:00",
  anchor_date: "2030-02-01",
  org_unit_id: "sample",
  capacity_minutes: 480,
  travel_minutes: 10,
  selling_weekdays: [0, 1, 2, 3, 4, 5, 6],
  stops: [{ outletId: "store", weekday: 1, phaseWeek: 0 }],
};
const outlet = {
  id: "store",
  classification: "A",
  name: "SAMPLE Store",
  route_id: "route",
  territory_id: "territory",
};
const policies = [
  {
    id: "sample",
    org_unit_id: "sample",
    class_key: "A",
    interval_weeks: 4,
    service_minutes: 30,
    objectives: ["SAMPLE shelf check"],
    effective_from: "2029-01-01",
  },
];

test("SP-0327 journey generation uses each store's period/count, not its old single-visit class cadence", () => {
  for (const [
    period,
    expected,
    size,
  ] of /** @type {[string, number[], number][]} */ ([
    ["weekly", [4, 8], 7],
    ["biweekly", [2, 4], 14],
    ["monthly", [1, 2], 28],
  ]))
    for (const visits of [1, 2]) {
      const result = schedulePjp(
        template,
        [
          {
            ...outlet,
            visit_frequency_period: period,
            visit_frequency_count: visits,
          },
        ],
        policies,
        "2030-02",
      );
      expect(result.slots).toHaveLength(expected[visits - 1]);
      expect(new Set(result.slots.map((s) => s.serviceDate)).size).toBe(
        result.slots.length,
      );
      for (let start = 1; start <= 28; start += size)
        expect(
          result.slots.filter(
            (s) =>
              Number(s.serviceDate.slice(-2)) >= start &&
              Number(s.serviceDate.slice(-2)) < start + size,
          ),
        ).toHaveLength(visits);
      expect(
        result.slots.every(
          (s) =>
            s.expectedDurationMinutes === 30 &&
            s.requiredObjectives[0] === "SAMPLE shelf check",
        ),
      ).toBe(true);
      expect(result.outlets[0].customLocalDates).toHaveLength(
        expected[visits - 1],
      );
    }
});

test("SP-0327 generation refuses insufficient selling days instead of understating the requirement", () => {
  expect(() =>
    schedulePjp(
      { ...template, selling_weekdays: [1] },
      [
        {
          ...outlet,
          visit_frequency_period: "weekly",
          visit_frequency_count: 2,
        },
      ],
      policies,
      "2030-02",
    ),
  ).toThrow("2 selling days");
});
