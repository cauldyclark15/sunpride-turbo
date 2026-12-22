-- SP-0383 continuation: preserve already accepted stock-in facts from the interrupted lane.
-- Fresh installations have only the existing route-day authority and need no legacy table.
do $$
begin
  if to_regclass('public.van_stock_in_lines') is not null then
    execute $copy$
      insert into route_day_confirmations(id,trip_id,kind,profile_id,device_id,captured_at,facts)
      select gen_random_uuid(),s.trip_id,'stock_in',s.confirmed_by,t.started_device_id,min(s.created_at),
        jsonb_build_object('source','retained_stock_in','lines',jsonb_agg(jsonb_build_object(
          'productId',s.product_id,'actualBase',s.confirmed_base::text,'expectedBase',s.expected_base::text) order by s.product_id))
      from van_stock_in_lines s join van_trips t on t.id=s.trip_id
      where t.started_device_id is not null
      group by s.trip_id,s.confirmed_by,t.started_device_id
      on conflict do nothing
    $copy$;
  end if;
end $$;
