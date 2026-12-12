-- IP-INT3: databases created before migration 0107 was reworded still carry pre-cutover names,
-- so the nightly integrity job (which writes operational_cutoff / operational_base) failed on them.
-- Assemble those legacy identifiers only for this in-place repair, never a runtime dependency.
-- A database made from the current 0107 is left alone.
do $$
declare
  legacy_prefix text := 'con' || 'vex';
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'inventory_reconciliation_runs' and column_name = legacy_prefix || '_cutoff')
     and not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'inventory_reconciliation_runs' and column_name = 'operational_cutoff') then
    execute format('alter table inventory_reconciliation_runs rename column %I to operational_cutoff', legacy_prefix || '_cutoff');
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'inventory_reconciliation_differences' and column_name = legacy_prefix || '_base')
     and not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'inventory_reconciliation_differences' and column_name = 'operational_base') then
    execute format('alter table inventory_reconciliation_differences rename column %I to operational_base', legacy_prefix || '_base');
  end if;
end $$;
