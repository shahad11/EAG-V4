-- =====================================================================
-- 003_booking_functions.sql — all booking logic lives here (authoritative).
--
-- Public RPCs (callable with the anon key):
--   register_user, create_booking, quick_book, cancel_booking, release_booking
--
-- Internal core functions (NOT callable by anon/authenticated):
--   _book_core, _cancel_core, _release_core
--   They take an explicit p_now so the rules can be tested at any time.
--   Public RPCs pass NULL, which means "use the real clock after the lock".
-- =====================================================================

-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------

-- "  Ahamed   S " -> "Ahamed S". Case is handled by lower() when comparing.
create or replace function public._normalize_name(p_name text)
returns text
language sql
immutable
as $$
  select btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
$$;

-- Verifies device identity. Returns the user row or raises.
create or replace function public._verify_device(
  p_user_id uuid,
  p_device_id uuid,
  p_device_secret text
)
returns public.users
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user public.users;
begin
  select * into v_user
  from public.users
  where id = p_user_id
    and device_id = p_device_id
    and is_active;

  if not found
     or p_device_secret is null
     or v_user.device_secret_hash <> encode(sha256(convert_to(p_device_secret, 'UTF8')), 'hex') then
    raise exception 'Your device identity could not be verified. Please reopen the extension and try again.'
      using errcode = 'P0001';
  end if;

  return v_user;
end;
$$;

-- ---------------------------------------------------------------------
-- register_user
-- ---------------------------------------------------------------------
create or replace function public.register_user(
  p_display_name text,
  p_device_id uuid,
  p_device_secret text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_name text := public._normalize_name(p_display_name);
  v_row public.users;
begin
  if char_length(v_name) < 2 or char_length(v_name) > 40 then
    raise exception 'Please enter a name between 2 and 40 characters.';
  end if;

  if p_device_id is null or p_device_secret is null or char_length(p_device_secret) < 32 then
    raise exception 'Device identity is invalid. Please reopen the extension and try again.';
  end if;

  if exists (select 1 from public.users where device_id = p_device_id) then
    raise exception 'This device is already registered.';
  end if;

  begin
    insert into public.users (display_name, normalized_name, device_id, device_secret_hash)
    values (
      v_name,
      lower(v_name),
      p_device_id,
      encode(sha256(convert_to(p_device_secret, 'UTF8')), 'hex')
    )
    returning * into v_row;
  exception
    when unique_violation then
      -- Two people registering the same name at the same moment: the unique index decides.
      raise exception 'This name is already registered. Please add your surname or initial.';
  end;

  return jsonb_build_object('user_id', v_row.id, 'display_name', v_row.display_name);
end;
$$;

-- ---------------------------------------------------------------------
-- _book_core: the single place where a booking is validated and inserted.
--   p_booking_type 'normal': p_start_time + p_duration_minutes (5/10/15/20)
--   p_booking_type 'quick' : starts at the current minute, 5 minutes
-- Rules enforced (in order):
--   room active -> lock room/date -> Saudi date -> not past -> operating hours
--   -> overlap + buffer (10 min normal / 2 min quick) -> same-user cooldown -> insert
-- ---------------------------------------------------------------------
create or replace function public._book_core(
  p_now timestamptz,
  p_user_id uuid,
  p_room_id uuid,
  p_booking_type text,
  p_booking_date date,
  p_start_time time,
  p_duration_minutes integer
)
returns public.bookings
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  c_tz constant text := 'Asia/Riyadh';
  v_now timestamptz;
  v_today date;
  v_user public.users;
  v_room public.rooms;
  v_start timestamptz;
  v_end timestamptz;
  v_duration integer;
  v_gap interval;
  v_open timestamptz;
  v_close timestamptz;
  v_other_start timestamptz;
  v_other_end timestamptz;
  v_other public.bookings;
  v_cooldown interval;
  v_row public.bookings;
begin
  if p_booking_type not in ('normal', 'quick') then
    raise exception 'Invalid booking type.';
  end if;

  v_now := coalesce(p_now, clock_timestamp());
  v_today := (v_now at time zone c_tz)::date;

  -- 1) Serialize every booking attempt for this room and Saudi date.
  --    Two simultaneous requests queue here; the second one sees the first one's row.
  perform pg_advisory_xact_lock(hashtextextended(p_room_id::text || '|' || v_today::text, 0));

  -- With the real clock, read the time again now that we hold the lock.
  if p_now is null then
    v_now := clock_timestamp();
    v_today := (v_now at time zone c_tz)::date;
  end if;

  -- 2) Identity and room
  select * into v_user from public.users where id = p_user_id and is_active;
  if not found then
    raise exception 'Your device identity could not be verified. Please reopen the extension and try again.';
  end if;

  select * into v_room from public.rooms where id = p_room_id and is_active;
  if not found then
    raise exception 'This meeting room is not available right now.';
  end if;

  -- 3) Date, start, duration
  if p_booking_type = 'normal' then
    if p_booking_date is distinct from v_today then
      raise exception 'Bookings can only be made for today (Saudi time).';
    end if;
    if p_start_time is null then
      raise exception 'Please choose a start time.';
    end if;
    if p_duration_minutes is null or p_duration_minutes not in (5, 10, 15, 20) then
      raise exception 'Duration must be 5, 10, 15 or 20 minutes.';
    end if;

    v_start := (v_today + p_start_time) at time zone c_tz;
    v_duration := p_duration_minutes;
    v_gap := make_interval(mins => v_room.normal_gap_minutes);

    -- 4) Not in the past
    if v_start < v_now then
      raise exception 'Booking cannot start in the past.';
    end if;
  else
    -- Quick booking: starts at the current minute and always lasts 5 minutes.
    v_start := date_trunc('minute', v_now);
    v_duration := 5;
    v_gap := make_interval(mins => v_room.quick_gap_minutes);
  end if;

  v_end := v_start + make_interval(mins => v_duration);

  -- 5) Operating hours (Saudi time, from the rooms table)
  v_open  := (v_today + v_room.opening_time) at time zone c_tz;
  v_close := (v_today + v_room.closing_time) at time zone c_tz;

  if v_start < v_open then
    raise exception 'Bookings cannot start before %.', to_char(v_open at time zone c_tz, 'HH12:MI AM');
  end if;
  if v_end > v_close then
    raise exception 'Bookings must finish by %.', to_char(v_close at time zone c_tz, 'HH12:MI AM');
  end if;

  -- 6) Overlap and buffer against live bookings in this room today.
  --    A new booking must leave v_gap free on both sides of every live booking.
  select b.scheduled_start_at, b.scheduled_end_at
    into v_other_start, v_other_end
  from public.bookings b
  where b.room_id = p_room_id
    and b.status = 'booked'
    and b.booking_date = v_today
    and v_start < b.scheduled_end_at + v_gap
    and b.scheduled_start_at < v_end + v_gap
  order by b.scheduled_start_at
  limit 1;

  if found then
    if v_start < v_other_end and v_other_start < v_end then
      raise exception 'This slot is unavailable.';
    elsif p_booking_type = 'normal' then
      raise exception 'Normal bookings require a %-minute gap.', v_room.normal_gap_minutes;
    else
      raise exception 'Quick bookings require a %-minute gap.', v_room.quick_gap_minutes;
    end if;
  end if;

  -- 7) Same-user cooldown (anti-chaining). Uses the ORIGINAL scheduled end,
  --    so released-early bookings still count. Cancelled bookings do not.
  v_cooldown := make_interval(mins => v_room.same_user_cooldown_minutes);

  select b.* into v_other
  from public.bookings b
  where b.user_id = p_user_id
    and b.status in ('booked', 'released')
    and b.booking_date = v_today
    and v_start < b.scheduled_end_at + v_cooldown
    and b.scheduled_start_at < v_end + v_cooldown
  limit 1;

  if found then
    raise exception 'Personal cooldown: after a booking you must wait % minutes before booking again.',
      v_room.same_user_cooldown_minutes;
  end if;

  -- 8) Insert (the exclusion constraint is the last line of defence)
  insert into public.bookings (
    room_id, user_id, display_name_snapshot, booking_date,
    scheduled_start_at, scheduled_end_at, duration_minutes, booking_type, status
  )
  values (
    p_room_id, p_user_id, v_user.display_name, v_today,
    v_start, v_end, v_duration, p_booking_type, 'booked'
  )
  returning * into v_row;

  return v_row;
end;
$$;

-- ---------------------------------------------------------------------
-- _cancel_core: future bookings only. Keeps the row, frees the slot.
-- ---------------------------------------------------------------------
create or replace function public._cancel_core(
  p_now timestamptz,
  p_user_id uuid,
  p_booking_id uuid
)
returns public.bookings
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := coalesce(p_now, clock_timestamp());
  v_b public.bookings;
begin
  select * into v_b from public.bookings where id = p_booking_id for update;
  if not found then
    raise exception 'This booking no longer exists.';
  end if;

  if v_b.user_id <> p_user_id then
    raise exception 'You can only cancel your own bookings.';
  end if;
  if v_b.status = 'cancelled' then
    raise exception 'This booking is already cancelled.';
  end if;
  if v_b.status = 'released' then
    raise exception 'This booking was already released.';
  end if;
  if v_now >= v_b.scheduled_end_at then
    raise exception 'This booking has already completed and cannot be cancelled.';
  end if;
  if v_now >= v_b.scheduled_start_at then
    raise exception 'This meeting is active. Use End Meeting / Release Room instead.';
  end if;

  update public.bookings
  set status = 'cancelled', cancelled_at = v_now, updated_at = v_now
  where id = p_booking_id
  returning * into v_b;

  return v_b;
end;
$$;

-- ---------------------------------------------------------------------
-- _release_core: active bookings only. Ends the meeting now.
-- The original scheduled_end_at is kept for the anti-chaining cooldown.
-- ---------------------------------------------------------------------
create or replace function public._release_core(
  p_now timestamptz,
  p_user_id uuid,
  p_booking_id uuid
)
returns public.bookings
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := coalesce(p_now, clock_timestamp());
  v_b public.bookings;
begin
  select * into v_b from public.bookings where id = p_booking_id for update;
  if not found then
    raise exception 'This booking no longer exists.';
  end if;

  if v_b.user_id <> p_user_id then
    raise exception 'You can only release your own bookings.';
  end if;
  if v_b.status = 'cancelled' then
    raise exception 'Cancelled bookings cannot be released.';
  end if;
  if v_b.status = 'released' then
    raise exception 'This booking was already released.';
  end if;
  if v_now >= v_b.scheduled_end_at then
    raise exception 'This booking has already completed.';
  end if;
  if v_now < v_b.scheduled_start_at then
    raise exception 'Future bookings cannot be released. Use Cancel Booking instead.';
  end if;

  update public.bookings
  set status = 'released',
      released_at = v_now,
      actual_end_at = v_now,
      updated_at = v_now
  where id = p_booking_id
  returning * into v_b;

  return v_b;
end;
$$;

-- ---------------------------------------------------------------------
-- Public RPCs. Each one verifies the device secret first.
-- ---------------------------------------------------------------------
create or replace function public.create_booking(
  p_user_id uuid,
  p_device_id uuid,
  p_device_secret text,
  p_room_id uuid,
  p_booking_date date,
  p_start_time time,
  p_duration_minutes integer
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.bookings;
begin
  perform public._verify_device(p_user_id, p_device_id, p_device_secret);
  v_row := public._book_core(null, p_user_id, p_room_id, 'normal',
                             p_booking_date, p_start_time, p_duration_minutes);
  return to_jsonb(v_row);
end;
$$;

create or replace function public.quick_book(
  p_user_id uuid,
  p_device_id uuid,
  p_device_secret text,
  p_room_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.bookings;
begin
  perform public._verify_device(p_user_id, p_device_id, p_device_secret);
  v_row := public._book_core(null, p_user_id, p_room_id, 'quick', null, null, 5);
  return to_jsonb(v_row);
end;
$$;

create or replace function public.cancel_booking(
  p_user_id uuid,
  p_device_id uuid,
  p_device_secret text,
  p_booking_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.bookings;
begin
  perform public._verify_device(p_user_id, p_device_id, p_device_secret);
  v_row := public._cancel_core(null, p_user_id, p_booking_id);
  return to_jsonb(v_row);
end;
$$;

create or replace function public.release_booking(
  p_user_id uuid,
  p_device_id uuid,
  p_device_secret text,
  p_booking_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.bookings;
begin
  perform public._verify_device(p_user_id, p_device_id, p_device_secret);
  v_row := public._release_core(null, p_user_id, p_booking_id);
  return to_jsonb(v_row);
end;
$$;

-- ---------------------------------------------------------------------
-- Privileges: only the public RPCs are callable by the anon key.
-- ---------------------------------------------------------------------
revoke all on function public._normalize_name(text) from public, anon, authenticated;
revoke all on function public._verify_device(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public._book_core(timestamptz, uuid, uuid, text, date, time, integer) from public, anon, authenticated;
revoke all on function public._cancel_core(timestamptz, uuid, uuid) from public, anon, authenticated;
revoke all on function public._release_core(timestamptz, uuid, uuid) from public, anon, authenticated;

grant execute on function public.register_user(text, uuid, text) to anon, authenticated;
grant execute on function public.create_booking(uuid, uuid, text, uuid, date, time, integer) to anon, authenticated;
grant execute on function public.quick_book(uuid, uuid, text, uuid) to anon, authenticated;
grant execute on function public.cancel_booking(uuid, uuid, text, uuid) to anon, authenticated;
grant execute on function public.release_booking(uuid, uuid, text, uuid) to anon, authenticated;
