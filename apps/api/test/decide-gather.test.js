import { expect, test } from "bun:test";
import { gather } from "../src/domains/decide/index.js";
import { Router } from "../src/core/router.js";
import { ApiError } from "../src/core/errors.js";

function gate() {
  /** @type {(value:any)=>void} */ let release = () => {};
  const promise = new Promise((resolve) => {
    release = resolve;
  });
  return { promise, release };
}
const paths = [
  "/api/v1/stock-requests/review",
  "/api/v1/van/load-differences",
  "/api/v1/inventory/transfers/list",
  "/api/v1/inventory/counts/mine",
  "/api/v1/inventory/dispositions/requests",
];
const load = (/** @type {string} */ id) => ({
  tripId: id,
  truck: "Synthetic truck",
  sellerName: "Synthetic seller",
  requestedAt: 100,
  canDecide: true,
  lines: [],
});
const actor = { role: "super_admin", userId: "fixture", profileId: "fixture" };

/** Stub only the source reads to prove orchestration, not real storage or wall-clock speed.
 * @param {any} db */
const context = (db) => ({
  // Model the tagged-query client's array binder as well as its query function.
  // Weekly settlements bind a scoped UUID array even for an unrestricted actor.
  db: Object.assign(db, {
    array: (/** @type {any[]} */ values, /** @type {string} */ _type) => values,
  }),
  actor,
  now: 100,
  url: new URL("http://127.0.0.1:5030/api/v1/decide/inbox"),
});

test("all independent sources start before any completes, preserving equal-time order", async () => {
  const router = new Router();
  const gates = paths.map(() => gate());
  /** @type {string[]} */ const started = [];
  const replies = [
    {
      rows: [
        {
          id: "stock",
          seller: "SAMPLE seller",
          status: "submitted",
          submittedAt: 100,
          lines: [],
          canDecide: true,
        },
      ],
    },
    { items: [load("first"), load("second")] },
    {
      transfers: [
        { id: "third", type: "depot_transfer", dates: { created: 100 } },
      ],
    },
    { toReview: [] },
    { requests: [{ id: "fourth", requestedAt: 100, canDecide: true }] },
  ];
  for (const [n, path] of paths.entries())
    router.get(path, async () => {
      started.push(path);
      await gates[n].promise;
      return replies[n];
    });
  const result = gather(
    router,
    context(async () => []),
    actor,
  );
  try {
    // No timing threshold: this fails if even one source waits for the first source.
    expect(started).toEqual(paths);
  } finally {
    // Complete them backwards; output ties must still keep source and row order.
    for (const g of [...gates].reverse()) g.release(undefined);
  }
  const out = await result;
  expect(out.warnings).toEqual([]);
  expect(out.items.map((i) => i.ref)).toEqual([
    "stock",
    "first",
    "second",
    "third",
    "fourth",
  ]);
});

test("a failed weekly settlement read stays visible as a redacted warning", async () => {
  const router = new Router();
  for (const path of paths)
    router.get(path, async () =>
      path === paths[0]
        ? { rows: [] }
        : path === paths[1]
          ? { items: [load("kept")] }
          : { transfers: [], toReview: [], requests: [] },
    );
  let weeklyReads = 0;
  const out = await gather(
    router,
    context(async (/** @type {TemplateStringsArray} */ sql) => {
      if (sql.join("").includes("from truck_weeks w")) {
        weeklyReads++;
        throw new Error("Private weekly settlement storage detail");
      }
      return [];
    }),
    actor,
  );
  expect(weeklyReads).toBe(1);
  expect(out.items.map((i) => i.ref)).toEqual(["kept"]);
  expect(out.warnings).toEqual([
    {
      kind: "weekly_settlement",
      message: "This list could not be read just now.",
    },
  ]);
});

test("one failed source preserves the others and returns ordered, redacted warnings", async () => {
  const router = new Router();
  router.get(paths[0], async () => ({ rows: [] }));
  router.get(paths[1], async () => ({ items: [load("kept")] }));
  router.get(paths[2], async () => {
    throw new ApiError("forbidden", 403, "Stock is hidden during your count.");
  });
  router.get(paths[3], async () => ({ toReview: [] }));
  router.get(paths[4], async () => {
    throw new Error("Internal detail must not be exposed");
  });
  const out = await gather(
    router,
    context(async () => []),
    actor,
  );
  expect(out.items.map((i) => i.ref)).toEqual(["kept"]);
  expect(out.warnings).toEqual([
    {
      kind: "transfer_variance",
      message: "Stock is hidden during your count.",
    },
    { kind: "disposition", message: "This list could not be read just now." },
  ]);
});
