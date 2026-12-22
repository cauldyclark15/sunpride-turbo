-- SP-0419: an office withdrawal ends access, not ownership of work already saved.
-- Frozen authorization is used only by the signed upload-only route, never by reads.
create table phone_upload_cutoffs (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references registered_devices(id),
  user_id uuid not null references users(id),
  profile_id uuid not null,
  app text not null,
  key_id text not null,
  credential_id text not null,
  public_key_spki text not null,
  actor jsonb not null,
  eligible_from timestamptz not null default '-infinity',
  cutoff_at timestamptz not null default clock_timestamp(),
  reason text not null check (reason in ('phone_paused','phone_removed','person_inactive')),
  resumed_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index phone_upload_cutoffs_open on phone_upload_cutoffs(device_id) where resumed_at is null;
create index phone_upload_cutoffs_history on phone_upload_cutoffs(device_id,cutoff_at);

create function keep_phone_upload_cutoff(d jsonb, p jsonb, why text) returns void language plpgsql as $$
begin
  if d->>'app' not in ('field-android','van-android') or d->>'credential_id' is null
    or p->>'user_id' is null or d->>'bound_subject' is distinct from p->>'user_id' then return; end if;
  insert into phone_upload_cutoffs(device_id,user_id,profile_id,app,key_id,credential_id,public_key_spki,actor,eligible_from,reason)
  values ((d->>'id')::uuid,(p->>'user_id')::uuid,(p->>'id')::uuid,d->>'app',d->>'key_id',d->>'credential_id',d->>'public_key_spki',
    jsonb_build_object('userId',p->>'user_id','profileId',p->>'id','subject',p->>'user_id','role',p->>'role',
      'orgUnitId',p->>'org_unit_id','name',p->>'name','scopeEpoch',p->>'scope_epoch','selling',p->'selling'),
    coalesce((select max(resumed_at) from phone_upload_cutoffs where device_id=(d->>'id')::uuid),'-infinity'::timestamptz),why)
  on conflict (device_id) where resumed_at is null do nothing;
end $$;

create function capture_phone_upload_cutoff() returns trigger language plpgsql as $$
declare d record; p jsonb;
begin
  if tg_table_name='registered_devices' then
    if old.status='active' and new.status in ('suspended','revoked') then
      select to_jsonb(pr) into p from profiles pr where pr.id=old.profile_id;
      perform keep_phone_upload_cutoff(to_jsonb(old),p,case when new.status='suspended' then 'phone_paused' else 'phone_removed' end);
    end if;
  elsif tg_table_name='profiles' then
    if old.status='active' and (new.status<>'active' or (old.deleted_at is null and new.deleted_at is not null)) then
      for d in select * from registered_devices where profile_id=old.id loop
        perform keep_phone_upload_cutoff(to_jsonb(d),to_jsonb(old),'person_inactive');
      end loop;
    end if;
  elsif old.disabled_at is null and new.disabled_at is not null then
    for d in select rd.* from registered_devices rd join profiles pr on pr.id=rd.profile_id where pr.user_id=old.id loop
      select to_jsonb(pr) into p from profiles pr where pr.id=d.profile_id;
      perform keep_phone_upload_cutoff(to_jsonb(d),p,'person_inactive');
    end loop;
  end if;
  -- A later genuine reinstatement opens a new recording interval, without authorizing
  -- anything captured during the intervening disabled interval.
  update phone_upload_cutoffs c set resumed_at=clock_timestamp()
    from registered_devices rd join profiles pr on pr.id=rd.profile_id join users u on u.id=pr.user_id
    where c.device_id=rd.id and c.resumed_at is null and rd.status='active'
      and pr.status='active' and pr.deleted_at is null and u.disabled_at is null
      and ((tg_table_name='registered_devices' and rd.id=new.id)
        or (tg_table_name='profiles' and pr.id=new.id) or (tg_table_name='users' and u.id=new.id));
  return new;
end $$;
create trigger sp0419_phone_cutoff after update of status on registered_devices for each row execute function capture_phone_upload_cutoff();
create trigger sp0419_person_cutoff after update of status,deleted_at on profiles for each row execute function capture_phone_upload_cutoff();
create trigger sp0419_user_cutoff after update of disabled_at on users for each row execute function capture_phone_upload_cutoff();

-- One provenance marker per applied operation, committed with its ordinary receipt.
create table saved_phone_uploads (
  device_id uuid not null references registered_devices(id),
  client_op_id uuid not null,
  cutoff_id uuid not null references phone_upload_cutoffs(id),
  entity_id text,
  captured_at timestamptz not null,
  received_at timestamptz not null default now(),
  primary key(device_id,client_op_id)
);
create index saved_phone_uploads_received on saved_phone_uploads(received_at);
create function guard_phone_upload_history() returns trigger language plpgsql as $$
begin
  if tg_table_name='phone_upload_cutoffs' and tg_op='UPDATE' and
    (to_jsonb(new)-'resumed_at')=(to_jsonb(old)-'resumed_at') and old.resumed_at is null and new.resumed_at is not null then return new; end if;
  raise exception 'Saved phone work history is append-only';
end $$;
create trigger phone_upload_cutoffs_immutable before update or delete on phone_upload_cutoffs for each row execute function guard_phone_upload_history();
create trigger saved_phone_uploads_immutable before update or delete on saved_phone_uploads for each row execute function guard_phone_upload_history();
