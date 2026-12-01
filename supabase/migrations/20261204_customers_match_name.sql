-- Bookings without a usable phone number are matched to a customer by name.
-- match_name records which (normalized) booking name a saved customer covers,
-- so editing the customer (adding a phone, fixing the spelling) keeps the link.
alter table public.customers
  add column if not exists match_name text check (match_name is null or char_length(match_name) <= 120);
comment on column public.customers.match_name is 'Normalized name of bookings without a phone number that belong to this customer';
