-- SP-0375: loading approval and actuals are separate from Saturday reconciliation.
-- Existing served quantities are historical quantity-only records, never retro-posted.
create table truck_week_loading (
  week_id uuid primary key references truck_weeks(id),
  number text not null unique,
  status text not null check (status in ('approved','loading','closed')),
  approved_by uuid not null references profiles(id),
  approved_at timestamptz not null default now(),
  trip_id uuid not null references van_trips(id),
  facts jsonb not null,
  closed_at timestamptz,
  updated_at timestamptz not null default now()
);
create table truck_week_loaded_lines (
  week_id uuid not null references truck_week_loading(week_id),
  product_id uuid not null references products(id),
  approved_base bigint not null check (approved_base between 0 and 100000000),
  loaded_base bigint check (loaded_base between 0 and 100000000),
  movement_id uuid references inventory_movements(id),
  loaded_by uuid references profiles(id),
  loaded_at timestamptz,
  photo_file_id uuid references files(id),
  primary key (week_id,product_id)
);
create index truck_week_loading_open on truck_week_loading(status,approved_at);
