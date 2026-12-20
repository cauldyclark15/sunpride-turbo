import { outletFor, tripFor } from "./access.js";
import { assertNotCounted, payment } from "./facts.js";
import { configuredTender } from "../fiscal/tenders.js";
import { integer, uuid, refuse, text } from "./model.js";

/** Unpaid invoices from earlier trips, authorized independently from the store list.
 * @param {any} db @param {any} actor @param {any[]} customers */
export async function routeReceivables(db, actor, customers) {
  if (!customers.length) return [];
  const ids = /** @type {string[]} */ ([]);
  const aliases = new Map();
  for (const customer of customers) {
    const id = (await outletFor(db, actor, customer.outletId)).id;
    ids.push(id);
    aliases.set(id, customer.outletId);
  }
  const invoices =
    await db`select s.id,s.trip_id,s.outlet_id,s.receipt_number,s.total_centavos,s.receipt,s.created_at,
    (s.total_centavos-coalesce((select sum(p.amount_centavos) from van_payments p left join fiscal_tender_confirmations c on c.payment_id=p.id where p.sale_id=s.id and p.kind='collection' and c.decision is distinct from 'rejected'),0))::text as remaining
    from van_sales s join van_trips t on t.id=s.trip_id where s.outlet_id in ${db(ids)} and t.salesperson_profile_id=${actor.profileId}
    and s.receipt->'payment'->>'kind'='credit' and not exists(select 1 from van_sale_voids v where v.sale_id=s.id)
    order by s.created_at,s.id limit 5001`;
  if (invoices.length > 5000)
    refuse("Too many unpaid bills. Ask the office for help.");
  const result = [];
  for (const invoice of invoices) {
    await tripFor(db, actor, invoice.trip_id, "van.read");
    if (BigInt(invoice.remaining) <= 0n) continue;
    result.push({
      saleId: invoice.id,
      outletId: aliases.get(invoice.outlet_id) ?? invoice.outlet_id,
      number: invoice.receipt_number,
      customerName: invoice.receipt.customer.name,
      totalMinor: String(invoice.total_centavos),
      remainingMinor: invoice.remaining,
      currency: "PHP",
    });
  }
  return result;
}

/** Collection belongs to today's cash bag, but may settle a retained earlier invoice.
 * Never creates a sale or a stock movement, and never waits for SAP or a printer.
 * @param {any} db @param {any} trip @param {any} actor @param {any} device @param {any} p */
export async function collectRouteInvoice(db, trip, actor, device, p) {
  await assertNotCounted(db, trip.id);
  if (device.app !== "field-android" || trip.status !== "active")
    refuse("Tap Start day before collecting.");
  const [invoice] =
    await db`select * from van_sales where id=${uuid(p.saleId)} for update`;
  if (!invoice || invoice.receipt?.payment?.kind !== "credit")
    refuse("Choose an unpaid bill. Then tap Collect.");
  await tripFor(db, actor, invoice.trip_id, "van.read");
  const outlet = await outletFor(db, actor, invoice.outlet_id);
  if (p.outletId && (await outletFor(db, actor, p.outletId)).id !== outlet.id)
    refuse("Bill belongs to another store. Choose again.", "out_of_scope");
  if (
    (await db`select 1 from van_sale_voids where sale_id=${invoice.id}`).length
  )
    refuse("Bill was cancelled. Choose another bill.");
  const amount = integer(p.amountMinor, true);
  const tender = await configuredTender(db, trip.org_unit_id, p, p.deviceTime);
  if (tender.kind === "credit")
    refuse("Choose cash or GCash for this payment.");
  const [paid] =
    await db`select coalesce(sum(p.amount_centavos),0)::text as n from van_payments p left join fiscal_tender_confirmations c on c.payment_id=p.id where p.sale_id=${invoice.id} and p.kind='collection' and c.decision is distinct from 'rejected'`;
  if (BigInt(paid.n) + amount > BigInt(invoice.total_centavos))
    refuse("Amount exceeds the balance. Enter a smaller amount.");
  const id = await payment(
    db,
    trip,
    { ...p, receiptNumber: text(p.receiptNumber, 150) },
    "collection",
    invoice.id,
  );
  return { entityId: id };
}
