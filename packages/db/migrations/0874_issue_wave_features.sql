-- Loren's delivery approach feature list, Wave 0 pp.18–19, Wave 1 pp.20–21, Wave 2 pp.22–23.
-- This is a scope catalogue, not newly invented board issues or a claim of completion.
insert into issue_wave_features(code,wave_id,name)
select x.code,w.id,x.name from (values
('F-001',0,'SAP interface catalogue'),('F-002',0,'API gateway and middleware'),
('F-003',0,'Idempotency, replay and conflicts'),('F-004',0,'Delta sync engine'),
('F-005',0,'Integration error console'),('F-006',0,'Offline-first client'),
('F-007',0,'Sign-in, roles and device binding'),('F-008',0,'Field hierarchy master'),
('F-009',0,'Geography and territory'),('F-010',0,'Route and beat master'),
('F-011',0,'Outlet census and geocoding'),('F-012',0,'Outlet master and dedupe'),
('F-013',0,'Channel taxonomy'),('F-014',0,'Outlet classification model'),
('F-015',0,'Product, pack and unit master'),('F-016',0,'Price and condition master'),
('F-017',0,'Must stock list framework'),('F-018',0,'BIR CAS and Permit to Use track'),
('F-019',0,'Document series control'),('F-020',0,'Immutable audit log'),
('F-021',0,'Devices and connectivity'),('F-022',0,'Data cleansing and migration'),
('F-023',0,'Cutover playbook'),('F-024',0,'Location and device integrity'),('F-025',0,'Non-functional baseline'),
('F-101',1,'Van as inventory location'),('F-102',1,'Load plan generation'),
('F-103',1,'Load-out scan'),('F-104',1,'Real-time van stock ledger'),
('F-105',1,'Trip lifecycle'),('F-106',1,'Geofenced check-in and check-out'),
('F-107',1,'Van sales call flow'),('F-108',1,'On-truck order and invoice'),
('F-109',1,'Compliant document printing'),('F-110',1,'Discount application'),
('F-111',1,'Multi-tender capture'),('F-112',1,'Credit check at order'),
('F-113',1,'Returns and bad order pickup'),('F-114',1,'Crate and container tracking'),
('F-115',1,'Cold chain temperature log'),('F-116',1,'Load-in reconciliation'),
('F-117',1,'Van settlement and sign-off'),('F-118',1,'Variance escalation'),
('F-119',1,'Real-time posting to SAP'),('F-120',1,'Zero-sale reason capture'),
('F-121',1,'En-route reload request'),('F-122',1,'Seller daily scorecard'),
('F-123',1,'Full-trip offline operation'),('F-124',1,'Override with dual control'),
('F-201',2,'Journey plan builder'),('F-202',2,'Journey plan publication and versions'),
('F-203',2,'Daily agenda on device'),('F-204',2,'Sequence enforcement'),
('F-205',2,'Off-route visit control'),('F-206',2,'Journey plan adherence measurement'),
('F-207',2,'Time in store'),('F-208',2,'Productive call tracking'),
('F-209',2,'New outlet acquisition'),('F-210',2,'Dormancy and churn detection'),
('F-211',2,'Must stock list assignment engine'),('F-212',2,'In-call availability check'),
('F-213',2,'Out-of-stock to order'),('F-214',2,'Numeric and weighted distribution'),
('F-215',2,'Products per outlet and lines per call'),('F-216',2,'New product distribution'),
('F-217',2,'Shelf stock and offtake'),('F-218',2,'Rule-based suggested order'),
('F-219',2,'Focus product and objective push'),('F-220',2,'Coverage cockpit'),
('F-221',2,'Field data integrity validation'),('F-222',2,'Attendance and field time'),
('F-223',2,'Supervisor joint call module'),('F-224',2,'Territory rebalancing')
) as x(code,position,name) join issue_waves w on w.position=x.position and w.id in ('03880000-0000-4000-8000-000000000000','03880000-0000-4000-8000-000000000001','03880000-0000-4000-8000-000000000002');
-- Source catalogue remains visible even where newer meeting decisions defer or replace a feature.
update issues set wave_id='03880000-0000-4000-8000-000000000002'
where wave_id is null and number in (223,224,225,226,358);
