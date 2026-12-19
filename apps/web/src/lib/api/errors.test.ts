import { describe, expect, it } from "vitest";
import { ApiError, userErrorMessage } from "./errors";

const jargon =
  /\b(sync\w*|outbox|queue\w*|projection|posting|version|device id|envelope|idempotenc\w*|payload|server|database|schema|endpoint|HTTP|SQL|SP-\d+)\b|[{}_]/i;

describe("plain error copy", () => {
  it.each([
    ["unauthenticated", "Sign-in ended. Tap Sign in."],
    ["forbidden", "Not allowed. Ask the office for access."],
    ["not_found", "Item unavailable. Refresh the list."],
    ["stale_version", "Details changed. Refresh, then try again."],
    ["rate_limited", "Too many attempts. Wait, then try again."],
    ["network_error", "No connection. Check your signal, then try again."],
  ])("gives a next step for %s", (code, expected) => {
    expect(userErrorMessage(code, "internal diagnostics")).toBe(expected);
  });

  it.each([
    "sync envelope idempotency_conflict HTTP 409 SP-0382",
    "device id 12345 projection failed",
    "SQL database schema missing",
    "posting version required",
    'payload {"code":"broken"}',
    "A very long diagnostic explanation which should never be shown on a salesman's screen after a failed request",
  ])("keeps diagnostics out of screen copy: %s", (message) => {
    const displayed = userErrorMessage("unknown_error", message);
    expect(displayed).not.toMatch(jargon);
    expect(displayed.split(/\s+/).length).toBeLessThan(12);
    expect(displayed).toContain("try again");
  });

  it("keeps useful short field errors", () => {
    expect(userErrorMessage("invalid", "Customer name required")).toBe(
      "Customer name required. Check details.",
    );
  });

  it("does not change error identity, retry rules or raw evidence", () => {
    const details = { field: "customerId", supplied: "old" };
    const error = new ApiError({
      code: "stale_version",
      message: "source version differs",
      retryable: false,
      status: 409,
      details,
    });
    expect(error.userMessage).toBe("Details changed. Refresh, then try again.");
    expect(error.message).toBe("source version differs");
    expect(error.code).toBe("stale_version");
    expect(error.status).toBe(409);
    expect(error.retryable).toBe(false);
    expect(error.details).toBe(details);
    expect(error.toJSON()).toEqual({
      code: "stale_version",
      message: "source version differs",
      retryable: false,
    });
  });
});
