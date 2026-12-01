-- Customers and inventory for the job board, plus a link from an expense to the
-- product it restocked. Owner-only, the same way money_entries is.
--
-- customers: one row per person. Bookings still carry their own name and phone
-- (the public site writes those); the job board ties a booking to a customer by
-- phone_key, the last 10 digits of the phone number. A row only exists once the
-- owner saves something about a customer (vehicle, how they found you, notes),
-- or adds one by hand, e.g. from the paper records. Everyone else on the list is
-- worked out from their bookings.
create table if not exists public.customers (
  id          uuid primary key default gen_random_uuid(),
  phone_key   text unique check (phone_key is null or phone_key ~ '^[0-9]{7,10}$'),
  name        text not null check (char_length(name) between 1 and 120),
  phone       text check (char_length(phone) <= 40),
  email       text check (char_length(email) <= 200),
  address     text check (char_length(address) <= 200),
  town        text check (char_length(town) <= 60),
  vehicle     text check (char_length(vehicle) <= 200),
  heard_via   text check (char_length(heard_via) <= 80),
  referred_by text check (char_length(referred_by) <= 120),
  notes       text check (char_length(notes) <= 2000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- inventory_items: what's on the shelf. on_hand and low_at are in the item's
-- own unit (bottles, gallons, packs, each). unit_cost is what one unit cost the
-- last time it was restocked.
create table if not exists public.inventory_items (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 1 and 120),
  category    text check (char_length(category) <= 40),
  unit        text not null default 'each' check (char_length(unit) between 1 and 20),
  on_hand     numeric(10,2) not null default 0 check (on_hand >= 0 and on_hand <= 100000),
  low_at      numeric(10,2) not null default 0 check (low_at >= 0 and low_at <= 100000),
  unit_cost   numeric(10,2) check (unit_cost is null or (unit_cost >= 0 and unit_cost <= 100000)),
  supplier    text check (char_length(supplier) <= 120),
  notes       text check (char_length(notes) <= 300),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- A restock logged from the Inventory page is also an expense; this ties the two.
alter table public.money_entries
  add column if not exists item_id uuid references public.inventory_items(id) on delete set null;

alter table public.customers       enable row level security;
alter table public.inventory_items enable row level security;

drop policy if exists "admins manage customers" on public.customers;
create policy "admins manage customers" on public.customers
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "admins manage inventory" on public.inventory_items;
create policy "admins manage inventory" on public.inventory_items
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Same least-privilege grants as 20261201_tighten_table_grants.sql.
revoke all on public.customers, public.inventory_items from anon, authenticated;
grant select, insert, update, delete on public.customers       to authenticated;
grant select, insert, update, delete on public.inventory_items to authenticated;
