-- SP-0320: reserve Employee IDs while people are still invited. Existing
-- invitations and people are retained unchanged and completed on their next edit.
alter table access_invitations add column employee_code text;
create unique index access_invitations_pending_employee_code_key
  on access_invitations (upper(btrim(employee_code)))
  where status='pending' and employee_code is not null;
