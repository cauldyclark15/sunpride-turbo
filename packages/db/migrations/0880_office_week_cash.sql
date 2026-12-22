-- SP-0383: actual cash received at the office, separate from the phone's count.
create table if not exists truck_week_cash_receipts (
  id uuid primary key default gen_random_uuid(),
  week_id uuid not null references truck_weeks(id),
  received_by uuid not null references profiles(id),
  expected_minor bigint not null,
  received_minor bigint not null check(received_minor >= 0),
  note text not null default '',
  created_at timestamptz not null default now()
);
create or replace trigger truck_week_cash_receipts_immutable before update or delete on truck_week_cash_receipts for each row execute function fiscal_immutable();
