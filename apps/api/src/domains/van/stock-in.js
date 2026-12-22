import { invalid } from "../../core/errors.js";
import { uuid } from "../org/model.js";
/** The office load remains intact. A stock-in records an independent physical confirmation,
 * including a difference, rather than silently changing a posted transfer.
 * Caller holds the authorized trip's row lock inside the signed trip.start transaction.
 * @param {any} db @param {any} trip @param {any} actor @param {any} rows */
export async function recordStockIn(db,trip,actor,rows) {
  if(rows===undefined)return; // Retained phone versions do not invent confirmation.
  if(!Array.isArray(rows))throw invalid("Check the loaded products.");
  const seen=new Set();
  for(const line of rows){
    const id=uuid(line?.productId),q=line?.confirmedBase;
    if(seen.has(id)||!Number.isSafeInteger(q)||q<0)throw invalid("Enter each loaded quantity once.");
    seen.add(id);
    const [balance]=await db`select coalesce(sum(physical_base),0)::text as quantity from inventory_balances where location_id=${trip.truck_location_id} and product_id=${id} and deleted_at is null`;
    const [product]=await db`select 1 from products where id=${id} and organization_id=${trip.organization_id}`;
    if(!product)throw invalid("Check the loaded products.");
    await db`insert into van_stock_in_lines(trip_id,product_id,confirmed_base,expected_base,confirmed_by) values(${trip.id},${id},${q},${balance.quantity},${actor.profileId})`;
  }
}
