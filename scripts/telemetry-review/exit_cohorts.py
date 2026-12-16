"""Receipt-cohort facts for stopping-point reviews, not failed-login counts (SP-0361)."""
from common import lit


def session_end_query(base, window):
    """Android can emit yesterday's ending with the next launch's version.

    Keep the review's receipt window/exclusions, but expose delayed occurrence
    and resolve Android versions from observed activity in the SAME installation
    and session. Missing activity stays unknown; never borrow a later launch.
    No identities or arbitrary properties leave this aggregation.
    """
    start, end = lit(window["start"]), lit(window["end"])
    return base + f""",
ending_facts as (
  select e.*, coalesce(e.props->>'last_screen', e.scr, '?') as ending_screen,
    case when e.app in ('field_android', 'van_android') then observed.app_version
         else e.app_version end as observed_version
  from ev e
  left join lateral (
    select h.app_version from ev h
    where h.app = e.app and h.install_id = e.install_id and h.session_id = e.session_id
      and h.type = 'screen_view' and h.ts <= e.ts
    order by h.ts desc, h.received_at desc, h.id desc limit 1
  ) observed on e.app in ('field_android', 'van_android')
  where e.type = 'session_end'
)
select json_build_object('section', 'session_end', 'rows',
  coalesce(json_agg(t), '[]'::json))::jsonb::text from (
  select app, ending_screen as screen,
    count(*) filter (where cur) as ends,
    count(*) filter (where not cur) as base_ends,
    count(distinct who) filter (where cur) as people,
    count(distinct install_id) filter (where cur) as installs,
    array_agg(coalesce(observed_version, '?')) filter (where cur) as versions_all,
    array_agg(coalesce(app_version, '?')) filter (where cur) as reporting_versions_all,
    count(*) filter (where cur and ts >= {start} and ts < {end}) as occurrence_day_ends,
    count(*) filter (where cur and ts < {start}) as older_ends,
    count(*) filter (where cur and (ts is null or ts >= {end})) as unknown_time_ends
  from ending_facts group by app, ending_screen
) t;"""
