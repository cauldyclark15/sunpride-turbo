-- SP-0376: prevent moving a child out of a signed week or changing its trip/SAP membership.
create or replace function truck_week_line_locked() returns trigger language plpgsql as $$
declare target uuid; previous uuid;
begin
  if tg_op<>'DELETE' then target := new.week_id; end if;
  if tg_op<>'INSERT' then previous := old.week_id; end if;
  if exists(select 1 from truck_week_locks where week_id=target or week_id=previous) then
    raise exception 'Signed week is locked; append an amendment';
  end if;
  if tg_op='DELETE' then return old; else return new; end if;
end $$;
create trigger truck_week_trip_locked before insert or update or delete on truck_week_trips for each row execute function truck_week_line_locked();
create trigger truck_week_check_locked before insert on truck_week_checks for each row execute function truck_week_line_locked();
