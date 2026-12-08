-- SP-0306: dated team names/supervisors, preserving existing teams and memberships.
create table team_versions (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references teams(id),
  name text not null,
  supervisor_profile_id uuid references profiles(id),
  effective_from timestamptz not null,
  effective_to timestamptz,
  actor_subject text not null,
  reason text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint team_versions_range_ck check (effective_to is null or effective_to >= effective_from),
  constraint team_versions_no_overlap exclude using gist (team_id with =, tstzrange(effective_from, effective_to, '[)') with &&) where (deleted_at is null)
);
create index team_versions_supervisor_idx on team_versions(supervisor_profile_id);
create trigger team_versions_updated_at before update on team_versions for each row execute function set_updated_at();

insert into team_versions(team_id,name,supervisor_profile_id,effective_from,effective_to,actor_subject,reason)
select id,name,supervisor_profile_id,effective_from,effective_to,created_by,'Existing team at supervisor history introduction' from teams;

-- Readers must resolve the effective relationship, even before a scheduled job runs.
-- The fallback supports legacy/direct seed writers only when there is no version history.
create function team_supervisor_at(team uuid, at_time timestamptz) returns uuid
language sql stable as $$
  select case when exists(select 1 from team_versions v where v.team_id=t.id and v.deleted_at is null)
    then (select v.supervisor_profile_id from team_versions v where v.team_id=t.id and v.deleted_at is null
      and v.effective_from<=at_time and (v.effective_to is null or v.effective_to>at_time))
    else t.supervisor_profile_id end
  from teams t where t.id=team
$$;
