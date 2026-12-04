-- SP-0275: app telemetry (shared contract v1). Events from the website, the Field and Van apps and
-- the API itself (server errors). No foreign keys: rows outlive people and are deleted after 90 days.
-- Column names are fixed by the contract; the nightly review reads this table read-only.
create table telemetry_events (
  id uuid primary key,                -- client event id (idempotency)
  received_at timestamptz not null default now(),
  ts timestamptz not null,            -- client time, clamped to received_at +/- 30 days
  app text not null check (app in ('web', 'field_android', 'van_android', 'api')),
  app_version text,
  build text,
  install_id uuid,
  session_id uuid,
  profile_id uuid,
  role text,
  branch_id uuid,                     -- org unit of the signed-in person
  type text not null,
  screen text,
  signature text,                     -- error/crash grouping key
  props jsonb not null default '{}' check (jsonb_typeof(props) = 'object'),
  platform jsonb not null default '{}' check (jsonb_typeof(platform) = 'object')
);
create index telemetry_events_received_idx on telemetry_events (received_at);
create index telemetry_events_type_received_idx on telemetry_events (type, received_at);
create index telemetry_events_signature_idx on telemetry_events (signature) where signature is not null;
create index telemetry_events_session_idx on telemetry_events (session_id);
