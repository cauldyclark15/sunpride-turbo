-- SP-0374: one weekly request, carried stock, encoder and transactional numbering.
alter table profiles drop constraint profiles_role_check;
alter table profiles add constraint profiles_role_check check (role in ('super_admin','admin','operations','manager','approver','sales','analyst','viewer','distributor','agency','checker','sales_encoder'));
alter table access_invitations drop constraint access_invitations_role_check;
alter table access_invitations add constraint access_invitations_role_check check (role in ('super_admin','admin','operations','manager','approver','sales','analyst','viewer','distributor','agency','checker','sales_encoder'));
alter table employee_assignments drop constraint employee_assignments_role_check;
alter table employee_assignments add constraint employee_assignments_role_check check (role in ('super_admin','admin','operations','manager','approver','sales','analyst','viewer','distributor','agency','checker','sales_encoder'));
alter table document_sequences drop constraint document_sequences_doc_type_check;
alter table document_sequences add constraint document_sequences_doc_type_check check (doc_type in ('STR','TRF','LOAD','RLD','LIN','RCV','CNT','ADJ','DSP','REM','SHF','TILL','Z'));

create table stock_request_settings (
  organization_id text primary key,
  series_scope text not null default 'depot' check (series_scope in ('depot','company')),
  updated_at timestamptz not null default now()
);
alter table truck_weeks
  add column request_status text not null default 'draft' check (request_status in ('draft','submitted','approved','rejected')),
  add column stock_transfer_number text unique,
  add column request_approval jsonb,
  add column request_rejection text,
  add column encoder_facts jsonb,
  add column leftover_facts jsonb;
alter table truck_week_lines add column remaining_stock jsonb;
create index truck_weeks_request_queue on truck_weeks(request_status,week_start);
