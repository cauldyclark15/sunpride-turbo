-- SP-0376: retain both additive roles when either earlier role migration is already applied.
alter table profiles drop constraint profiles_role_check;
alter table profiles add constraint profiles_role_check check (role in ('super_admin','admin','operations','manager','approver','sales','analyst','viewer','distributor','agency','checker','sales_encoder'));
alter table access_invitations drop constraint access_invitations_role_check;
alter table access_invitations add constraint access_invitations_role_check check (role in ('super_admin','admin','operations','manager','approver','sales','analyst','viewer','distributor','agency','checker','sales_encoder'));
alter table employee_assignments drop constraint employee_assignments_role_check;
alter table employee_assignments add constraint employee_assignments_role_check check (role in ('super_admin','admin','operations','manager','approver','sales','analyst','viewer','distributor','agency','checker','sales_encoder'));
