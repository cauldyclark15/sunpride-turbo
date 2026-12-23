import { describe, expect, test } from "vitest";
import {
  deviceHistoryReason,
  deviceHistoryTitle,
  phoneWorkLabel,
} from "./devices-admin";

describe("SP-0382 received phone work reads in plain words", () => {
  test("known work has words and unknown work never shows its code", () => {
    expect(phoneWorkLabel("call.start")).toBe("Store visit started");
    expect(phoneWorkLabel("truckweek.request")).toBe("Stock request");
    expect(phoneWorkLabel("store.shift.open")).toBe("Shift opened");
    expect(phoneWorkLabel("future.someThing")).toBe("Other work");
    expect(phoneWorkLabel("constructor")).toBe("Other work");
  });
});

// FLD-013: the phone History tab showed "device.handover_completed" and "[object Object]".
describe("FLD-013 phone history reads in plain words", () => {
  test("every event has words, never the raw key", () => {
    expect(deviceHistoryTitle("device.handover_completed")).toBe(
      "Handover completed",
    );
    expect(deviceHistoryTitle("device.bound")).toBe("Signed in on phone");
    expect(deviceHistoryTitle("device.sample_registered")).toBe("Registered");
    expect(deviceHistoryTitle("people.devices.revoke")).toBe("Revoked");
    expect(deviceHistoryTitle("data.insert")).toBe("Added");
    const unknown = deviceHistoryTitle("device.some_future_event");
    expect(unknown).toBe("Some future event");
    expect(unknown).not.toContain("device.");
  });
  test("only a reason code becomes words; objects never render", () => {
    expect(deviceHistoryReason("replacement")).toBe("Replaced by a new phone");
    expect(deviceHistoryReason("suspected_compromise")).toBe(
      "suspected compromise",
    );
    expect(deviceHistoryReason("[object Object]")).toBeNull();
    expect(deviceHistoryReason({ app: "field-android" })).toBeNull();
    expect(deviceHistoryReason('{"app":"field-android"}')).toBeNull();
    expect(deviceHistoryReason("bound")).toBeNull();
    expect(deviceHistoryReason(null)).toBeNull();
  });
});
