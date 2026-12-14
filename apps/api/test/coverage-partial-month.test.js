import { expect, test } from "bun:test";
import { requirement, beforeMonth } from "../src/domains/coverage/plotting.js";
import { DAY, localDate, monthBounds } from "../src/domains/coverage/model.js";

const month = "2026-12";
const from = localDate("2026-12-14");

test("SP-0342 legacy weekly counts use only covered days and keep feasible minimum spacing", () => {
  expect(requirement({ visit_frequency_days: 7 }, month, from)).toMatchObject({
    required: 3,
    intervalDays: 7,
  });
  const six = { visit_frequency_days: 6 };
  expect(requirement(six, month).required).toBe(6);
  expect(requirement(six, month, from)).toMatchObject({
    required: 3,
    intervalDays: 6,
  });
  expect(requirement({ visit_frequency_days: 14 }, month, from).required).toBe(
    2,
  );
  expect(requirement({ visit_frequency_days: 30 }, month, from).required).toBe(
    1,
  );
  expect(requirement({}, month, from).required).toBeNull();
  expect(
    requirement({ visit_frequency_per_month: 4 }, month, from).required,
  ).toBe(3);
});

test("SP-0342 explicit periods begin at the covered start, not in elapsed weeks", () => {
  const weekly = { visit_frequency_period: "weekly", visit_frequency_count: 1 };
  expect(requirement(weekly, month, from).periods).toEqual([
    { from: "2026-12-14", to: "2026-12-20", required: 1 },
    { from: "2026-12-21", to: "2026-12-27", required: 1 },
    { from: "2026-12-28", to: "2026-12-31", required: 1 },
  ]);
  expect(
    requirement({ ...weekly, visit_frequency_count: 2 }, month, from).required,
  ).toBe(6);
  expect(
    requirement({ ...weekly, visit_frequency_period: "biweekly" }, month, from)
      .required,
  ).toBe(2);
  expect(
    requirement(
      {
        ...weekly,
        visit_frequency_period: "monthly",
        visit_frequency_count: 4,
      },
      month,
      from,
    ).required,
  ).toBe(3);
  expect(requirement(weekly, month).required).toBe(5);
  expect(
    requirement(
      { visit_frequency_per_month: 2, visit_frequency_days: 15 },
      "2027-02",
      localDate("2027-02-14"),
    ).required,
  ).toBe(1);
});

test("SP-0342 last-day and shortened-period requirements fit 28/29/30/31-day months", () => {
  for (const m of ["2027-02", "2028-02", "2027-04", "2027-01"]) {
    const bounds = monthBounds(m);
    for (let start = bounds.from; start < bounds.to; start += DAY) {
      for (const interval of [1, 6, 7, 14, 30]) {
        const r = requirement({ visit_frequency_days: interval }, m, start);
        expect(r.required).toBeGreaterThan(0);
        expect(start + (Number(r.required) - 1) * interval * DAY).toBeLessThan(
          bounds.to,
        );
      }
    }
    for (const period of ["weekly", "biweekly", "monthly"])
      expect(
        requirement(
          { visit_frequency_period: period, visit_frequency_count: 2 },
          m,
          bounds.to - DAY,
        ).required,
      ).toBe(1);
    const r = requirement(
      { visit_frequency_days: 7 },
      m,
      bounds.from + 10 * DAY,
      bounds.from + 13 * DAY,
    );
    expect(r.required).toBe(1);
  }
});

test("SP-0342 partial starts may submit and approve during their month without waiving full-month or ended-period rules", () => {
  const p = {
    local_month: month,
    effective_from: new Date(from),
    effective_to: new Date(monthBounds(month).to),
  };
  expect(() => beforeMonth({ now: from + DAY / 2 }, p)).not.toThrow();
  expect(() =>
    beforeMonth(
      { now: from },
      { ...p, effective_from: new Date(monthBounds(month).from) },
    ),
  ).toThrow("before the covered month");
  expect(() => beforeMonth({ now: monthBounds(month).to }, p)).toThrow(
    "period has ended",
  );
});
