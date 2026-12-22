-- SP-0400: classification is metadata, never a financial/master-data edit.
-- Do not backfill: existing records must be reviewed by a person.
create table record_data_labels (
  record_type text not null,
  record_id uuid not null,
  data_kind text not null check (data_kind in ('live','test')),
  marked_by uuid references profiles(id),
  marked_at timestamptz not null default now(),
  primary key (record_type,record_id)
);
create index record_data_labels_kind on record_data_labels(record_type,data_kind,record_id);
create table record_data_label_events (
  id uuid primary key default gen_random_uuid(),
  record_type text not null,
  record_id uuid not null,
  before_kind text check (before_kind in ('live','test')),
  after_kind text not null check (after_kind in ('live','test')),
  actor_profile_id uuid not null references profiles(id),
  created_at timestamptz not null default now()
);
create index record_data_label_events_record on record_data_label_events(record_type,record_id,created_at);

-- Every insertion path (office, upload, phone sync) gets the same suggestion.
-- It does not infer anything from names, seed ownership, source or linked records.
create function suggest_live_record_data() returns trigger language plpgsql as $$
begin
  insert into record_data_labels(record_type,record_id,data_kind)
    values(TG_TABLE_NAME,NEW.id,'live') on conflict do nothing;
  return NEW;
end $$;
do $$ declare t text; begin
  foreach t in array array['outlets','customers','store_customers','products',
    'price_lists','price_list_lines','price_conditions','profiles','orders',
    'van_sales','van_returns','van_payments','store_sales','field_collections',
    'inventory_movements','field_cash_remittances','van_cash_remittances'] loop
    execute format('create trigger suggest_live_record_data after insert on %I for each row execute function suggest_live_record_data()',t);
  end loop;
end $$;

-- A bounded office review reads the original identities; no duplicated business facts.
create view record_data_catalog as
select 'outlets'::text record_type,id,name,code,created_at from outlets where deleted_at is null
union all select 'customers',id,name,code,created_at from customers where deleted_at is null
union all select 'store_customers',id,name,phone,created_at from store_customers
union all select 'products',id,name,code,created_at from products where deleted_at is null
union all select 'price_lists',id,name,code,created_at from price_lists where deleted_at is null
union all select 'price_list_lines',l.id,concat(p.name,' / ',l.uom),concat(pl.code,' · ',l.unit_price_minor::numeric/100,' ',pl.currency,' · ',l.effective_from::date),l.created_at
  from price_list_lines l left join products p on p.id=l.product_id left join price_lists pl on pl.id=l.price_list_id where l.deleted_at is null
union all select 'price_conditions',c.id,concat(p.name,' / ',c.uom),concat(c.combination,' · ',coalesce(o.name,c.price_list_code,c.plant_code,''),' · ',c.sales_org_code,' / ',c.distribution_channel_code,' · ',c.unit_price_minor::numeric/100,' PHP · ',c.effective_from::date),c.created_at
  from price_conditions c left join products p on p.id=c.product_id left join outlets o on o.id=c.outlet_id where c.deleted_at is null
union all select 'profiles',id,name,email,created_at from profiles where deleted_at is null
union all select 'orders',id,order_number,customer_code,created_at from orders where deleted_at is null
union all select 'van_sales',id,receipt_number,customer_code,created_at from van_sales
union all select 'van_returns',id,return_number,trip_id::text,created_at from van_returns
union all select 'van_payments',id,concat(kind,' · ',method),id::text,created_at from van_payments
union all select 'store_sales',id,receipt_number,order_id::text,created_at from store_sales
union all select 'field_collections',id,reference,concat(amount_minor::numeric/100,' ',currency),created_at from field_collections where deleted_at is null
union all select 'inventory_movements',id,movement_number,movement_type,created_at from inventory_movements
union all select 'field_cash_remittances',id,reference_number,'Cash remittance',submitted_at from field_cash_remittances
union all select 'van_cash_remittances',id,coalesce(to_jsonb(r)->>'reference',id::text),'Van cash remittance',created_at from van_cash_remittances r;
