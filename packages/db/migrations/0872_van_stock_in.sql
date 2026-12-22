-- SP-0383: retain the salesman's stock-in alongside, not instead of, the office load.
create table van_stock_in_lines (
  trip_id uuid not null references van_trips(id),
  product_id uuid not null references products(id),
  confirmed_base bigint not null check(confirmed_base>=0),
  expected_base bigint not null,
  confirmed_by uuid not null references profiles(id),
  created_at timestamptz not null default now(),
  primary key(trip_id,product_id)
);
create trigger van_stock_in_immutable before update or delete on van_stock_in_lines for each row execute function fiscal_immutable();
