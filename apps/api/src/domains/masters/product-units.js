/** Request-local unit facts for an already authorized, bounded product roster.
 * Keep the original per-product/per-pair limits; never truncate the whole roster.
 * Reads run on the caller's transaction, not concurrently on a second connection.
 * @param {any} db @param {any[]} products @param {number} at */
export async function productUnits(db, products, at) {
  /** @type {Map<string,any>} */ const bases = new Map();
  /** @type {Map<string,any[]>} */ const selling = new Map();
  /** @type {Map<string,any[]>} */ const conversions = new Map();
  if (!products.length) return { bases, selling, conversions };
  const ids = products.map((p) => p.id);
  // Catalogue metadata historically accepts an inactive/deleted base; the Field
  // baseUom DTO separately excludes deleted bases. Preserve both contracts.
  for (const row of await db`select p.id as product_id,u.* from products p
    join units_of_measure u on u.id=p.base_uom_id where p.id in ${db(ids)}`)
    bases.set(row.product_id, row);
  for (const row of await db`select p.id as product_id,s.* from products p
    cross join lateral (
      select u.*,ps.ordinal from product_selling_uoms ps join units_of_measure u on u.id=ps.uom_id
      where ps.product_id=p.id and ps.deleted_at is null and u.deleted_at is null and u.active
      order by ps.ordinal limit 101
    ) s where p.id in ${db(ids)} order by p.id,s.ordinal`) {
    const rows = selling.get(row.product_id) ?? [];
    rows.push(row);
    selling.set(row.product_id, rows);
  }
  for (const row of await db`select pair.product_id as requested_product_id,pair.from_uom_id as requested_uom_id,c.*
    from (
      select distinct p.id as product_id,p.base_uom_id,u.id as from_uom_id from products p
      cross join lateral (
        select u.id from product_selling_uoms ps join units_of_measure u on u.id=ps.uom_id
        where ps.product_id=p.id and ps.deleted_at is null and u.deleted_at is null and u.active
        order by ps.ordinal limit 101
      ) u where p.id in ${db(ids)}
    ) pair cross join lateral (
      select * from uom_conversions c where (c.product_id=pair.product_id or c.product_id is null)
        and c.from_uom_id=pair.from_uom_id and c.to_uom_id=pair.base_uom_id and c.active and c.deleted_at is null
        and c.effective_from<=${new Date(at)} and (c.effective_to is null or c.effective_to>${new Date(at)})
      order by c.product_id nulls last limit 3
    ) c order by pair.product_id,pair.from_uom_id,c.product_id nulls last`) {
    const key = `${row.requested_product_id}:${row.requested_uom_id}`;
    const rows = conversions.get(key) ?? [];
    rows.push(row);
    conversions.set(key, rows);
  }
  return { bases, selling, conversions };
}
