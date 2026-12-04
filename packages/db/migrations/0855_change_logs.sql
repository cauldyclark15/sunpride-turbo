-- SP-0273: the Change Logs page. One entry per website update or Field app version.
-- Release automation upserts entries by (product, title); the entries below are the initial history.
create table change_log_entries (
  id uuid primary key default gen_random_uuid(),
  product text not null check (product in ('website', 'field_app')),
  version text,
  title text not null,
  summary text,
  items jsonb not null default '[]' check (jsonb_typeof(items) = 'array'),
  published_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (product, title)
);
create index change_log_entries_published_idx on change_log_entries (published_at desc);

insert into change_log_entries (product, version, title, summary, items, published_at) values
  ('field_app', '1.0.0-beta.89', 'Field app 1.0.0-beta.89', 'Clearer saving on Add customer.',
   '[{"kind": "new", "text": "Add customer now has two clear buttons: Save as draft keeps an unfinished customer on the phone to finish later, and Submit for approval sends it to the office once the required details are filled in."}]'::jsonb,
   '2026-12-04T14:39:19Z'::timestamptz)
on conflict (product, title) do nothing;

insert into change_log_entries (product, version, title, summary, items, published_at) values
  ('field_app', '1.0.0-beta.88', 'Field app 1.0.0-beta.88', null,
   '[{"kind": "improved", "text": "Required details are marked with * again on Add customer."}]'::jsonb,
   '2026-12-03T05:28:21Z'::timestamptz)
on conflict (product, title) do nothing;

insert into change_log_entries (product, version, title, summary, items, published_at) values
  ('field_app', '1.0.0-beta.86', 'Field app 1.0.0-beta.86', null,
   '[{"kind": "improved", "text": "The TIN branch code can now have up to 5 digits."}]'::jsonb,
   '2026-12-01T23:05:47Z'::timestamptz)
on conflict (product, title) do nothing;

insert into change_log_entries (product, version, title, summary, items, published_at) values
  ('field_app', '1.0.0-beta.79', 'Field app 1.0.0-beta.79', null,
   '[{"kind": "new", "text": "The app version now shows on the sign-in screen and under the top bar, so anyone can check they are up to date."}]'::jsonb,
   '2026-11-27T14:39:09Z'::timestamptz)
on conflict (product, title) do nothing;

insert into change_log_entries (product, version, title, summary, items, published_at) values
  ('field_app', '1.0.0-beta.78', 'Field app 1.0.0-beta.78', null,
   '[{"kind": "new", "text": "Customers waiting for approval can be opened from the Customers list to fill in missing details."}]'::jsonb,
   '2026-11-27T03:43:03Z'::timestamptz)
on conflict (product, title) do nothing;

insert into change_log_entries (product, version, title, summary, items, published_at) values
  ('field_app', '1.0.0-beta.77', 'Field app 1.0.0-beta.77', 'Easier customer saving, especially with weak or no signal.',
   '[{"kind": "new", "text": "A store''s location can be tagged later. When there is no signal, the customer saves right away and the app keeps trying to get the location for a while."}, {"kind": "new", "text": "Unfinished customers can be kept and completed later. The office can see them as drafts."}, {"kind": "new", "text": "The office can now sign out, refresh or update a phone from the website."}, {"kind": "improved", "text": "Store photo and Street 1 are now optional."}, {"kind": "improved", "text": "Customer name is back to a single field, as requested."}]'::jsonb,
   '2026-11-26T15:41:07Z'::timestamptz)
on conflict (product, title) do nothing;

insert into change_log_entries (product, version, title, summary, items, published_at) values
  ('field_app', '1.0.0-beta.75', 'Field app 1.0.0-beta.75', null,
   '[{"kind": "new", "text": "Several unfinished customers can be saved as drafts at the same time."}, {"kind": "new", "text": "Submitted customers can still be completed before they are approved."}, {"kind": "improved", "text": "Postal code is optional and fills in from the barangay when known."}, {"kind": "fixed", "text": "Missing postal codes for some towns were added back."}, {"kind": "fixed", "text": "Phones waiting to be registered now always show up for the office."}]'::jsonb,
   '2026-11-25T05:25:04Z'::timestamptz)
on conflict (product, title) do nothing;

insert into change_log_entries (product, version, title, summary, items, published_at) values
  ('website', null, 'Website update, 4 Dec 2026', 'Territory setup improvements and easier scrolling.',
   '[{"kind": "new", "text": "Setup > Phones and People show the latest Field app version, so you can check if a phone is up to date."}, {"kind": "new", "text": "Territory codes are now made automatically."}, {"kind": "new", "text": "Adding or changing a territory now asks for a reason, picked from a list."}, {"kind": "new", "text": "A territory can show or hide its list of stores."}, {"kind": "new", "text": "Office staff can enter prices and price lists."}, {"kind": "improved", "text": "Distribution channel on Add territory is now a dropdown."}, {"kind": "improved", "text": "Reinstating a phone is easier to find in Setup."}, {"kind": "improved", "text": "Drafts, customers waiting for approval and approved customers are kept clearly apart."}, {"kind": "fixed", "text": "Wide lists and pages can be scrolled sideways, and row buttons are no longer cut off."}, {"kind": "fixed", "text": "A salesperson can be removed from a territory or route without picking them again."}]'::jsonb,
   '2026-12-04T14:30:00Z'::timestamptz)
on conflict (product, title) do nothing;

insert into change_log_entries (product, version, title, summary, items, published_at) values
  ('website', null, 'Website update, 3 Dec 2026', null,
   '[{"kind": "improved", "text": "Required customer fields are marked with * again, and unfinished customers can still be saved."}, {"kind": "improved", "text": "Clearer help for people who cannot download the app from the Play Store."}, {"kind": "fixed", "text": "Store locations tagged later are no longer lost when the customer is edited."}]'::jsonb,
   '2026-12-03T10:00:00Z'::timestamptz)
on conflict (product, title) do nothing;

insert into change_log_entries (product, version, title, summary, items, published_at) values
  ('website', null, 'Website update, 1 Dec 2026', null,
   '[{"kind": "improved", "text": "The TIN branch code can now have up to 5 digits."}]'::jsonb,
   '2026-12-01T08:00:00Z'::timestamptz)
on conflict (product, title) do nothing;

insert into change_log_entries (product, version, title, summary, items, published_at) values
  ('website', null, 'Website update, 27 Nov 2026', null,
   '[{"kind": "fixed", "text": "Saving a customer again, or approving right after saving, is no longer refused."}, {"kind": "fixed", "text": "Customers waiting for approval open correctly for editing."}]'::jsonb,
   '2026-11-27T08:00:00Z'::timestamptz)
on conflict (product, title) do nothing;

insert into change_log_entries (product, version, title, summary, items, published_at) values
  ('website', null, 'Website update, 26 Nov 2026', 'Drafts, optional fields and a new area map.',
   '[{"kind": "new", "text": "Unfinished customers show as drafts the office can see and complete."}, {"kind": "new", "text": "Phone controls: sign out, refresh or update a salesman''s phone from Setup > Phones."}, {"kind": "new", "text": "Area map: see regions, provinces and cities shaded by sales, customers and visits."}, {"kind": "improved", "text": "Store photo and Street 1 are optional."}, {"kind": "improved", "text": "The Customers list keeps your filters when you come back from a customer."}]'::jsonb,
   '2026-11-26T12:00:00Z'::timestamptz)
on conflict (product, title) do nothing;

insert into change_log_entries (product, version, title, summary, items, published_at) values
  ('website', null, 'Website update, 24 Nov 2026', null,
   '[{"kind": "new", "text": "Customer codes are made automatically."}, {"kind": "new", "text": "Reset password is available for every person in Setup > People."}, {"kind": "new", "text": "Submitted customers can be edited until they are approved."}, {"kind": "improved", "text": "Sales Partner is filled in automatically with the person who added the customer."}, {"kind": "improved", "text": "Postal code no longer blocks saving a customer."}, {"kind": "improved", "text": "New customers save even when the location reading is weak."}, {"kind": "fixed", "text": "Missing postal codes were added back."}]'::jsonb,
   '2026-11-24T10:00:00Z'::timestamptz)
on conflict (product, title) do nothing;

