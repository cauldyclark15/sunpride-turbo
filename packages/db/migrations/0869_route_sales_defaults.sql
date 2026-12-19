-- SP-0380: code-owned Wave 1 defaults, not a coverage plan or client-authored policy.
-- Negotiated only by the Field phone's Route Sales mode; existing van flows are unchanged.
insert into call_flow_definitions(channel_profile,version,label,steps,effective_from,published_by,source)
values ('route_sales',1,'Visit','[
  {"key":"check_in","adapter":"check_in","label":"Start visit","required":true,"condition":"always"},
  {"key":"order_build","adapter":"order_build","label":"Sale","required":false,"condition":"always"},
  {"key":"invoice","adapter":"invoice","label":"Receipt","required":false,"condition":"has_order"},
  {"key":"payment","adapter":"payment","label":"Payment","required":false,"condition":"has_order"},
  {"key":"return_pickup","adapter":"return_pickup","label":"Return","required":false,"condition":"always"},
  {"key":"check_out","adapter":"check_out","label":"Next store","required":true,"condition":"always"}
]'::jsonb,now(),'system:wave1','wave1_default');
insert into call_flow_policies(channel_profile,outlet_class,version,radius_meters,max_accuracy_meters,max_fix_age_ms,min_dwell_ms,effective_from,published_by,source)
values('route_sales','*',1,100,50,60000,0,now(),'system:wave1','wave1_default');
