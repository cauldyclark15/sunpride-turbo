-- SP-0317: office-maintained VAT-exempt marker for materials. No material is marked exempt here;
-- every existing and new material stays NOT exempt until national pricing staff mark it.
-- Not part of the SAP-owned read-only field set, so SAP replication never overwrites it.
alter table products add column vat_exempt boolean not null default false;
-- A changed marker changes the gross of before-VAT condition prices: fence cached phone quotes.
create constraint trigger fieldsync_product_vat_manifest after update of vat_exempt on products
  deferrable initially deferred for each row when (old.vat_exempt is distinct from new.vat_exempt)
  execute function fieldsync_invalidate_manifest('global');
