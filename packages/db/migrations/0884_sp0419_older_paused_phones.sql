-- SP-0419: an older already-disabled phone has no trustworthy withdrawal history.
-- Snapshot only the retained binding. Mark the time/history unknown; office review
-- is mandatory, and this never restores ordinary access or asserts an older save time.
create function keep_unrecorded_phone_cutoff(phone uuid) returns void language sql as $$
  insert into phone_upload_cutoffs(device_id,user_id,profile_id,app,key_id,credential_id,public_key_spki,actor,reason)
  select d.id,p.user_id,p.id,d.app,d.key_id,d.credential_id,d.public_key_spki,
    jsonb_build_object('userId',p.user_id,'profileId',p.id,'subject',p.user_id,'role',p.role,
      'orgUnitId',p.org_unit_id,'name',p.name,'scopeEpoch',p.scope_epoch,'selling',p.selling,'historyUnknown',true),
    case when p.status<>'active' or p.deleted_at is not null or u.disabled_at is not null then 'person_inactive'
      when d.status='revoked' then 'phone_removed' else 'phone_paused' end
  from registered_devices d join profiles p on p.id=d.profile_id join users u on u.id=p.user_id
  where d.id=$1 and d.app in ('field-android','van-android') and d.credential_id is not null
    and d.bound_subject=p.user_id::text and d.public_key_spki is not null
    and (d.status in ('suspended','revoked') or p.status<>'active' or p.deleted_at is not null or u.disabled_at is not null)
    and not exists(select 1 from phone_upload_cutoffs c where c.device_id=d.id)
  on conflict(device_id) where resumed_at is null do nothing;
$$;
select keep_unrecorded_phone_cutoff(d.id) from registered_devices d;
