-- SP-0388: additive planning metadata. Existing statuses, commands and issues stay intact.
create table issue_waves (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  goal text not null default '',
  position integer not null default 0,
  source text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table issue_wave_features (
  code text primary key,
  wave_id uuid not null references issue_waves(id),
  name text not null
);
create table issue_sprints (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  start_date date not null,
  end_date date not null,
  goal text not null default '',
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_date >= start_date)
);
alter table issues add column sprint_id uuid references issue_sprints(id);
alter table issues add column wave_id uuid references issue_waves(id);
create index issues_sprint_idx on issues(sprint_id);
create index issues_wave_idx on issues(wave_id);
-- Each stay is retained, including a removal and later return to the same sprint.
create table issue_sprint_items (
  id uuid primary key default gen_random_uuid(),
  sprint_id uuid not null references issue_sprints(id),
  issue_id uuid not null references issues(id),
  joined_at timestamptz not null default now(),
  entry_status text not null,
  left_at timestamptz,
  exit_status text,
  outcome text not null default 'active' check (outcome in ('active','finished','rolled_over','removed')),
  destination_id uuid references issue_sprints(id),
  check ((outcome='active') = (left_at is null))
);
create unique index issue_sprint_items_active on issue_sprint_items(issue_id) where left_at is null;
create index issue_sprint_items_sprint_idx on issue_sprint_items(sprint_id,issue_id);
create table issue_sprint_reviews (
  id uuid primary key default gen_random_uuid(),
  sequence bigint generated always as identity unique,
  sprint_id uuid not null references issue_sprints(id),
  issue_id uuid not null references issues(id),
  result text not null check (result in ('pass','fail')),
  comment_id uuid not null references issue_comments(id),
  created_at timestamptz not null default now()
);
create index issue_sprint_reviews_latest on issue_sprint_reviews(sprint_id,issue_id,created_at desc);

insert into issue_waves(id,name,goal,position,source) values
('03880000-0000-4000-8000-000000000000','Wave 0','Foundation and master data',0,'Loren: Phase 1 delivery approach, pp.18–19; 18 December alignment meeting'),
('03880000-0000-4000-8000-000000000001','Wave 1','Route sales: stock request, loading, selling, collections, stock out and audit',1,'Loren: Phase 1 delivery approach, pp.20–21; flowcharts 2–5; 18 December alignment meeting'),
('03880000-0000-4000-8000-000000000002','Wave 2','Coverage, compliance and availability',2,'Loren: Phase 1 delivery approach, pp.22–23; 18 December alignment meeting');
insert into issue_sprints(id,name,start_date,end_date,goal) values
('03880000-0000-4000-8000-000000000101','Sprint 1','2026-12-21','2027-01-10','Close route sales: collections, cash remittance, stock out and audit.');
-- Exact feature references have one home. Do not infer a wave from a generic area.
update issues set wave_id=('03880000-0000-4000-8000-00000000000'||substring(external_ref from 3 for 1))::uuid
where wave_id is null and external_ref ~ '^F-[012][0-9]{2}$';
-- Reviewed flowcharts 2–5 work, not the later coverage/planning flowchart.
update issues set wave_id='03880000-0000-4000-8000-000000000001',sprint_id='03880000-0000-4000-8000-000000000101'
where not archived and (number in (187,190,191,192,227,228,373,374,375,376,377,380,383,384,385,386)
  or wave_id='03880000-0000-4000-8000-000000000001');
insert into issue_sprint_items(sprint_id,issue_id,entry_status)
select sprint_id,id,status from issues where sprint_id is not null;
