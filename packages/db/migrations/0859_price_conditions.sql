-- SP-0317: additive office conditions. No existing prices or customers are changed.
alter table customer_profiles add column price_list_code text;

create table price_conditions (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null,
  vat_basis text not null check (vat_basis in ('inclusive','exclusive')),
  sales_org_code text not null,
  distribution_channel_code text not null,
  combination text not null check (combination in ('customer','price_list','general','plant')),
  outlet_id uuid references outlets(id),
  price_list_code text,
  plant_code text,
  product_id uuid not null references products(id),
  uom text not null,
  unit_price_minor bigint not null check (unit_price_minor between 0 and 99999999999999),
  currency text not null default 'PHP' check (currency='PHP'),
  source text not null check (source in ('office','sample')),
  effective_from timestamptz not null,
  effective_to timestamptz,
  created_by text not null,
  updated_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  change_seq bigint not null default nextval('change_seq'),
  check (effective_to is null or effective_to >= effective_from),
  check (
    (combination='customer' and outlet_id is not null and price_list_code is null and plant_code is null) or
    (combination='price_list' and outlet_id is null and price_list_code is not null and plant_code is null) or
    (combination='general' and outlet_id is null and price_list_code is null and plant_code is null) or
    (combination='plant' and outlet_id is null and price_list_code is null and plant_code is not null)
  ),
  exclude using gist (
    organization_id with =, vat_basis with =, sales_org_code with =, distribution_channel_code with =,
    combination with =, (coalesce(outlet_id::text,price_list_code,plant_code,'')) with =,
    product_id with =, uom with =, tstzrange(effective_from,effective_to,'[)') with &&
  ) where (deleted_at is null)
);
create index price_conditions_lookup on price_conditions(organization_id,sales_org_code,distribution_channel_code,product_id,uom,vat_basis);
create index price_conditions_change_seq on price_conditions(change_seq);
create trigger price_conditions_bump before update on price_conditions for each row execute function bump_change_seq();
create constraint trigger fieldsync_condition_manifest after insert or update or delete on price_conditions
  deferrable initially deferred for each row execute function fieldsync_invalidate_manifest('global');
-- Profile changes fence cached customer price quotes too, including office-only assignment writes.
create constraint trigger fieldsync_customer_pricing_manifest after insert or update or delete on customer_profiles
  deferrable initially deferred for each row execute function fieldsync_invalidate_manifest('global');
