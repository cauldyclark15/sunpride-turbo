-- SP-0419: receive first; an unproven phone clock is never posting authority.
create table phone_save_anchors (
  id uuid primary key,
  device_id uuid not null references registered_devices(id),
  key_id text not null,
  observed_at timestamptz not null default clock_timestamp()
);
create trigger phone_save_anchors_retained before update or delete on phone_save_anchors for each row execute function guard_phone_upload_history();
create table phone_save_witnesses (
  device_id uuid not null references registered_devices(id),
  client_op_id uuid not null,
  payload_hash text not null,
  key_id text not null,
  actor jsonb not null,
  received_at timestamptz not null default clock_timestamp(),
  primary key(device_id,client_op_id)
);
create trigger phone_save_witnesses_retained before update or delete on phone_save_witnesses for each row execute function guard_phone_upload_history();
create table phone_work_reviews (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references registered_devices(id),
  client_op_id uuid not null,
  cutoff_id uuid not null references phone_upload_cutoffs(id),
  anchor_id uuid,
  operation jsonb not null,
  payload_hash text not null,
  received_at timestamptz not null default clock_timestamp(),
  status text not null default 'pending' check(status in ('pending','approved','rejected')),
  decided_by uuid references users(id),
  decided_at timestamptz,
  reason text,
  result jsonb,
  unique(device_id,client_op_id),
  check ((status='pending' and decided_by is null and decided_at is null) or
    (status<>'pending' and decided_by is not null and decided_at is not null)),
  check(status<>'rejected' or length(trim(reason))>0)
);
create index phone_work_reviews_queue on phone_work_reviews(status,received_at,id);
create function guard_phone_work_review() returns trigger language plpgsql as $$
begin
  if tg_op='UPDATE' and old.status='pending' and new.status in ('approved','rejected') and
    (to_jsonb(old)-array['status','decided_by','decided_at','reason','result']) =
    (to_jsonb(new)-array['status','decided_by','decided_at','reason','result']) then return new; end if;
  raise exception 'Original phone work and final decisions must be retained';
end $$;
create trigger phone_work_reviews_retained before update or delete on phone_work_reviews for each row execute function guard_phone_work_review();
