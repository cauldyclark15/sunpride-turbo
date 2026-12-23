import { routeBase } from "./route-format";
import type { OfficeAuditLine } from "./office-week";

/** Checker count is the total found, not a second count of stock left on the van. */
export function officeCountLines(
  lines: OfficeAuditLine[],
  counts: Record<string, string>,
  remaining: Record<string, string>,
  reasons: Record<string, string>,
) {
  return lines.map((line) => {
    const count = counts[line.productId]?.trim() ?? "";
    const left = remaining[line.productId]?.trim() || "0";
    if (!/^\d+(?:\.\d+)?$/.test(count)) throw new Error("Count every product.");
    if (!/^\d+(?:\.\d+)?$/.test(left))
      throw new Error("Check the stock left on the van.");
    const countedBase = Number(routeBase(count, line.quantityScale));
    const remainingBase = Number(routeBase(left, line.quantityScale));
    if (remainingBase > countedBase)
      throw new Error("Left on van cannot exceed the checker count.");
    return {
      productId: line.productId,
      countedBase: countedBase - remainingBase,
      unsoldBase: 0,
      damagedBase: 0,
      expiredBase: 0,
      customerReturnsBase: line.customerReturnsBase ?? 0,
      empties: line.empties ?? 0,
      remainingBase,
      reason: reasons[line.productId] ?? line.reason ?? "",
    };
  });
}
