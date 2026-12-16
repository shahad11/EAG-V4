-- =====================================================================
-- seed.sql — creates the one meeting room. Safe to run more than once.
-- The id must match VITE_ROOM_ID in extension/.env (default below).
-- =====================================================================

insert into public.rooms (id, name, timezone, opening_time, closing_time,
                          min_usable_gap_minutes, same_user_cooldown_minutes, is_active)
values (
  '6f1c0a52-8d7e-4b1e-9a3c-2f5d7e9b0001',
  'Main Meeting Room',
  'Asia/Riyadh',
  '08:00',
  '19:00',
  3,
  20,
  true
)
on conflict (id) do nothing;
