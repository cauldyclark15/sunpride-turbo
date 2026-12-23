-- SP-0419: photo receipt is review evidence, never an ordinary upload permission.
create table phone_work_photos (
  review_id uuid not null references phone_work_reviews(id),
  sha256 text not null check(sha256 ~ '^[a-f0-9]{64}$'),
  bytes bytea not null check(octet_length(bytes) between 1 and 10485760),
  received_at timestamptz not null default clock_timestamp(),
  primary key(review_id,sha256)
);
create trigger phone_work_photos_retained before update or delete on phone_work_photos for each row execute function guard_phone_upload_history();
