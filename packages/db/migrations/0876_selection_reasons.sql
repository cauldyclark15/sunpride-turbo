-- SP-0403: human wording is office data; calculation categories and money directions stay fixed.
alter table inventory_reason_codes add column id uuid not null default gen_random_uuid();
create unique index inventory_reason_codes_id on inventory_reason_codes(id);
create table form_choice_values (
  id uuid primary key default gen_random_uuid(),
  list text not null check (list in ('receipt_reprint')),
  code text not null,
  name text not null,
  active boolean not null default true,
  updated_at timestamptz not null default clock_timestamp(),
  unique(list,code)
);
insert into form_choice_values(list,code,name) values
('receipt_reprint','customer_copy','Customer asked for a copy'),
('receipt_reprint','printer_jam','Printer jammed'),
('receipt_reprint','no_paper','Paper ran out'),
('receipt_reprint','faint_print','Print was faint or cut off');
