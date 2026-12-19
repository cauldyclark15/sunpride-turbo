-- SP-0373: extend the existing request/loading record, not a second stock authority.
-- Applied after the loading and encoder migrations; preserve their request and transfer numbers.
alter table document_sequences drop constraint document_sequences_doc_type_check;
alter table document_sequences add constraint document_sequences_doc_type_check
  check (doc_type in ('STR','TRF','LOAD','RLD','LIN','RCV','CNT','ADJ','DSP','REM','SHF','TILL','Z','SRQ'));
alter table truck_weeks drop constraint truck_weeks_request_status_check;
alter table truck_weeks add constraint truck_weeks_request_status_check
  check (request_status in ('draft','submitted','approved','rejected','revised'));
alter table truck_weeks
  add column request_origin text not null default 'office' check (request_origin in ('office','phone')),
  add column request_number text unique,
  add column request_revision integer not null default 1;
-- Keep the old office weekly editor's single-record contract. Phone requests may be added midweek.
alter table truck_weeks drop constraint truck_weeks_salesperson_profile_id_week_start_key;
create unique index truck_weeks_office_week on truck_weeks(salesperson_profile_id,week_start) where request_origin='office';
alter table truck_week_lines add column approved_base bigint check (approved_base between 0 and 100000000);
create index truck_weeks_phone_requests on truck_weeks(salesperson_profile_id,created_at desc,id);
