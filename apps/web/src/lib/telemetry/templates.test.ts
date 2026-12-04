import { describe, expect, it } from "vitest";
import { endpointTemplate, isIdSegment, routeTemplate } from "./templates";

describe("route templates (no ids, no query values)", () => {
  it("maps dynamic segments to [id] and keeps fixed page names", () => {
    expect(routeTemplate("/customers")).toBe("customers");
    expect(routeTemplate("/")).toBe("home");
    expect(routeTemplate("/issues/123")).toBe("issues/[number]");
    expect(
      routeTemplate("/operations/counts/9c1e2f3a-1b2c-4d5e-8f90-123456789abc"),
    ).toBe("operations/counts/[id]");
    expect(routeTemplate("/operations/transfers/TR-000123/edit")).toBe(
      "operations/transfers/[id]/edit",
    );
    expect(routeTemplate("/forgot-password")).toBe("forgot-password");
    expect(routeTemplate("/customers/juan%40example.com")).toBe(
      "customers/[id]",
    );
  });

  it("drops query values except fixed tab/section names", () => {
    expect(
      routeTemplate(
        "/customers/customer",
        "?storeId=abc123&q=Juan&section=details",
      ),
    ).toBe("customers/customer?section=details");
    expect(routeTemplate("/admin", "section=people&tab=invites")).toBe(
      "admin?section=people&tab=invites",
    );
    expect(routeTemplate("/admin", "?section=Juan%20Dela%20Cruz")).toBe(
      "admin",
    );
  });

  it("templates API endpoints without ids or query", () => {
    expect(endpointTemplate("get", "/api/v1/customers/123?q=juan")).toBe(
      "GET /api/v1/customers/:id",
    );
    expect(
      endpointTemplate(
        "POST",
        "/api/v1/customers/9c1e2f3a-1b2c-4d5e-8f90-123456789abc/approve",
      ),
    ).toBe("POST /api/v1/customers/:id/approve");
    expect(endpointTemplate("PATCH", "/api/v1/devices/dev_8f3a2b1c")).toBe(
      "PATCH /api/v1/devices/:id",
    );
    expect(endpointTemplate("GET", "/api/me")).toBe("GET /api/me");
  });

  it("keeps API versions and plain words", () => {
    expect(isIdSegment("v1")).toBe(false);
    expect(isIdSegment("price-lists")).toBe(false);
    expect(isIdSegment("42")).toBe(true);
  });
});
