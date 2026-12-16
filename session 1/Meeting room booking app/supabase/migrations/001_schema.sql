-- =====================================================================
-- 001_schema.sql — tables, constraints and indexes
-- Meeting Room Tracker (Asia/Riyadh). Run first.
-- =====================================================================

-- Needed for the exclusion constraint below (uuid = with GiST).
create extension if not exists btree_gist;

-- ---------------------------------------------------------------------
-- rooms: one row today, but every booking references a room (future-proof)
-- ---------------------------------------------------------------------
create table if not exists public.rooms (
  id                          uuid primary key default gen_random_uuid(),
  name                        text not null,
  timezone                    text not null default 'Asia/Riyadh',
  opening_time                time not null default '08:00',
  closing_time                time not null default '19:00',
  normal_gap_minutes          integer not null default 10,
  quick_gap_minutes           integer not null default 2,
  same_user_cooldown_minutes  integer not null default 20,
  is_active                   boolean not null default true,
  created_at                  timestamptz not null default now(),
  constraint rooms_timezone_riyadh check (timezone = 'Asia/Riyadh'),
  constraint rooms_hours_valid check (opening_time < closing_time),
  constraint rooms_gap_non_negative check (
    normal_gap_minutes >= 0 and quick_gap_minutes >= 0 and same_user_cooldown_minutes >= 0
  )
);

-- ---------------------------------------------------------------------
-- users: one row per employee device. Secrets are stored only as SHA-256.
-- ---------------------------------------------------------------------
create table if not exists public.users (
  id                  uuid primary key default gen_random_uuid(),
  display_name        text not null,
  normalized_name     text not null unique,
  device_id           uuid not null unique,
  device_secret_hash  text not null,
  is_active           boolean not null default true,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint users_display_name_length check (char_length(display_name) between 2 and 40),
  constraint users_normalized_lower check (normalized_name = lower(normalized_name)),
  constraint users_secret_hash_format check (char_length(device_secret_hash) = 64)
);

-- ---------------------------------------------------------------------
-- bookings: every booking belongs to a room and a user.
-- Only statuses booked / cancelled / released are stored.
-- "Completed" and "Active" are derived in the app from the clock.
-- ---------------------------------------------------------------------
create table if not exists public.bookings (
  id                    uuid primary key default gen_random_uuid(),
  room_id               uuid not null references public.rooms(id),
  user_id               uuid not null references public.users(id),
  display_name_snapshot text not null,
  booking_date          date not null,
  scheduled_start_at    timestamptz not null,
  scheduled_end_at      timestamptz not null,
  duration_minutes      integer not null,
  booking_type          text not null,
  status                text not null default 'booked',
  actual_end_at         timestamptz null,
  cancelled_at          timestamptz null,
  released_at           timestamptz null,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),

  constraint bookings_type_check     check (booking_type in ('normal', 'quick')),
  constraint bookings_status_check   check (status in ('booked', 'cancelled', 'released')),
  constraint bookings_duration_check check (duration_minutes in (5, 10, 15, 20)),
  constraint bookings_quick_is_5     check (booking_type <> 'quick' or duration_minutes = 5),
  constraint bookings_end_matches    check (scheduled_end_at = scheduled_start_at + make_interval(mins => duration_minutes)),
  constraint bookings_cancelled_ok   check ((status = 'cancelled') = (cancelled_at is not null)),
  constraint bookings_released_ok    check (
    (status = 'released') = (released_at is not null and actual_end_at is not null)
  ),
  -- The stored booking_date must be the Saudi calendar date of the start time.
  constraint bookings_date_is_saudi  check ((scheduled_start_at at time zone 'Asia/Riyadh')::date = booking_date)
);

-- Database-level safety net: two live bookings in the same room can never overlap.
-- (The 10-minute / 2-minute buffers are enforced in 003 under an advisory lock.)
alter table public.bookings
  add constraint bookings_no_overlap
  exclude using gist (
    room_id with =,
    tstzrange(scheduled_start_at, scheduled_end_at) with &&
  )
  where (status = 'booked');

-- ---------------------------------------------------------------------
-- Indexes
-- ---------------------------------------------------------------------
create index if not exists bookings_room_date_idx  on public.bookings (room_id, booking_date);
create index if not exists bookings_room_start_idx on public.bookings (room_id, scheduled_start_at);
create index if not exists bookings_user_date_idx  on public.bookings (user_id, booking_date);
create index if not exists bookings_status_idx     on public.bookings (status);
