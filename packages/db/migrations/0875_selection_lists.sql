-- SP-0403: categories become maintained choices without changing stored product facts.
create table product_categories (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  active boolean not null default true,
  updated_at timestamptz not null default clock_timestamp()
);
insert into product_categories(code,name)
select distinct category,category from products where btrim(category)<>'';
-- Imports and older authorized product writers may introduce a category. Never revive a hidden one.
create function register_product_category() returns trigger language plpgsql as $$
begin
  insert into product_categories(code,name) values(new.category,new.category) on conflict(code) do nothing;
  return new;
end $$;
create trigger register_product_category before insert or update of category on products
for each row execute function register_product_category();
