import { expect, it } from "vitest";
import { recordNoun } from "./setup-records";

it.each([
  ["Territory stores", "territory store", "territory stores"],
  ["Territory salespeople", "territory salesperson", "territory salespeople"],
  ["Possible matches", "possible match", "possible matches"],
  ["Series", "series", "series"],
  ["Lines to review", "line to review", "lines to review"],
  [
    "Customers waiting for review",
    "customer waiting for review",
    "customers waiting for review",
  ],
  [
    "Covered places and groups",
    "covered places and groups",
    "covered places and groups",
  ],
  ["Phone custody", "phone custody", "phone custody"],
])("words the record count for %s", (title, one, many) => {
  expect(recordNoun(title)).toEqual({ one, many });
});
