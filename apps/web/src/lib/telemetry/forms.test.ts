import { describe, expect, it } from "vitest";
import {
  FormTracker,
  isFilled,
  leaveReason,
  noteNavigation,
  resultForError,
  serverFieldErrors,
} from "./forms";
import { trackProcess } from "./process";
import { RageClickDetector, describeTarget, isDisabledControl } from "./rage";

function recorder() {
  const events: Array<{ type: string; props: Record<string, unknown> }> = [];
  let clock = 1_000;
  return {
    events,
    emit: (type: string, props: Record<string, unknown>) =>
      void events.push({ type, props }),
    now: () => clock,
    advance: (ms: number) => (clock += ms),
  };
}

describe("form telemetry", () => {
  it("emits form_start once, on the first interaction", () => {
    const r = recorder();
    const form = new FormTracker(
      "territory_add",
      { mode: "new" },
      r.emit,
      r.now,
    );
    form.setFilled("name", true);
    form.setFilled("code", true);
    expect(r.events).toEqual([
      { type: "form_start", props: { form: "territory_add", mode: "new" } },
    ]);
  });

  it("is silent when a form is left untouched", () => {
    const r = recorder();
    const form = new FormTracker(
      "customer_edit",
      { mode: "edit" },
      r.emit,
      r.now,
    );
    form.setValues({ name: "Juan Store", phone: "" }, false);
    form.abandon("navigate");
    expect(r.events).toEqual([]);
  });

  it("reports validation_failed with the missing required NAMES and stays open", () => {
    const r = recorder();
    const form = new FormTracker(
      "customer_enrollment",
      { mode: "new", required: ["name", "address", "owner_phone"] },
      r.emit,
      r.now,
    );
    form.setValues({ name: "", address: "", owner_phone: "" });
    form.setValues({
      name: "Sari-sari ni Aling Nena",
      address: "",
      owner_phone: "",
    });
    r.advance(4000);
    form.fieldError("address", "required");
    form.submit("validation_failed");
    const submit = r.events.find((e) => e.type === "form_submit")!;
    expect(submit.props).toEqual({
      form: "customer_enrollment",
      result: "validation_failed",
      missing_fields: ["address", "owner_phone"],
      duration_ms: 4000,
    });
    expect(r.events.find((e) => e.type === "form_field_error")!.props).toEqual({
      form: "customer_enrollment",
      field: "address",
      code: "required",
    });
    expect(JSON.stringify(r.events)).not.toContain("Aling Nena");
    form.abandon("back");
    expect(r.events.at(-1)!.type).toBe("form_abandon");
  });

  it("abandons with filled and missing field names, last field and duration — never values", () => {
    const r = recorder();
    const form = new FormTracker(
      "customer_enrollment",
      { mode: "draft", required: ["name", "address", "tin"] },
      r.emit,
      r.now,
    );
    form.setValues({ name: "", address: "", tin: "", notes: "" });
    form.setValues({ name: "Juan Dela Cruz", address: "", tin: "", notes: "" });
    form.setValues({
      name: "Juan Dela Cruz",
      address: "Purok 3",
      tin: "",
      notes: "",
    });
    r.advance(65_000);
    form.abandon("navigate");
    const abandon = r.events.at(-1)!;
    expect(abandon).toEqual({
      type: "form_abandon",
      props: {
        form: "customer_enrollment",
        filled_fields: ["address", "name"],
        missing_required: ["tin"],
        last_field: "address",
        duration_ms: 65_000,
        reason: "navigate",
      },
    });
    expect(JSON.stringify(r.events)).not.toMatch(/Juan|Purok/);
  });

  it("reports an abandon on the page where the form was started", () => {
    const r = recorder();
    let screen = "customers";
    const screens: Array<string | null | undefined> = [];
    const form = new FormTracker(
      "customer_enrollment",
      {},
      (type, props, at) => {
        r.emit(type, props);
        screens.push(at);
      },
      r.now,
      () => screen,
    );
    form.interact("registeredName");
    screen = "today";
    form.abandon("navigate");
    expect(screens.at(-1)).toBe("customers");
  });

  it("does not abandon after a successful submit, and a later edit starts again", () => {
    const r = recorder();
    const form = new FormTracker(
      "price_list_edit",
      { mode: "edit" },
      r.emit,
      r.now,
    );
    form.interact("price");
    form.submit("success");
    form.abandon("navigate");
    expect(r.events.map((e) => e.type)).toEqual(["form_start", "form_submit"]);
    form.interact("price");
    expect(r.events.map((e) => e.type)).toEqual([
      "form_start",
      "form_submit",
      "form_start",
    ]);
  });

  it("treats data loading before the user types as baseline, not interaction", () => {
    const r = recorder();
    const form = new FormTracker(
      "customer_edit",
      { mode: "edit" },
      r.emit,
      r.now,
    );
    form.setValues({ name: "" }, false);
    form.setValues({ name: "Loaded from server" }, false);
    expect(r.events).toEqual([]);
    form.setValues({ name: "Edited" }, true);
    expect(r.events.map((e) => e.type)).toEqual(["form_start"]);
  });

  it("knows filled values without exposing them", () => {
    expect(isFilled("  ")).toBe(false);
    expect(isFilled("x")).toBe(true);
    expect(isFilled([])).toBe(false);
    expect(isFilled({ lat: null })).toBe(false);
    expect(isFilled(0)).toBe(true);
    expect(isFilled(false)).toBe(false);
  });

  it("names why a form was left", () => {
    noteNavigation("navigate", 0);
    expect(leaveReason("/customers/customer", "/today", 10_000)).toBe(
      "navigate",
    );
    expect(leaveReason("/customers", "/customers", 10_000)).toBe("close");
    noteNavigation("back", 10_000);
    expect(leaveReason("/customers/customer", "/customers", 10_500)).toBe(
      "back",
    );
  });

  it("maps save errors to submit results and server field errors", () => {
    expect(resultForError({ status: 422, code: "business_rule" })).toBe(
      "server_rejected",
    );
    expect(resultForError({ status: 0, code: "network_error" })).toBe("error");
    expect(resultForError({ status: 500 })).toBe("error");
    expect(
      serverFieldErrors({
        details: {
          errors: [
            { field: "tin", code: "invalid_tin", message: "123-456" },
            { foo: 1 },
          ],
        },
      }),
    ).toEqual([{ field: "tin", code: "invalid_tin" }]);
  });
});

describe("rage clicks", () => {
  it("fires once on the third click on the same target within 1 s", () => {
    const rage = new RageClickDetector();
    const button = {};
    expect(rage.click(button, 0)).toBe(false);
    expect(rage.click(button, 300)).toBe(false);
    expect(rage.click(button, 600)).toBe(true);
    expect(rage.click(button, 800)).toBe(false);
  });

  it("ignores slow clicks and clicks spread over different targets", () => {
    const rage = new RageClickDetector();
    const a = {};
    const b = {};
    expect(rage.click(a, 0)).toBe(false);
    expect(rage.click(a, 700)).toBe(false);
    expect(rage.click(a, 1800)).toBe(false);
    expect(rage.click(b, 1900)).toBe(false);
    expect(rage.click(a, 2000)).toBe(false);
    expect(rage.click(a, 2100)).toBe(false);
    expect(rage.click(a, 2200)).toBe(true);
  });

  type Target = Parameters<typeof describeTarget>[0];
  const element = (
    attributes: Record<string, string>,
    tagName = "BUTTON",
    disabled = false,
  ): Target => ({
    tagName,
    getAttribute: (name: string) => attributes[name] ?? null,
    closest: (selector: string) =>
      disabled && selector.includes("disabled")
        ? (element({}) as Target)
        : null,
  });

  it("describes targets by test id, aria-label or tag — never text", () => {
    expect(describeTarget(element({ "data-testid": "save-customer" }))).toBe(
      "save-customer",
    );
    expect(
      describeTarget(element({ "aria-label": "Email juan@example.com" })),
    ).toBe("Email [email]");
    expect(describeTarget(element({}, "A"))).toBe("a");
  });

  it("sees disabled controls", () => {
    expect(isDisabledControl(element({}, "BUTTON", true))).toBe(true);
    expect(isDisabledControl(element({}))).toBe(false);
  });
});

describe("process events", () => {
  it("wraps a step as started/completed and passes the result through", async () => {
    const { configureTelemetry, telemetry } = await import("./client");
    const storage = new Map<string, string>();
    const local = {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => void storage.set(k, v),
      removeItem: (k: string) => void storage.delete(k),
    };
    configureTelemetry({
      enabled: true,
      local,
      session: null,
      sendBeacon: null,
      fetchImpl: undefined,
    });
    try {
      await expect(
        trackProcess("sign_in", "password", async () => 42),
      ).resolves.toBe(42);
      await expect(
        trackProcess(
          "customer_enrollment",
          "approve",
          async () => {
            throw Object.assign(new Error("x"), { code: "conflict" });
          },
          { id: "9c1e2f3a-1b2c-4d5e-8f90-123456789abc" },
        ),
      ).rejects.toThrow("x");
      const events = telemetry()
        .queued()
        .filter((e) => e.type === "process")
        .map((e) => e.props);
      expect(events.slice(0, 2)).toEqual([
        { process: "sign_in", step: "password", status: "started" },
        { process: "sign_in", step: "password", status: "completed" },
      ]);
      expect(events[3]).toMatchObject({
        process: "customer_enrollment",
        step: "approve",
        status: "failed",
        error_code: "conflict",
      });
      expect(events[3]!.ref).toMatch(/^[0-9a-f]{16}$/);
      expect(JSON.stringify(events)).not.toContain("9c1e2f3a");
    } finally {
      configureTelemetry(null);
    }
  });
});
