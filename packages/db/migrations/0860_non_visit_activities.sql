-- SP-0318: office-owned choices; deliberately no supplied activity names.
create table non_visit_activity_definitions (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 200),
  active boolean not null default true,
  version integer not null default 1,
  updated_by text not null,
  updated_at timestamptz not null default now()
);
create unique index non_visit_activity_name on non_visit_activity_definitions(lower(name));
-- coverage_plan_slots.activity_kind remains the saved name, not a live master lookup.
