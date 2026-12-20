import { resolvePrice as configuredPrice } from "../orders/pricing.js";
import { priceHierarchy } from "../orders/price-hierarchy.js";
import { resolveSapPrice } from "../integration/replicas.js";
import { creditTerms } from "../integration/credit-view.js";

/** Field Route Sales uses saved office prices, never an unconfirmed channel list or a live provider.
 * Other apps retain their existing pricing contract.
 * @param {any} db @param {any} q */
export async function resolvePrice(db, q) {
  if (!q.routeSales) return configuredPrice(db, q);
  const query = { ...q, channelKey: null };
  const hierarchy = await priceHierarchy(db, query);
  return hierarchy.price ?? resolveSapPrice(db, query);
}

/** Office terms less unpaid invoices. The outlet has already been authorized by the caller.
 * Lock its terms in the operation transaction to serialize concurrent credit sales.
 * @param {any} db @param {string} outletId @param {number} at */
export async function routeCredit(db, outletId, at) {
  await db`select id from outlet_credit_terms where outlet_id=${outletId} and deleted_at is null for update`;
  const terms = await creditTerms(db, outletId, at);
  if (!terms || terms.currency !== "PHP") return null;
  const [balance] =
    await db`select coalesce(sum(greatest(0,s.total_centavos-coalesce((select sum(p.amount_centavos) from van_payments p left join fiscal_tender_confirmations c on c.payment_id=p.id where p.sale_id=s.id and p.kind='collection' and c.decision is distinct from 'rejected'),0))),0)::text as unpaid
    from van_sales s where s.outlet_id=${outletId} and s.receipt->'payment'->>'kind'='credit' and not exists(select 1 from van_sale_voids v where v.sale_id=s.id)`;
  const available = BigInt(terms.credit_limit_minor) - BigInt(balance.unpaid);
  return {
    termsDays: terms.terms_days,
    availableMinor: String(available > 0n ? available : 0n),
  };
}
