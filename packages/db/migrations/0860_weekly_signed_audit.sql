-- SP-0376: independent phone count and immutable signed weekly settlement.
alter table profiles drop constraint profiles_role_check;
alter table profiles add constraint profiles_role_check check(role in ('super_admin','admin','operations','manager','approver','sales','analyst','viewer','distributor','agency','checker','sales_encoder'));
alter table access_invitations drop constraint access_invitations_role_check;
alter table access_invitations add constraint access_invitations_role_check check(role in ('super_admin','admin','operations','manager','approver','sales','analyst','viewer','distributor','agency','checker','sales_encoder'));
alter table employee_assignments drop constraint employee_assignments_role_check;
alter table employee_assignments add constraint employee_assignments_role_check check(role in ('super_admin','admin','operations','manager','approver','sales','analyst','viewer','distributor','agency','checker','sales_encoder'));

alter table truck_weeks add column salesman_signature jsonb;
create table truck_week_checks (
  id uuid primary key default gen_random_uuid(),
  week_id uuid not null references truck_weeks(id),
  checker_id uuid not null references profiles(id),
  signature jsonb not null,
  basis_hash text not null,
  facts jsonb not null,
  created_at timestamptz not null default now()
);
create index truck_week_checks_week on truck_week_checks(week_id,created_at desc,id);
create trigger truck_week_checks_immutable before update or delete on truck_week_checks for each row execute function fiscal_immutable();
create table truck_week_locks (
  week_id uuid primary key references truck_weeks(id),
  check_id uuid not null references truck_week_checks(id),
  manager_id uuid not null references profiles(id),
  signature jsonb not null,
  content_hash text not null,
  facts jsonb not null,
  created_at timestamptz not null default now()
);
create trigger truck_week_locks_immutable before update or delete on truck_week_locks for each row execute function fiscal_immutable();
create table truck_week_amendments (
  id uuid primary key default gen_random_uuid(),
  week_id uuid not null references truck_week_locks(week_id),
  actor_id uuid not null references profiles(id),
  note text not null check(length(btrim(note)) between 1 and 500),
  created_at timestamptz not null default now()
);
create trigger truck_week_amendments_immutable before update or delete on truck_week_amendments for each row execute function fiscal_immutable();
-- A remittance may account for only one signed week.
create table truck_week_remittances (
  remittance_id uuid primary key references field_cash_remittances(id),
  week_id uuid not null references truck_week_locks(week_id)
);
create trigger truck_week_remittances_immutable before update or delete on truck_week_remittances for each row execute function fiscal_immutable();
create function truck_week_locked() returns trigger language plpgsql as $$
begin
  if exists(select 1 from truck_week_locks where week_id=old.id) then
    raise exception 'Signed week is locked; append an amendment';
  end if;
  if tg_op='DELETE' then return old; else return new; end if;
end $$;
create trigger truck_week_locked before update or delete on truck_weeks for each row execute function truck_week_locked();
create function truck_week_line_locked() returns trigger language plpgsql as $$
begin
  if exists(select 1 from truck_week_locks where week_id=coalesce(new.week_id,old.week_id)) then
    raise exception 'Signed week is locked; append an amendment';
  end if;
  if tg_op='DELETE' then return old; else return new; end if;
end $$;
create trigger truck_week_line_locked before insert or update or delete on truck_week_lines for each row execute function truck_week_line_locked();
