import { expect, it } from "vitest";
import { withCustomerActivity } from "./customer-activity";

it("matches authorized visit, order and balance facts by outlet identity, not a shared account", () => {
  const rows = [
    { id: "local", accountCode: "SHARED" },
    { id: "other", accountCode: "SHARED" },
  ];
  const actual = withCustomerActivity(rows, [
    { storeId: "local", lastVisitAt: 123, lastOrderAt: 456, arBalance: 789 },
  ]);
  expect(actual[0]).toMatchObject({
    lastVisitAt: 123,
    lastOrderAt: 456,
    balanceCentavos: 789,
  });
  expect(actual[1]).toMatchObject({
    lastVisitAt: null,
    lastOrderAt: null,
    balanceCentavos: null,
  });
  expect(rows[0]).not.toHaveProperty("balanceCentavos");
});
it("preserves a reported zero and does not invent zero balances for missing or denied facts", () => {
  const rows = [{ id: "local" }, { id: "missing" }];
  expect(
    withCustomerActivity(rows, [
      { storeId: "local", lastVisitAt: null, lastOrderAt: null, arBalance: 0 },
    ])[0]?.balanceCentavos,
  ).toBe(0);
  expect(
    withCustomerActivity(rows).every((r) => r.balanceCentavos === null),
  ).toBe(true);
});
it("replaces stale activity values when a fresh authorized result no longer contains that outlet", () => {
  const stale = [
    { id: "local", lastVisitAt: 123, lastOrderAt: 456, balanceCentavos: 789 },
  ];
  expect(
    withCustomerActivity(stale, [
      {
        storeId: "foreign",
        lastVisitAt: 111,
        lastOrderAt: 222,
        arBalance: 333,
      },
    ]),
  ).toEqual([
    {
      id: "local",
      lastVisitAt: null,
      lastOrderAt: null,
      balanceCentavos: null,
    },
  ]);
});
