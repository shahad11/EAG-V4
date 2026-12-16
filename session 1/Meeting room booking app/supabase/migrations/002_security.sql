-- =====================================================================
-- 002_security.sql — Row Level Security and table privileges
-- Anonymous (publishable-key) clients may only READ rooms and bookings.
-- Every write goes through the RPC functions in 003.
-- =====================================================================

alter table public.rooms    enable row level security;
alter table public.users    enable row level security;
alter table public.bookings enable row level security;

-- Start from zero: remove the default privileges Supabase grants to anon/authenticated.
revoke all on public.rooms, public.users, public.bookings from anon, authenticated;

-- Only what the app needs to read.
grant select on public.rooms, public.bookings to anon, authenticated;

-- rooms: active rooms are readable. No write access at all.
drop policy if exists rooms_select_active on public.rooms;
create policy rooms_select_active on public.rooms
  for select to anon, authenticated
  using (is_active);

-- bookings: the schedule is shared by design (names + times, no secrets).
-- There are NO insert/update/delete policies, so direct writes are impossible.
drop policy if exists bookings_select_all on public.bookings;
create policy bookings_select_all on public.bookings
  for select to anon, authenticated
  using (true);

-- users: RLS is on with no policies and no grants, so the anon key can never
-- read display names, device ids or secret hashes from this table directly.
-- Only the SECURITY DEFINER functions in 003 touch it.
