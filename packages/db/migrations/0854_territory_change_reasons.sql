-- SP-0271: office-maintained reasons for territory creation and changes.
-- Existing ownership, salesperson and audit reason text remains a frozen snapshot.
create table territory_change_reasons (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 120),
  sort_order integer not null,
  version integer not null default 1,
  updated_by text,
  updated_at timestamptz not null default now()
);
create unique index territory_change_reasons_name on territory_change_reasons(lower(btrim(name)));
insert into territory_change_reasons(name,sort_order) values
  ('Expansion of Coverage',1),
  ('Realignment of Territories',2),
  ('Realignment of Agents',3);
