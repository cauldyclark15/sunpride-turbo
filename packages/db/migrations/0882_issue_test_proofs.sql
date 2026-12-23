-- Optional, versioned retest instructions. Existing issues and review statuses are unchanged.
create table issue_test_proofs (
  id uuid primary key default gen_random_uuid(),
  issue_id uuid not null references issues(id),
  version integer not null check (version > 0),
  current boolean not null default true,
  content jsonb not null check (jsonb_typeof(content) = 'object' and not (content ?| array['verdict','internal'])),
  created_by uuid references profiles(id),
  created_at timestamptz not null default now(),
  unique(issue_id,version)
);
create unique index issue_test_proofs_current on issue_test_proofs(issue_id) where current;
create table issue_test_proof_files (
  proof_id uuid not null references issue_test_proofs(id),
  position integer not null check(position >= 0),
  attachment_id uuid not null references issue_attachments(id),
  caption text not null default '',
  primary key(proof_id,position)
);
create index issue_test_proof_files_attachment on issue_test_proof_files(attachment_id);
alter table issues add column test_steps_available boolean not null default false;
alter table issues add column test_proof_available boolean not null default false;
-- The same human review action also works for issues outside a sprint.
alter table issue_sprint_reviews alter column sprint_id drop not null;
