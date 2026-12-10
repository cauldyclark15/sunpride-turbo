import { expect, test } from "bun:test";
import {
  parseVisitFrequency,
  visitFrequencyConfig,
  visitFrequencyLabel,
  visitFrequencySummary,
  visitFrequencyWindows,
} from "../src/visit-frequency.js";

test("SP-0327 all six period/count examples round-trip without reducing them to day intervals", () => {
  for (const period of ["weekly", "biweekly", "monthly"])
    for (const visits of [1, 2]) {
      const value = parseVisitFrequency({ period, visits });
      expect(value).toMatchObject({ period, visits });
      expect(parseVisitFrequency(value.label)).toEqual(value);
      expect(visitFrequencyConfig(value.label)).toEqual({ period, visits });
      expect(
        visitFrequencyLabel(value.days, value.perMonth, period, visits),
      ).toBe(value.label);
      expect(
        visitFrequencySummary(value.days, value.perMonth, period, visits),
      ).toBe(value.label);
    }
  expect(parseVisitFrequency({ period: "weekly" }).visits).toBe(1);
  expect(visitFrequencyConfig("")).toEqual({ period: "", visits: 1 });
  expect(visitFrequencyConfig("Every 2 weeks")).toEqual({
    period: "biweekly",
    visits: 1,
  });
  expect(visitFrequencyConfig("4 times a month")).toEqual({
    period: "monthly",
    visits: 4,
  });
});

test("SP-0327 rejects missing periods and invalid counts rather than saving defaults", () => {
  for (const period of [null, "daily", "", 7])
    expect(() => parseVisitFrequency({ period, visits: 2 })).toThrow();
  for (const visits of [null, "2", 0, -1, 2.5, 32, NaN])
    expect(() => parseVisitFrequency({ period: "weekly", visits })).toThrow();
  for (const value of [
    " visits per week",
    "2.5 visits per week",
    "0 visits every 2 weeks",
  ])
    expect(() => parseVisitFrequency(value)).toThrow();
});

test("SP-0327 calendar-derived periods cover 28/29/30/31 days without a fixed four-week month", () => {
  for (const [month, days] of [
    ["2027-02", 28],
    ["2028-02", 29],
    ["2027-04", 30],
    ["2027-01", 31],
  ]) {
    for (const period of ["weekly", "biweekly", "monthly"])
      for (const visits of [1, 2]) {
        const windows = visitFrequencyWindows(String(month), period, visits);
        expect(windows[0]?.from).toBe(`${month}-01`);
        expect(windows.at(-1)?.to).toBe(`${month}-${days}`);
        const size =
          period === "weekly" ? 7 : period === "biweekly" ? 14 : Number(days);
        const expected =
          Math.floor(Number(days) / size) * visits +
          Math.min(visits, Number(days) % size);
        expect(windows.reduce((n, p) => n + p.required, 0)).toBe(expected);
      }
  }
});
