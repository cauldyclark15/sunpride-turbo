-- SP-0323: negotiated downloads and device-bound approvals are distinct
-- projections. Keep the legacy table and its upsert contract intact during rollout.
create table fieldsync_projection_manifests (
  profile_id uuid not null references profiles(id),
  service_date date not null,
  manifest_key text not null check (manifest_key ~ '^[0-9a-f]{64}$'),
  stamp text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (profile_id, service_date, manifest_key)
);
create trigger fieldsync_projection_manifests_updated
  before update on fieldsync_projection_manifests
  for each row execute function set_updated_at();
