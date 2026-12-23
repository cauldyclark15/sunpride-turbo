import BASE_CAPABILITIES from "./fixtures/base-capabilities.json";
import { describe, expect, test } from "bun:test";
import {
  CAPABILITIES,
  ROLES,
  capabilitiesFor,
  isReadOnlyCapability,
  requireCapability,
  requireNationalScope,
  requireScopedRole,
} from "../src/core/capabilities.js";
import { ApiError } from "../src/core/errors.js";
import { resetHooks, setHooks } from "../src/core/hooks.js";

// Existing grants stay unchanged; Sales encoder adds request preparation and shared account tools.
const A = [
  "super_admin",
  "admin",
  "operations",
  "manager",
  "approver",
  "sales",
  "analyst",
  "viewer",
  "checker",
];
/** Independent copy of backend inventory §3 "Full capability grants" (51 rows). */
const EXPECTED = {
  "stock.request.read": [
    "super_admin",
    "admin",
    "operations",
    "manager",
    "approver",
    "sales_encoder",
  ],
  "stock.request.encode": [
    "super_admin",
    "admin",
    "operations",
    "sales_encoder",
  ],
  "stock.request.approve": ["super_admin", "admin", "manager", "approver"],
  "messaging.use": [...A, "sales_encoder"],
  "messaging.admin": ["super_admin", "admin"],
  "collections.capture": ["super_admin", "manager", "sales"],
  "integrity.read": ["super_admin", "admin", "manager", "analyst"],
  "integrity.review": ["super_admin", "admin", "manager"],
  "admin.manage": ["super_admin", "admin"],
  "phones.manage": ["super_admin", "admin", "operations"],
  "org.read": A,
  "people.read": ["super_admin", "admin", "manager", "analyst", "viewer"],
  "territory.read": A,
  "route.read": A,
  "outlet.read": A,
  "territory.manage": ["super_admin", "admin"],
  "route.manage": ["super_admin", "admin", "operations"],
  "outlet.manage": ["super_admin", "admin", "operations"],
  "outlet.frequency.manage": ["super_admin", "admin", "operations", "manager"],
  "outlet.verify": ["super_admin", "admin", "manager"],
  "outlet.enrol.propose": ["super_admin", "admin", "manager", "sales"],
  "outlet.enrol.approve": ["super_admin", "admin", "manager"],
  "outlet.assign": ["super_admin", "admin", "operations"],
  "masterdata.manage": ["super_admin", "admin", "operations"],
  "inventory.read": A,
  "inventory.write": ["super_admin", "admin", "operations"],
  "inventory.approve": ["super_admin", "approver"],
  "inventory.adjustment.request": [
    "super_admin",
    "admin",
    "operations",
    "manager",
  ],
  "inventory.count.submit": ["super_admin", "admin", "operations", "manager"],
  "inventory.adjustment.approve": [
    "super_admin",
    "admin",
    "manager",
    "approver",
  ],
  "inventory.count.approve": ["super_admin", "admin", "manager", "approver"],
  "mcp.read": A,
  "mcp.plan": ["super_admin", "admin", "manager", "sales"],
  "mcp.approve": ["super_admin", "manager"],
  "visit.record": ["super_admin", "admin", "manager", "sales"],
  // F-209/F-222: independent permission inventory; attendance never implies tracking consent.
  "workforce.read": A,
  "workforce.record": ["super_admin", "manager", "sales"],
  "workforce.configure": ["super_admin", "admin", "operations"],
  "workforce.import": ["super_admin", "admin", "operations"],
  "workforce.correct": [
    "super_admin",
    "admin",
    "operations",
    "manager",
    "sales",
  ],
  "workforce.approve": ["super_admin", "manager"],
  "dormancy.act": ["super_admin", "admin", "manager"],
  "target.approve": ["super_admin", "manager", "approver"],
  "collections.plan": ["super_admin", "admin", "manager"],

  "visit.locationException.approve": ["super_admin", "manager"],
  "visit.read": A,
  "order.create": ["super_admin", "manager", "sales"],
  "location.read": [
    "super_admin",
    "admin",
    "operations",
    "manager",
    "sales",
    "analyst",
  ],
  "order.approve": ["super_admin", "manager", "approver"],
  "order.encode": ["super_admin", "admin", "operations"],
  "deliverable.submit": ["super_admin", "manager", "sales"],
  "deliverable.review": ["super_admin", "manager"],
  "perdiem.submit": ["super_admin", "manager", "sales"],
  "perdiem.approve": ["super_admin", "manager", "approver"],
  "report.read": A,
  "target.manage": ["super_admin", "admin", "manager"],
  "integration.read": ["super_admin", "admin", "operations"],
  "integration.manage": ["super_admin", "admin"],
  "changelog.read": [...A, "sales_encoder"],
  "issues.read": [...A, "sales_encoder"],
  "issues.write": [...A, "sales_encoder"],
  "issues.triage": [
    "super_admin",
    "admin",
    "operations",
    "manager",
    "approver",
  ],
  "issues.manage": ["super_admin", "admin"],
  "van.read": A,
  "van.manage": ["super_admin", "admin", "operations"],
  "van.operate": ["super_admin", "manager", "sales"],
  "van.check": ["super_admin", "admin", "operations", "checker"],
  "van.week.lock": [
    "super_admin",
    "admin",
    "operations",
    "manager",
    "approver",
  ],
  "van.load.approve": ["super_admin", "manager", "approver"],
  "van.load.record": ["super_admin", "admin", "operations", "checker"],
  "van.damage.approve": ["super_admin", "manager", "approver"],
  "van.void.approve": ["super_admin", "manager", "approver"],
  "van.refund.approve": ["super_admin", "manager", "approver"],
  "van.cash.approve": ["super_admin", "manager", "approver"],
  "van.stock.approve": ["super_admin", "manager", "approver"],
  "remittance.submit": ["super_admin", "sales"],
  "remittance.read": [
    "super_admin",
    "admin",
    "operations",
    "manager",
    "approver",
    "analyst",
  ],
  "remittance.review": ["super_admin", "admin", "operations", "approver"],
};

/** @param {string} cap @returns {string[]} */
const rolesOf = (cap) => [...(CAPABILITIES[cap] ?? [])];

/** @param {string} role @param {string|null} [orgUnitId] */
const ctxFor = (role, orgUnitId = "unit-a") => ({
  db: null,
  actor: {
    userId: "u",
    profileId: "p",
    role,
    orgUnitId,
    capabilities: new Set(capabilitiesFor(role)),
    subject: "u",
    name: null,
    scopeEpoch: null,
  },
});

/** @param {Promise<unknown>} p */
async function outcome(p) {
  try {
    await p;
    return "ok";
  } catch (e) {
    if (e instanceof ApiError) return e.code;
    throw e;
  }
}

describe("capability table", () => {
  test("stock request and signed audit grants preserve Sales encoder and Checker", () => {
    expect(Object.keys(CAPABILITIES).length).toBe(Object.keys(EXPECTED).length);
    expect(/** @type {string[]} */ ([...ROLES])).toEqual([
      ...A,
      "sales_encoder",
    ]);
    expect(Object.keys(CAPABILITIES).sort()).toEqual(
      Object.keys(EXPECTED).sort(),
    );
    for (const [cap, roles] of Object.entries(EXPECTED))
      expect(rolesOf(cap)).toEqual(roles);
  });

  test("retains all 51 frozen baseline grants on the v2 capability gate", () => {
    expect(Object.keys(BASE_CAPABILITIES).length).toBe(51);
    for (const [cap, roles] of Object.entries(BASE_CAPABILITIES))
      expect(
        rolesOf(cap).filter((r) => r !== "sales_encoder" && r !== "checker"),
      ).toEqual(roles);
  });

  test("analyst holds read capabilities plus tester feedback and messaging", () => {
    for (const cap of capabilitiesFor("analyst"))
      expect(
        isReadOnlyCapability(cap) ||
          cap === "issues.write" ||
          cap === "messaging.use",
      ).toBe(true);
  });
});

describe("requireCapability matrix", () => {
  test("every grant × role, no target unit", async () => {
    let checked = 0;
    for (const [cap, roles] of Object.entries(EXPECTED))
      for (const role of ROLES) {
        const want =
          role === "super_admin" || roles.includes(role) ? "ok" : "forbidden";
        expect({
          cap,
          role,
          got: await outcome(requireCapability(ctxFor(role), cap)),
        }).toEqual({ cap, role, got: want });
        checked++;
      }
    expect(checked).toBe(Object.keys(EXPECTED).length * ROLES.length);
  });

  // Loosened (jc): office roles (admin, operations, manager, approver, viewer) are company-wide
  // like super_admin and analyst; only sales stays limited to its own branch.
  test("every grant × role with an out-of-scope target: only sales is held to its branch", async () => {
    resetHooks();
    for (const [cap, roles] of Object.entries(EXPECTED))
      for (const role of ROLES) {
        const holds = role === "super_admin" || roles.includes(role);
        const want = !holds
          ? "forbidden"
          : !["sales", "checker"].includes(role)
            ? "ok"
            : "out_of_scope";
        expect({
          cap,
          role,
          got: await outcome(
            requireCapability(ctxFor(role), cap, "unit-elsewhere"),
          ),
        }).toEqual({
          cap,
          role,
          got: want,
        });
      }
  });

  test("in-scope target goes through the unitInScope hook", async () => {
    setHooks({
      unitInScope: async (_db, actor, unit) =>
        unit === "child-of-a" && actor.orgUnitId === "unit-a",
    });
    expect(
      await outcome(
        requireCapability(ctxFor("manager"), "mcp.approve", "child-of-a"),
      ),
    ).toBe("ok");
    // Loosened (jc): a manager is company-wide; sales still goes through the hook.
    expect(
      await outcome(
        requireCapability(ctxFor("manager"), "mcp.approve", "unit-z"),
      ),
    ).toBe("ok");
    expect(
      await outcome(requireCapability(ctxFor("sales"), "mcp.plan", "unit-z")),
    ).toBe("out_of_scope");
    expect(
      await outcome(
        requireCapability(ctxFor("sales", null), "mcp.plan", "child-of-a"),
      ),
    ).toBe("no_scope");
    resetHooks();
  });

  test("anonymous and unknown capability", async () => {
    expect(
      await outcome(requireCapability({ db: null, actor: null }, "org.read")),
    ).toBe("unauthenticated");
    expect(await outcome(requireCapability(ctxFor("admin"), "made.up"))).toBe(
      "internal",
    );
  });

  test("legacy scope helpers", async () => {
    resetHooks();
    // Loosened (jc): company-wide roles pass the legacy scope helpers too; sales does not.
    expect(
      await outcome(requireScopedRole(ctxFor("admin"), ["admin"], "elsewhere")),
    ).toBe("ok");
    expect(
      await outcome(requireScopedRole(ctxFor("sales"), ["sales"], "elsewhere")),
    ).toBe("out_of_scope");
    expect(
      await outcome(requireScopedRole(ctxFor("super_admin"), [], "elsewhere")),
    ).toBe("ok");
    expect(
      await outcome(requireNationalScope(ctxFor("admin"), ["admin"])),
    ).toBe("ok");
    expect(
      await outcome(requireNationalScope(ctxFor("sales"), ["sales"])),
    ).toBe("out_of_scope");
    setHooks({ rootUnitId: async () => "unit-a" });
    expect(
      await outcome(requireNationalScope(ctxFor("admin"), ["admin"])),
    ).toBe("ok");
    expect(
      await outcome(requireNationalScope(ctxFor("sales"), ["admin"])),
    ).toBe("forbidden");
    resetHooks();
  });
});
