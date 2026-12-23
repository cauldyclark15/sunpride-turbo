import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ApiError, errorFromResponse, userErrorMessage } from "./errors";
import { apiFetch } from "./fetch";

const refusals = [
  {
    code: "invalid_request",
    status: 400,
    source: "domains/truckweek/audit.js",
    message: "Explain the van's remaining stock before signing.",
    expected:
      "Stock remains on the van. Enter Left on van and a reason, then Save count before closing.",
  },
  {
    code: "conflict",
    status: 409,
    source: "domains/truckweek/loading.js",
    message: "This van has another open day.",
    expected:
      "This van has another open day. Finish that day in Van trips, then start loading.",
  },
  {
    code: "negative_stock",
    status: 422,
    source: "domains/inventory/posting.js",
    message: "Insufficient available stock",
    expected:
      "Not enough stock at the depot. Lower the loaded quantity or receive stock there, then try again.",
  },
  {
    code: "negative_stock",
    status: 422,
    source: "domains/inventory/posting.js",
    message: "Insufficient unreserved lot stock",
    expected:
      "Not enough usable stock at the depot. Check the batches or lower the loaded quantity, then try again.",
  },
  {
    code: "price_unknown",
    status: 422,
    source: "domains/orders/service.js",
    message:
      "Set up the missing prices and create a corrected order before approval",
    expected:
      "Prices are missing. Set up prices, then create a corrected order before approval.",
  },
  {
    code: "price_unknown",
    status: 422,
    source: "domains/orders/service.js",
    message:
      "This order was priced before VAT was added to before-VAT prices. Create a corrected order before approval",
    expected:
      "This order is missing VAT. Create a corrected order before approval.",
  },
  {
    code: "credit_unavailable",
    status: 503,
    source: "domains/integration/credit.js",
    message: "SAP credit is unknown or stale; keep this document pending",
    expected:
      "Credit could not be checked. Keep this pending and try again later.",
  },
  {
    code: "credit_required",
    status: 422,
    source: "domains/integration/credit.js",
    message: "SAP refused the credit amount; request a credit exception",
    expected: "Credit was refused. Request a credit exception before approval.",
  },
  {
    code: "credit_expired",
    status: 409,
    source: "domains/integration/credit.js",
    message: "Refresh SAP credit before confirming",
    expected: "The credit check expired. Check credit again before approval.",
  },
  {
    code: "credit_conflict",
    status: 409,
    source: "domains/integration/credit.js",
    message: "Credit facts changed",
    expected: "Credit details changed. Refresh and check credit again.",
  },
  {
    code: "business_rule",
    status: 422,
    source: "domains/org/devices.js",
    message:
      "This key is already registered; manage the existing phone instead",
    expected:
      'This phone is already registered. Open it in Setup > Phones and choose "Give to another person".',
  },
  {
    code: "business_rule",
    status: 422,
    source: "domains/org/devices.js",
    message:
      "This phone is not known yet. On the phone tap Check again, then it appears in the list above.",
    expected:
      "This phone is not in the list yet. Tap Check again on the phone, then refresh the waiting list.",
  },
  {
    code: "business_rule",
    status: 422,
    source: "domains/org/devices.js",
    message:
      "More than one phone matches. Choose the phone from the waiting list above.",
    expected:
      "More than one phone matches. Choose the phone from the waiting list.",
  },
  {
    code: "business_rule",
    status: 422,
    source: "domains/org/devices.js",
    message:
      "This phone was already registered or rejected. Refresh the waiting list above.",
    expected:
      "This phone was already registered or rejected. Refresh the waiting list.",
  },
  {
    code: "conflict",
    status: 409,
    source: "domains/integrity/waiting-phones.js",
    message: "This phone was already registered or rejected",
    expected:
      "This phone was already registered or rejected. Refresh the waiting list.",
  },
  {
    code: "business_rule",
    status: 422,
    source: "domains/org/devices.js",
    message:
      "Finish the pending recovery or handover before reinstating this phone",
    expected:
      "This phone has an unfinished recovery or handover. Finish it before reinstating the phone.",
  },
  {
    code: "out_of_scope",
    status: 403,
    source: "domains/orders/condition-authority.js",
    message: "Price conditions are maintained at national office scope",
    expected:
      "Price conditions are managed by the national office. Ask them to update the prices.",
  },
];
const generic = "Could not finish. Check details, then try again.";

describe("known office refusals (SP-0414)", () => {
  it.each(refusals)(
    "keeps the reason and next step through a $code HTTP refusal: $message",
    async ({ code, status, source, message, expected }) => {
      // Keep this catalogue tied to the actual writers, not invented messages.
      const sourceText = readFileSync(
        new URL(`../../../../api/src/${source}`, import.meta.url),
        "utf8",
      );
      expect(sourceText).toContain(JSON.stringify(message));
      const details = { action: "unchanged" };
      const retryable = status === 503;
      const fetchImpl = async () =>
        Response.json(
          { error: { code, message, retryable, details } },
          { status },
        );
      const error = await apiFetch("/api/v1/orders/approve", {
        method: "POST",
        body: {},
        fetchImpl,
      }).catch((cause: unknown) => cause);
      expect(error).toBeInstanceOf(ApiError);
      const refusal = error as ApiError;
      expect(refusal.userMessage).toBe(expected);
      expect(refusal.userMessage).not.toMatch(
        /\bSAP\b|key|scope|\bVAT was added\b/,
      );
      expect(refusal.toJSON()).toEqual({ code, message, retryable });
      expect(refusal.status).toBe(status);
      expect(refusal.details).toEqual(details);
    },
  );

  it("handles formatting whitespace without admitting diagnostic suffixes", () => {
    const refusal = refusals[0]!;
    expect(
      userErrorMessage(
        refusal.code,
        `  ${refusal.message.replaceAll(" ", "\n ")}  `,
      ),
    ).toBe(refusal.expected);
    expect(
      userErrorMessage(refusal.code, `${refusal.message}; SQL detail`),
    ).toBe(generic);
  });

  it.each(["unknown_error", "server_error", "invalid_response"])(
    "does not turn a sentence under %s into a known business refusal",
    (code) => {
      for (const { message } of refusals)
        expect(userErrorMessage(code, message)).toBe(generic);
    },
  );

  it.each(["price_unknown", "credit_unavailable", "business_rule"])(
    "still hides unrecognized diagnostics under %s",
    (code) => {
      expect(
        userErrorMessage(
          code,
          "SQL schema missing at https://internal.example",
        ),
      ).toBe(generic);
    },
  );

  it("explains the shared area gate without inventing price access", () => {
    const error = errorFromResponse(403, {
      error: {
        code: "out_of_scope",
        message: "Requested scope is outside your organizational scope",
        retryable: false,
      },
    });
    expect(error.userMessage).toBe(
      "This is outside your area. Ask the office for access.",
    );
    expect(error.code).toBe("out_of_scope");
    expect(error.retryable).toBe(false);
    expect(
      userErrorMessage("no_scope", "Your access has no organizational scope"),
    ).toBe("Your account has no area assigned. Ask the office to set it.");
  });
});
