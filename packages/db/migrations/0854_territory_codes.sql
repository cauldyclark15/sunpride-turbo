-- SP-0270: permanent territory references allocated by the org command.
-- Existing territory references and their dependent records are unchanged.
create table territory_code_counters (
  organization_id text primary key,
  last_value bigint not null check (last_value > 0)
);
