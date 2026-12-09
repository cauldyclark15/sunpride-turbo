-- SP-0326: the phone's own changes must not scan every person's capture/enrolment history.
-- Keep the response's existing separate windows: 100 edit decisions, 1000 live customer
-- states, and 100 customer decisions (including retained decisions on deleted enrolments).
create index census_captures_actor_changes_idx
  on census_captures (actor_profile_id, id) include (target_outlet_id)
  where kind='change';
create index outlet_enrolments_actor_states_idx
  on outlet_enrolments (proposed_by, updated_at desc)
  where client_request_id is not null and deleted_at is null;
create index outlet_enrolments_actor_decisions_idx
  on outlet_enrolments (proposed_by, updated_at desc)
  where client_request_id is not null and status in ('approved','rejected');

-- Rollback (manual): drop index outlet_enrolments_actor_decisions_idx;
-- drop index outlet_enrolments_actor_states_idx; drop index census_captures_actor_changes_idx;
