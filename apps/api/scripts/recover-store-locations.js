#!/usr/bin/env bun
import { createDb } from "@sunpride/db/client";
import { createApp } from "../src/core/app.js";
import { ApiError } from "../src/core/errors.js";
import { recoverStoreLocationRefusal } from "../src/core/sync.js";
import { isUuid } from "../src/core/util.js";
import { install as org } from "../src/domains/org/index.js";
import { install as masters } from "../src/domains/masters/index.js";

// Operator-only: no new phone build, sign-in, uninstall, or phone-storage changes.
// DATABASE_URL is supplied by the release owner, never accepted in argv or printed.
const args = process.argv.slice(2);
if (
  args[0] !== "--apply" ||
  args.length < 2 ||
  args.length > 21 ||
  !args.slice(1).every(isUuid)
) {
  console.error(
    "Usage: bun scripts/recover-store-locations.js --apply <refusal UUID> [<refusal UUID> ...] (maximum 20)",
  );
  process.exit(2);
}
if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is required.");
  process.exit(2);
}
const db = createDb(process.env.DATABASE_URL, { max: 1 });
try {
  // Install the exact normal operation and replay guard; do not start a listener or scheduler.
  createApp({
    db,
    dbUrl: process.env.DATABASE_URL,
    installers: [org, masters],
  });
  for (const id of new Set(args.slice(1))) {
    try {
      const result = await recoverStoreLocationRefusal(db, id);
      console.log(JSON.stringify(result));
      if (!["applied", "duplicate"].includes(result.status))
        process.exitCode = 1;
    } catch (e) {
      // Driver messages can contain credentials. Only allowlisted application errors leave this process.
      console.error(
        JSON.stringify({
          refusalId: id,
          error: e instanceof ApiError ? e.code : "internal",
        }),
      );
      process.exitCode = 1;
    }
  }
} finally {
  await db.close();
}
