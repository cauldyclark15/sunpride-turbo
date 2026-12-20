-- Field Route Sales cancellations are recorded by the salesman, without an office code.
-- Existing approvals remain linked; other app protocols still authorize them in their writer.
alter table van_sale_voids alter column approval_id drop not null;
