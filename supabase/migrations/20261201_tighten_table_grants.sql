-- Least-privilege table grants. Row level security was already keeping the
-- public (anon) key out of every row here, but admins, gift_cards and
-- gift_card_uses still carried Supabase's default "grant all" to anon and
-- authenticated. That left RLS as the only layer, and made the API answer
-- 200 with zero rows instead of a flat "permission denied", which reads as an
-- open table to a scanner. Now each role holds only what a policy lets it use.

-- anon: the public site only inserts bookings (and calls taken_slots).
revoke all on public.admins, public.gift_cards, public.gift_card_uses from anon;

-- authenticated: the job board, gated by is_admin() policies.
revoke all on public.admins, public.gift_cards, public.gift_card_uses,
              public.bookings, public.money_entries, public.tax_settings
  from authenticated;
grant select                          on public.admins         to authenticated;
grant select, update                  on public.bookings       to authenticated;
grant select, update                  on public.gift_cards     to authenticated;
grant select                          on public.gift_card_uses to authenticated;
grant select, insert, update, delete  on public.money_entries  to authenticated;
grant select, insert, update, delete  on public.tax_settings   to authenticated;

-- New tables no longer hand anon anything by default. A table the public site
-- needs has to say so with an explicit grant (and a policy).
alter default privileges for role postgres in schema public revoke all on tables from anon;
