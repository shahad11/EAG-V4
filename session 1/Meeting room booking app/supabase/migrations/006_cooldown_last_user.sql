-- =====================================================================
-- 006_cooldown_last_user.sql — the 20-minute cooldown now applies only to the
-- most recent user of the room. Run after 005.
--
-- "Most recent user" = the booking (booked or released, not cancelled) that
-- started latest at or before now today.
--   - That user cannot book again (Book Now or scheduled) until 20 minutes after
--     their booking's scheduled end.
--   - Every other employee can book immediately.
-- Earlier meetings that are no longer the most recent do not block anyone.
-- =====================================================================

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
  c_quick_minutes constant integer := 3;
  c_quick_wait_minutes constant integer := 5;
  v_now timestamptz;
  v_today date;
  v_user public.users;
  v_room public.rooms;
  v_start timestamptz;
  v_end timestamptz;
  v_duration integer;
  v_open timestamptz;
  v_close timestamptz;
  v_chain_end timestamptz;
  v_next_end timestamptz;
  v_prev_end timestamptz;
  v_next_start timestamptz;
  v_min_gap interval;
  v_cooldown interval;
  v_last public.bookings;
  v_row public.bookings;
begin
  if p_booking_type not in ('normal', 'quick') then
    raise exception 'Invalid booking type.';
  end if;

  v_now := coalesce(p_now, clock_timestamp());
  v_today := (v_now at time zone c_tz)::date;

  -- 1) Serialize every booking attempt for this room and Saudi date.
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

  v_min_gap := make_interval(mins => v_room.min_usable_gap_minutes);
  v_cooldown := make_interval(mins => v_room.same_user_cooldown_minutes);

  -- 3) Start time and duration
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

    -- 4) Not in the past
    if v_start < v_now then
      raise exception 'Booking cannot start in the past.';
    end if;
  else
    -- Book Now: 3 minutes.
    v_duration := c_quick_minutes;

    -- Is a meeting running right now?
    select b.scheduled_end_at into v_chain_end
    from public.bookings b
    where b.room_id = p_room_id
      and b.status = 'booked'
      and b.booking_date = v_today
      and b.scheduled_start_at <= v_now
      and v_now < b.scheduled_end_at
    limit 1;

    if found then
      -- Follow the back-to-back chain: each booking that starts exactly when the previous one ends.
      loop
        select b.scheduled_end_at into v_next_end
        from public.bookings b
        where b.room_id = p_room_id
          and b.status = 'booked'
          and b.booking_date = v_today
          and b.scheduled_start_at = v_chain_end
        limit 1;
        exit when not found;
        v_chain_end := v_next_end;
      end loop;

      v_start := v_chain_end + make_interval(mins => c_quick_wait_minutes);
    else
      -- Room is free: start at the current minute (seconds dropped).
      v_start := date_trunc('minute', v_now);
    end if;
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

  -- 6) No overlap with a live booking.
  if exists (
    select 1 from public.bookings b
    where b.room_id = p_room_id
      and b.status = 'booked'
      and b.booking_date = v_today
      and v_start < b.scheduled_end_at
      and b.scheduled_start_at < v_end
  ) then
    raise exception 'This slot is unavailable.';
  end if;

  -- 7) Gap rule: free time of 1-2 minutes between bookings is never allowed.
  select max(b.scheduled_end_at) into v_prev_end
  from public.bookings b
  where b.room_id = p_room_id and b.status = 'booked' and b.booking_date = v_today
    and b.scheduled_end_at <= v_start;

  select min(b.scheduled_start_at) into v_next_start
  from public.bookings b
  where b.room_id = p_room_id and b.status = 'booked' and b.booking_date = v_today
    and b.scheduled_start_at >= v_end;

  if v_prev_end is not null and v_start > v_prev_end and v_start - v_prev_end < v_min_gap then
    if p_booking_type = 'quick' then
      raise exception 'Book Now needs at least 3 free minutes after the previous booking.';
    end if;
    raise exception 'This start time would leave a gap of less than 3 minutes after the previous booking. Gaps between bookings must be 0 or at least 3 minutes.';
  end if;

  if v_next_start is not null and v_next_start > v_end and v_next_start - v_end < v_min_gap then
    if p_booking_type = 'quick' then
      raise exception 'Book Now needs at least 3 free minutes before the next booking.';
    end if;
    raise exception 'This booking would leave a gap of less than 3 minutes before the next booking. Gaps between bookings must be 0 or at least 3 minutes.';
  end if;

  -- 8) Cooldown for the most recent user only: the booking that started last (up to now).
  --    That user cannot book again until 20 minutes after its scheduled end.
  --    Released bookings count with their original scheduled end. Cancelled bookings do not.
  select b.* into v_last
  from public.bookings b
  where b.room_id = p_room_id
    and b.status in ('booked', 'released')
    and b.booking_date = v_today
    and b.scheduled_start_at <= v_now
  order by b.scheduled_start_at desc
  limit 1;

  if found and v_last.user_id = p_user_id and v_start < v_last.scheduled_end_at + v_cooldown then
    raise exception 'You were the last person in the room. You can book again at % (20 minutes after your meeting ends).',
      to_char((v_last.scheduled_end_at + v_cooldown) at time zone c_tz, 'HH12:MI AM');
  end if;

  -- 9) Insert (the exclusion constraint is the last line of defence)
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
