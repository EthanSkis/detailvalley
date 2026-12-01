-- Auto-logged mileage: when a job is marked done, the job board logs the round
-- trip from home as business miles, linked to the booking so it's logged once
-- and removed if the job is reopened. Home address lives in business_settings.
create table if not exists public.business_settings (
  key        text primary key check (char_length(key) between 1 and 60),
  value      jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.business_settings enable row level security;
drop policy if exists "admins manage business settings" on public.business_settings;
create policy "admins manage business settings" on public.business_settings
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.business_settings from anon, authenticated;
grant select, insert, update, delete on public.business_settings to authenticated;

alter table public.money_entries
  add column if not exists booking_id uuid references public.bookings(id) on delete set null;
create index if not exists money_entries_booking_idx on public.money_entries (booking_id) where booking_id is not null;
