import React, { createElement, type FormEvent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { errorFromResponse } from "../lib/api/errors";
import { OrderDrawer } from "./orders/orders-workspace";
import { WaitingPhones } from "./integrity/fleet";
import { PriceConditions } from "./pricing/price-conditions";

const state = vi.hoisted(() => ({
  values: [] as unknown[],
  cursor: 0,
  page: "order" as "order" | "phone" | "prices",
  submit: undefined as
    undefined | ((event: FormEvent<HTMLFormElement>) => void | Promise<void>),
  register: undefined as undefined | (() => void),
  queryError: undefined as undefined | Error,
  fetch: vi.fn(),
  refetch: vi.fn(),
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const index = state.cursor++;
    if (!(index in state.values))
      state.values[index] = typeof initial === "function" ? initial() : initial;
    return [
      state.values[index],
      (next: unknown) => {
        state.values[index] =
          typeof next === "function" ? next(state.values[index]) : next;
      },
    ];
  },
}));
function record(type: unknown, props: Record<string, unknown>) {
  if (
    type === "form" &&
    (props["data-telemetry-id"] === "orders_decide" || state.page === "phone")
  )
    state.submit = props.onSubmit as typeof state.submit;
  if (type === "button" && props.children === "Register")
    state.register = props.onClick as typeof state.register;
}
vi.mock("react/jsx-runtime", async (original) => {
  const actual = await original<typeof import("react/jsx-runtime")>();
  const wrap =
    (fn: typeof actual.jsx) =>
    (type: React.ElementType, props: Record<string, unknown>, key: string) => {
      record(type, props);
      return fn(type, props, key);
    };
  return { ...actual, jsx: wrap(actual.jsx), jsxs: wrap(actual.jsxs) };
});
vi.mock("react/jsx-dev-runtime", async (original) => {
  const actual = await original<typeof import("react/jsx-dev-runtime")>();
  return {
    ...actual,
    jsxDEV: (...args: Parameters<typeof actual.jsxDEV>) => {
      record(args[0], args[1] as Record<string, unknown>);
      return actual.jsxDEV(...args);
    },
  };
});
vi.mock("../lib/auth", () => ({
  usePermissions: () => ({ can: () => true }),
}));
vi.mock("../lib/api", async (original) => ({
  ...(await original<typeof import("../lib/api")>()),
  // Commands, HTTP parsing and ApiError display copy are real. Only the query
  // snapshots and HTTP transport are fixtures; this is not a live-site proof.
  useLive: vi.fn(),
  useApi: () => ({
    error: state.queryError,
    refetch: state.refetch,
    data:
      state.page === "order"
        ? {
            id: "sample-order",
            orderNumber: "Sample order",
            customerName: "Sample store",
            customerCode: "SAMPLE",
            salespersonName: "Sample seller",
            serviceDate: "2026-12-23",
            status: "pending_approval",
            source: "Field order",
            totalCentavos: null,
            canDecide: true,
            credit: {
              status: "unknown",
              limit: null,
              exposure: null,
              definition: "",
            },
            lines: [],
            history: [],
          }
        : state.page === "phone"
          ? {
              waiting: [
                {
                  id: "sample-request",
                  personId: "sample-person",
                  person: "Sample seller",
                  app: "field-android",
                  phoneCode: "1234 5678 90AB CDEF",
                  requestedAt: 0,
                  lastSeenAt: 0,
                },
              ],
              people: [{ id: "sample-person", name: "Sample seller" }],
            }
          : undefined,
  }),
}));
function render() {
  state.cursor = 0;
  state.submit = undefined;
  state.register = undefined;
  const html = renderToStaticMarkup(
    state.page === "order"
      ? createElement(OrderDrawer, { id: "sample-order", onClose: vi.fn() })
      : createElement(state.page === "phone" ? WaitingPhones : PriceConditions),
  );
  return html.replace(/&quot;/g, '"').replace(/&gt;/g, ">");
}
function formEvent(values: Record<string, string>) {
  const form = new FormData();
  for (const [key, value] of Object.entries(values)) form.set(key, value);
  vi.stubGlobal("FormData", function () {
    return form;
  });
  return {
    preventDefault: vi.fn(),
    currentTarget: {},
  } as unknown as FormEvent<HTMLFormElement>;
}
function refuse(status: number, code: string, message: string) {
  state.fetch.mockImplementation(async () =>
    Response.json(
      { error: { code, message, retryable: status === 503 } },
      { status },
    ),
  );
}
beforeEach(() => {
  state.values = [];
  state.page = "order";
  state.queryError = undefined;
  state.fetch.mockReset();
  state.refetch.mockReset();
  vi.stubGlobal("fetch", state.fetch);
});
afterEach(() => vi.unstubAllGlobals());

describe("office refusal screens (SP-0414)", () => {
  it.each([
    [
      422,
      "price_unknown",
      "Set up the missing prices and create a corrected order before approval",
      "Prices are missing. Set up prices, then create a corrected order before approval.",
    ],
    [
      503,
      "credit_unavailable",
      "SAP credit is unknown or stale; keep this document pending",
      "Credit could not be checked. Keep this pending and try again later.",
    ],
  ] as const)(
    "Work > Orders shows the %s %s reason after Save decision",
    async (status, code, message, expected) => {
      refuse(status, code, message);
      render();
      expect(state.submit).toBeTypeOf("function");
      await state.submit!(
        formEvent({ decision: "approve", reason: "Checked" }),
      );
      const html = render();
      expect(html).toContain(`<p role="alert">${expected}</p>`);
      expect(html).not.toContain("Could not finish");
      expect(html).not.toContain("Decision was not saved");
      expect(html).toContain("Save decision");
      expect(state.fetch).toHaveBeenCalledOnce();
      expect(state.fetch.mock.calls[0]?.[0]).toBe("/api/v1/orders/approve");
      expect(state.refetch).not.toHaveBeenCalled();
    },
  );

  it.each(["waiting-list button", "copied-code form"])(
    "Setup > Phones explains an existing registration from the %s",
    async (entry) => {
      state.page = "phone";
      refuse(
        422,
        "business_rule",
        "This key is already registered; manage the existing phone instead",
      );
      render();
      if (entry === "waiting-list button") {
        vi.stubGlobal("window", { confirm: vi.fn(() => true) });
        expect(state.register).toBeTypeOf("function");
        state.register!();
      } else {
        expect(state.submit).toBeTypeOf("function");
        await state.submit!(
          formEvent({
            person: "sample-person",
            app: "field-android",
            code: "1234 5678 90AB CDEF",
          }),
        );
      }
      await vi.waitFor(() => {
        const html = render();
        expect(html).toContain(
          'This phone is already registered. Open it in Setup > Phones and choose "Give to another person".',
        );
        expect(html).not.toContain("Could not finish");
        expect(html).not.toContain("Phone registered. It opens by itself");
      });
      expect(state.fetch).toHaveBeenCalledOnce();
      expect(state.fetch.mock.calls[0]?.[0]).toBe(
        entry === "waiting-list button"
          ? "/api/v1/integrity/devices/waiting/register"
          : "/api/v1/people/devices/register",
      );
    },
  );

  it.each([
    "Price conditions are maintained at national office scope",
    "Requested scope is outside your organizational scope",
  ])("Prices > Price conditions explains a refused read: %s", (message) => {
    state.page = "prices";
    state.queryError = errorFromResponse(403, {
      error: { code: "out_of_scope", message, retryable: false },
    });
    const html = render();
    // SP-0413 gives both area refusals the page-specific national-office step.
    expect(html).toContain(
      '<p role="alert">Price conditions are kept by the national office. Ask the national office to check or change a price.</p>',
    );
    expect(html.match(/role="alert"/g)).toHaveLength(1);
    expect(html).toContain('href="/pricing"');
    expect(html).toContain("Back to Price lists");
    for (const hidden of [
      "Could not finish",
      "Check a price",
      "Add price condition",
      "Upload price conditions",
      "Try again",
    ])
      expect(html).not.toContain(hidden);
    expect(state.fetch).not.toHaveBeenCalled();
  });
});
