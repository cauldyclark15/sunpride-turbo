import { tx } from "@sunpride/db/client";
import {
  conditionInput,
  parseConditionCsv,
} from "@sunpride/import-templates/price-conditions";
import { actorFor } from "../../core/context.js";
import { ApiError } from "../../core/errors.js";
import { sha256Hex } from "../../core/util.js";
import {
  authorizeConditions,
  officeConditions,
} from "./condition-authority.js";
import { command, notify } from "./service.js";
import { ORGANIZATION } from "./validation.js";

/** Recheck both authority and price ownership before an idempotent receipt too. @param {any} c */
async function authorize(c) {
  await authorizeConditions(c);
  officeConditions(c);
}

/** The real writer checks each row in a savepoint, including overlaps with earlier file rows.
 * The enclosing savepoint rolls back all prices/audits/sync changes for previews or any bad row.
 * @param {any} c @param {unknown} csv @param {boolean} preview @param {(c:any,b:any)=>Promise<any>} save */
async function upload(c, csv, preview, save) {
  const parsed = parseConditionCsv(csv);
  const errors = new Map(parsed.errors.map((e) => [e.rowNumber, e.message]));
  /** @type {{rowNumber:number,materialCode:string,status:string,message:string}[]} */ const rows =
    [];
  const rollback = new Error("price upload preview rollback");
  await c.db`select pg_advisory_xact_lock(hashtextextended('orders:pricing',0))`;
  try {
    await c.db.savepoint(async (/** @type {any} */ db) => {
      for (const row of parsed.rows) {
        let message = errors.get(row.rowNumber) ?? "";
        if (!message) {
          try {
            /** @type {any} */ let input;
            try {
              input = conditionInput(row.values);
            } catch (e) {
              throw new ApiError(
                "invalid_request",
                400,
                e instanceof Error ? e.message : "Check this row.",
              );
            }
            await db.savepoint(async (/** @type {any} */ one) => {
              if (input.combination === "customer") {
                const matches =
                  await one`select id from outlets where organization_id=${ORGANIZATION} and code=${input.customerCode} and deleted_at is null limit 2`;
                if (matches.length !== 1)
                  throw new ApiError(
                    "invalid_request",
                    400,
                    "Customer code was not found. Use the code shown in Customers.",
                  );
                input.outletId = matches[0].id;
              }
              await save({ ...c, db: one }, input);
            });
          } catch (e) {
            if (!(e instanceof ApiError) || e.status >= 500 || e.status === 403)
              throw e;
            message = e.message;
          }
        }
        rows.push({
          rowNumber: row.rowNumber,
          materialCode: row.values.material_code,
          status: message ? "fix" : "ready",
          message: message || "Ready to upload",
        });
      }
      if (
        preview ||
        parsed.errors.length ||
        rows.some((r) => r.status === "fix")
      )
        throw rollback;
    });
  } catch (e) {
    if (e !== rollback) throw e;
  }
  const fileErrors = parsed.errors.filter(
    (e) => !parsed.rows.some((r) => r.rowNumber === e.rowNumber),
  );
  const ok =
    !fileErrors.length &&
    rows.length > 0 &&
    rows.every((r) => r.status === "ready");
  return {
    ok,
    rows,
    fileErrors,
    total: rows.length,
    imported: !preview && ok ? rows.length : 0,
  };
}

/** @param {any} router @param {(c:any,b:any)=>Promise<any>} save */
export function installConditionUploadRoutes(router, save) {
  router.post(
    "/api/v1/pricing/conditions/upload-preview",
    async (/** @type {any} */ c) => {
      return tx(c.db, async (db) => {
        const actor = c.actor ? await actorFor(db, c.actor.userId) : null;
        if (!actor)
          throw new ApiError("unauthenticated", 401, "Sign in to continue");
        const cc = { ...c, db, actor };
        await authorize(cc);
        await db`select set_config('sunpride.actor',${actor.userId},true)`;
        return upload(cc, c.body?.csv, true, save);
      });
    },
  );
  router.post(
    "/api/v1/pricing/conditions/upload",
    async (/** @type {any} */ c) => {
      // Identity belongs to the exact file, not its name or a browser-supplied hash.
      const csv = c.body?.csv;
      if (typeof csv !== "string")
        throw new ApiError("invalid_request", 400, "Choose a CSV file first.");
      const b = { csv, idempotencyKey: `conditions-file:${sha256Hex(csv)}` };
      const result = await command(
        c,
        "condition.upload",
        b,
        authorize,
        async (cc) => {
          const report = await upload(cc, csv, false, save);
          if (!report.ok)
            throw new ApiError(
              "invalid_price_file",
              422,
              "Nothing was uploaded. Correct the marked rows and check the file again.",
              false,
              { details: { report } },
            );
          return report;
        },
      );
      await notify(c);
      return result;
    },
  );
}
