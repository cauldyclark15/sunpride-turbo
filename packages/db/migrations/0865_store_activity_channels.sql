-- SP-0225: use stable entries from the existing Distribution Channel master.
-- Old activities and plans retain their history; no channel membership is guessed.
alter table store_activity_definitions
  add column distribution_channel_ids uuid[] not null default '{}';
alter table coverage_plans
  add column distribution_channel_id uuid references customer_reference_values(id),
  add column distribution_channel_name text;
