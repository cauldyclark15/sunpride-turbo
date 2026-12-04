import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { configureTelemetry, telemetry } from "@/lib/telemetry/client";
import { PanelErrorBoundary } from "../panel-error-boundary";
import { TelemetryErrorBoundary, isNextControlError } from "./error-boundary";

function enable() {
  const map = new Map<string, string>();
  configureTelemetry({
    enabled: true,
    local: {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => void map.set(k, v),
      removeItem: (k) => void map.delete(k),
    },
    session: null,
    sendBeacon: null,
  });
}

async function errorsReported() {
  await new Promise((resolve) => setTimeout(resolve, 10));
  return telemetry()
    .queued()
    .filter((event) => event.type === "error")
    .map((event) => event.props);
}

afterEach(() => configureTelemetry(null));

describe("error boundary reporting", () => {
  it("reports a crashed page as a fatal react_boundary error and shows a calm message", async () => {
    enable();
    const boundary = new TelemetryErrorBoundary({
      resetKey: "/customers",
      children: createElement("p", null, "Page"),
    });
    boundary.state = {
      ...boundary.state,
      ...TelemetryErrorBoundary.getDerivedStateFromError(
        new Error("render failed"),
      ),
    };
    boundary.componentDidCatch(
      new TypeError("render failed for juan@example.com"),
    );
    const markup = renderToStaticMarkup(
      createElement("main", null, boundary.render()),
    );
    expect(markup).toContain("This page stopped working.");
    expect(markup).not.toContain("Page</p>");
    const [error] = await errorsReported();
    expect(error).toMatchObject({
      kind: "react_boundary",
      fatal: true,
      error_type: "TypeError",
      message: "render failed for [email]",
    });
  });

  it("lets Next redirects and not-found pass through, and clears on another page", () => {
    const redirect = Object.assign(new Error("NEXT_REDIRECT"), {
      digest: "NEXT_REDIRECT;replace;/login;307;",
    });
    expect(isNextControlError(redirect)).toBe(true);
    expect(() =>
      TelemetryErrorBoundary.getDerivedStateFromError(redirect),
    ).toThrow();
    expect(
      TelemetryErrorBoundary.getDerivedStateFromProps(
        { resetKey: "/today", children: null },
        { failed: true, key: "/customers" },
      ),
    ).toEqual({ failed: false, key: "/today" });
  });

  it("existing panel boundaries report too (not fatal)", async () => {
    enable();
    const panel = new PanelErrorBoundary({ label: "Plan", children: null });
    panel.componentDidCatch(new RangeError("bad index"));
    const [error] = await errorsReported();
    expect(error).toMatchObject({
      kind: "react_boundary",
      fatal: false,
      error_type: "RangeError",
    });
  });
});
