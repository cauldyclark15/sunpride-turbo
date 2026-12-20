-- SP-0380: a salesman confirms actual loading and the independent closing count.
-- Existing inventory movements, checker signatures and cash receipts remain authoritative.
create table route_day_stock_sheets (
  trip_id uuid primary key references van_trips(id),
  week_id uuid not null references truck_weeks(id),
  lines jsonb not null check(jsonb_typeof(lines)='array'),
  created_at timestamptz not null default now()
);
create trigger route_day_stock_sheets_immutable before update or delete on route_day_stock_sheets for each row execute function fiscal_immutable();
create table route_day_confirmations (
  id uuid primary key,
  trip_id uuid not null references van_trips(id),
  kind text not null check(kind in ('stock_in','audit','cash_handover')),
  profile_id uuid not null references profiles(id),
  device_id uuid not null references registered_devices(id),
  captured_at timestamptz not null,
  facts jsonb not null
);
create unique index route_day_confirmation_once on route_day_confirmations(trip_id,kind) where kind<>'audit';
create unique index route_day_audit_once on route_day_confirmations(trip_id,(facts->>'checkId')) where kind='audit';
create trigger route_day_confirmations_immutable before update or delete on route_day_confirmations for each row execute function fiscal_immutable();

-- Collection is a store activity even when there is no sale on that visit.
update call_flow_definitions set effective_to=now() where channel_profile='route_sales' and effective_to is null;
insert into call_flow_definitions(channel_profile,version,label,steps,effective_from,published_by,source)
select 'route_sales',version+1,label,
  (select jsonb_agg(case when step->>'adapter'='payment' then jsonb_set(step,'{condition}','"always"'::jsonb) else step end order by ordinal)
   from jsonb_array_elements(steps) with ordinality as items(step,ordinal)),
  now(),'system:wave1','wave1_default'
from call_flow_definitions where channel_profile='route_sales' order by version desc limit 1;
