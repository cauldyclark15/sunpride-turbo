-- Wave 1: an immutable phone reference resolves to the existing enrollment authority.
-- Approval/completeness remain separate from cash selling; no accounting code is invented.
create table if not exists route_store_captures (
  client_outlet_id uuid primary key,
  outlet_id uuid not null unique references outlets(id),
  profile_id uuid not null references profiles(id),
  device_id uuid not null references registered_devices(id),
  trip_id uuid not null references van_trips(id),
  captured_request jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists route_store_captures_profile_device on route_store_captures(profile_id,device_id);
