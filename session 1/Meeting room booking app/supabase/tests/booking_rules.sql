-- =====================================================================
-- booking_rules.sql — automated checks for the booking rules (rules v2).
--
-- HOW TO RUN: Supabase dashboard -> SQL Editor -> paste the whole file -> Run.
-- Every check uses a FIXED Saudi clock (2030-01-15), so results do not depend on
-- the real date. Test data uses the prefix "zz" and is removed at the end.
-- The result table lists one row per check. Any row starting with FAIL is a bug.
--
-- Each scenario uses its own room and its own users, so the per-user cooldown
-- from one scenario cannot affect another.
-- =====================================================================

create temp table if not exists t_results (n serial, msg text);
create temp table if not exists t_ids (k text primary key, v uuid);
truncate t_results, t_ids;

-- Expect the statement to be REJECTED.
create or replace function public._t_reject(p_label text, p_sql text) returns void
language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    insert into t_results (msg) values ('PASS rejected: ' || p_label || '  ->  ' || sqlerrm);
    return;
  end;
  insert into t_results (msg) values ('FAIL accepted (should be rejected): ' || p_label);
end;
$$;

-- Expect the statement to be ACCEPTED.
create or replace function public._t_ok(p_label text, p_sql text) returns void
language plpgsql as $$
begin
  execute p_sql;
  insert into t_results (msg) values ('PASS accepted: ' || p_label);
exception when others then
  insert into t_results (msg) values ('FAIL rejected (should be accepted): ' || p_label || '  ->  ' || sqlerrm);
end;
$$;

-- Book through _book_core at a fixed clock. Prints the stored start, end and length when accepted.
create or replace function public._t_book(
  p_label text, p_expect boolean, p_now text, p_user text, p_room text,
  p_type text, p_date date, p_time time, p_dur integer
) returns void
language plpgsql as $$
declare
  v_b public.bookings;
begin
  begin
    v_b := public._book_core(p_now::timestamptz,
                             (select v from t_ids where k = p_user),
                             (select v from t_ids where k = p_room),
                             p_type, p_date, p_time, p_dur);
  exception when others then
    if p_expect then
      insert into t_results (msg) values ('FAIL rejected (should be accepted): ' || p_label || '  ->  ' || sqlerrm);
    else
      insert into t_results (msg) values ('PASS rejected: ' || p_label || '  ->  ' || sqlerrm);
    end if;
    return;
  end;

  if p_expect then
    insert into t_results (msg) values (
      'PASS accepted: ' || p_label || '  [stored ' ||
      to_char(v_b.scheduled_start_at at time zone 'Asia/Riyadh', 'HH24:MI') || '-' ||
      to_char(v_b.scheduled_end_at at time zone 'Asia/Riyadh', 'HH24:MI') || ', ' ||
      v_b.duration_minutes || ' min, ' || v_b.booking_type || ']');
  else
    insert into t_results (msg) values ('FAIL accepted (should be rejected): ' || p_label);
  end if;
end;
$$;

-- ---- test data --------------------------------------------------------
insert into public.rooms (name)
select 'zz-test room ' || l from unnest(array['A','B','C','D','E','F','G','H','I','J','K','L','M','N','O','P','Q','R','S','T','U','V','W','X']) l;
insert into t_ids (k, v) select 'room' || right(name, 1), id from public.rooms where name like 'zz-test room %';

insert into public.users (display_name, normalized_name, device_id, device_secret_hash)
select 'zz User' || lpad(i::text, 2, '0'), 'zz user' || lpad(i::text, 2, '0'), gen_random_uuid(),
       encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex')
from generate_series(1, 47) i;
insert into t_ids (k, v)
select 'u' || lpad(i::text, 2, '0'), id from public.users, generate_series(1, 47) i
where normalized_name = 'zz user' || lpad(i::text, 2, '0');

-- Clock used by the scenarios below: 2030-01-15 09:00 Saudi time unless stated.

-- ---- 1. Back-to-back and short gaps (normal bookings) ------------------
-- Room A: back-to-back is allowed
select public._t_book('u01 10:00 for 10 min (room A)', true, '2030-01-15 09:00:00+03', 'u01', 'roomA', 'normal', '2030-01-15', '10:00', 10);
select public._t_book('u02 10:10 for 10 min, starts exactly when u01 ends', true, '2030-01-15 09:00:00+03', 'u02', 'roomA', 'normal', '2030-01-15', '10:10', 10);

-- Room B: the reported case. 10:00-10:10 then 10:12-10:22 leaves a 2-minute gap.
select public._t_book('u03 10:00 for 10 min (room B)', true, '2030-01-15 09:00:00+03', 'u03', 'roomB', 'normal', '2030-01-15', '10:00', 10);
select public._t_book('u04 10:12 leaves a 2-minute gap after u03', false, '2030-01-15 09:00:00+03', 'u04', 'roomB', 'normal', '2030-01-15', '10:12', 10);
select public._t_book('u05 10:13 leaves a 3-minute gap after u03', true, '2030-01-15 09:00:00+03', 'u05', 'roomB', 'normal', '2030-01-15', '10:13', 10);

-- Room C: short gap before a future booking, overlap, and back-to-back before it
select public._t_book('u06 11:00 for 10 min (future, room C)', true, '2030-01-15 09:00:00+03', 'u06', 'roomC', 'normal', '2030-01-15', '11:00', 10);
select public._t_book('u07 10:48 for 10 min leaves a 2-minute gap before 11:00', false, '2030-01-15 09:00:00+03', 'u07', 'roomC', 'normal', '2030-01-15', '10:48', 10);
select public._t_book('u08 10:55 for 10 min overlaps 11:00', false, '2030-01-15 09:00:00+03', 'u08', 'roomC', 'normal', '2030-01-15', '10:55', 10);
select public._t_book('u09 10:50 for 10 min ends exactly at 11:00', true, '2030-01-15 09:00:00+03', 'u09', 'roomC', 'normal', '2030-01-15', '10:50', 10);

-- ---- 2. Duration limits ----------------------------------------------------
select public._t_book('25-minute normal booking', false, '2030-01-15 09:00:00+03', 'u10', 'roomD', 'normal', '2030-01-15', '14:00', 25);

-- ---- 3. Closing time ---------------------------------------------------------
select public._t_book('u11 18:50 for 10 min (ends exactly 19:00)', true, '2030-01-15 09:00:00+03', 'u11', 'roomE', 'normal', '2030-01-15', '18:50', 10);
select public._t_book('u12 18:45 for 20 min (ends 19:05)', false, '2030-01-15 09:00:00+03', 'u12', 'roomE', 'normal', '2030-01-15', '18:45', 20);

-- ---- 4. Past, tomorrow, before opening ---------------------------------------
select public._t_book('start 13:30 booked at 14:00 (past)', false, '2030-01-15 14:00:00+03', 'u13', 'roomF', 'normal', '2030-01-15', '13:30', 10);
select public._t_book('booking for tomorrow', false, '2030-01-15 09:00:00+03', 'u14', 'roomF', 'normal', '2030-01-16', '10:00', 10);
select public._t_book('start 07:30 (before 08:00 opening)', false, '2030-01-15 07:00:00+03', 'u15', 'roomF', 'normal', '2030-01-15', '07:30', 10);

-- ---- 5. Book Now when the room is FREE (clock 10:00) -------------------------
select public._t_book('Book Now, room free: starts now, 3 min', true, '2030-01-15 10:00:00+03', 'u16', 'roomG', 'quick', null, null, 3);

-- Next booking at 10:04 leaves a 1-minute gap after Book Now (10:00-10:03)
select public._t_book('u17 10:04 booked (room H setup)', true, '2030-01-15 09:00:00+03', 'u17', 'roomH', 'normal', '2030-01-15', '10:04', 10);
select public._t_book('Book Now at 10:00 leaves a 1-minute gap before 10:04', false, '2030-01-15 10:00:00+03', 'u18', 'roomH', 'quick', null, null, 3);

-- Next booking at 10:06 leaves exactly 3 minutes: allowed
select public._t_book('u19 10:06 booked (room I setup)', true, '2030-01-15 09:00:00+03', 'u19', 'roomI', 'normal', '2030-01-15', '10:06', 10);
select public._t_book('Book Now at 10:00 with 3 free minutes before 10:06', true, '2030-01-15 10:00:00+03', 'u20', 'roomI', 'quick', null, null, 3);

-- Next booking at 10:03 is back-to-back with Book Now: allowed
select public._t_book('u21 10:03 booked (room J setup)', true, '2030-01-15 09:00:00+03', 'u21', 'roomJ', 'normal', '2030-01-15', '10:03', 10);
select public._t_book('Book Now at 10:00 ends exactly when 10:03 starts', true, '2030-01-15 10:00:00+03', 'u22', 'roomJ', 'quick', null, null, 3);

-- ---- 6. Book Now while the room is OCCUPIED (clock 10:05) --------------------
-- Occupied by u23 10:00-10:10. Book Now starts 5 minutes after: 10:15-10:18.
select public._t_book('u23 10:00 for 10 min (room K setup)', true, '2030-01-15 09:00:00+03', 'u23', 'roomK', 'normal', '2030-01-15', '10:00', 10);
select public._t_book('Book Now at 10:05 while occupied: starts 10:15, 3 min', true, '2030-01-15 10:05:00+03', 'u24', 'roomK', 'quick', null, null, 3);

-- Occupied by u25 10:00-10:10, next booking at 10:20. Book Now 10:15-10:18 leaves 2 minutes: rejected.
select public._t_book('u25 10:00 for 10 min (room L setup)', true, '2030-01-15 09:00:00+03', 'u25', 'roomL', 'normal', '2030-01-15', '10:00', 10);
select public._t_book('u26 10:20 for 10 min (room L setup)', true, '2030-01-15 09:00:00+03', 'u26', 'roomL', 'normal', '2030-01-15', '10:20', 10);
select public._t_book('Book Now at 10:05 would leave 2 minutes before 10:20: rejected', false, '2030-01-15 10:05:00+03', 'u27', 'roomL', 'quick', null, null, 3);

-- Occupied by u28 10:00-10:10, next booking at 10:23. Book Now 10:15-10:18 leaves 5 minutes: allowed.
select public._t_book('u28 10:00 for 10 min (room M setup)', true, '2030-01-15 09:00:00+03', 'u28', 'roomM', 'normal', '2030-01-15', '10:00', 10);
select public._t_book('u29 10:23 for 10 min (room M setup)', true, '2030-01-15 09:00:00+03', 'u29', 'roomM', 'normal', '2030-01-15', '10:23', 10);
select public._t_book('Book Now at 10:05 with 5 free minutes before 10:23: allowed', true, '2030-01-15 10:05:00+03', 'u30', 'roomM', 'quick', null, null, 3);

-- Back-to-back chain: u31 10:00-10:10, u32 10:10-10:20. Book Now at 10:05 starts after the chain: 10:25-10:28.
select public._t_book('u31 10:00 for 10 min (room N setup)', true, '2030-01-15 09:00:00+03', 'u31', 'roomN', 'normal', '2030-01-15', '10:00', 10);
select public._t_book('u32 10:10 for 10 min, back-to-back (room N setup)', true, '2030-01-15 09:00:00+03', 'u32', 'roomN', 'normal', '2030-01-15', '10:10', 10);
select public._t_book('Book Now at 10:05 after a 2-booking chain: starts 10:25 (chain end 10:20 + 5)', true, '2030-01-15 10:05:00+03', 'u33', 'roomN', 'quick', null, null, 3);

-- Chain ends 10:20, Book Now would be 10:25-10:28, but u34 already has 10:27: overlap, rejected.
select public._t_book('u34 10:00 for 10 min (room P setup)', true, '2030-01-15 09:00:00+03', 'u34', 'roomP', 'normal', '2030-01-15', '10:00', 10);
select public._t_book('u35 10:10 back-to-back (room P setup)', true, '2030-01-15 09:00:00+03', 'u35', 'roomP', 'normal', '2030-01-15', '10:10', 10);
select public._t_book('u36 10:27 (room P setup)', true, '2030-01-15 09:00:00+03', 'u36', 'roomP', 'normal', '2030-01-15', '10:27', 10);
select public._t_book('Book Now at 10:05 after chain would overlap 10:27: rejected', false, '2030-01-15 10:05:00+03', 'u37', 'roomP', 'quick', null, null, 3);

-- ---- 7. Book Now near closing (clock 18:57 and 18:58) -----------------------
select public._t_book('Book Now at 18:57 ends exactly 19:00', true, '2030-01-15 18:57:00+03', 'u38', 'roomQ', 'quick', null, null, 3);
select public._t_book('Book Now at 18:58 would end 19:01', false, '2030-01-15 18:58:00+03', 'u39', 'roomR', 'quick', null, null, 3);

-- ---- 8. Cooldown applies only to the most recent user (20 minutes) ------------
-- Room S: u40 is the most recent user (started 10:00, ends 10:20). Cooldown until 10:40.
select public._t_book('u40 books 10:00-10:20 (room S)', true, '2030-01-15 09:00:00+03', 'u40', 'roomS', 'normal', '2030-01-15', '10:00', 20);
select public._t_book('u40 (most recent user) tries 10:30 at 10:25: inside cooldown', false, '2030-01-15 10:25:00+03', 'u40', 'roomS', 'normal', '2030-01-15', '10:30', 10);
select public._t_book('u40 (most recent user) books 10:40 at 10:25: exactly at cooldown end', true, '2030-01-15 10:25:00+03', 'u40', 'roomS', 'normal', '2030-01-15', '10:40', 10);

-- Room V: u01 uses the room 10:00-10:10. u01 is blocked for 20 minutes; everyone else is not.
select public._t_book('u01 10:00-10:10 (room V)', true, '2030-01-15 09:00:00+03', 'u01', 'roomV', 'normal', '2030-01-15', '10:00', 10);
select public._t_book('u01 (most recent user) Book Now at 10:05: inside cooldown', false, '2030-01-15 10:05:00+03', 'u01', 'roomV', 'quick', null, null, 3);
select public._t_book('u02 Book Now at 10:05 (someone else): starts 10:15', true, '2030-01-15 10:05:00+03', 'u02', 'roomV', 'quick', null, null, 3);
select public._t_book('u01 schedules 10:25 at 10:05: inside cooldown', false, '2030-01-15 10:05:00+03', 'u01', 'roomV', 'normal', '2030-01-15', '10:25', 10);

-- Room W: u04 finishes at 10:10, then u05 uses the room immediately. u04 is no longer the most recent user.
select public._t_book('u04 10:00-10:10 (room W)', true, '2030-01-15 09:00:00+03', 'u04', 'roomW', 'normal', '2030-01-15', '10:00', 10);
select public._t_book('u05 Book Now at 10:13 right after u04 (3 free minutes): starts 10:13', true, '2030-01-15 10:13:00+03', 'u05', 'roomW', 'quick', null, null, 3);
select public._t_book('u04 books 10:45 at 10:40 (u05 is now the most recent user): accepted', true, '2030-01-15 10:40:00+03', 'u04', 'roomW', 'normal', '2030-01-15', '10:45', 10);

-- Room X: u06 ends 10:10; at 10:40 the 20-minute cooldown is over, so u06 can book again.
select public._t_book('u06 10:00-10:10 (room X)', true, '2030-01-15 09:00:00+03', 'u06', 'roomX', 'normal', '2030-01-15', '10:00', 10);
select public._t_book('u06 Book Now at 10:40 (cooldown over): accepted', true, '2030-01-15 10:40:00+03', 'u06', 'roomX', 'quick', null, null, 3);

-- ---- 9. Cancel (future bookings only, owner only) ----------------------------
select public._t_book('u41 books 10:00-10:20 (room T)', true, '2030-01-15 09:00:00+03', 'u41', 'roomT', 'normal', '2030-01-15', '10:00', 20);
select public._t_reject('u42 cancels u41 booking (not owner)', $$select public._cancel_core('2030-01-15 09:00:00+03', (select v from t_ids where k='u42'), (select id from public.bookings where room_id=(select v from t_ids where k='roomT')))$$);
select public._t_ok('u41 cancels own future booking', $$select public._cancel_core('2030-01-15 09:00:00+03', (select v from t_ids where k='u41'), (select id from public.bookings where room_id=(select v from t_ids where k='roomT')))$$);
select public._t_book('Slot free after cancel: u43 books 10:00-10:20', true, '2030-01-15 09:00:00+03', 'u43', 'roomT', 'normal', '2030-01-15', '10:00', 20);

-- ---- 10. Release (active bookings only, owner only) ---------------------------
select public._t_book('u44 books 10:00-10:20 (room U)', true, '2030-01-15 09:00:00+03', 'u44', 'roomU', 'normal', '2030-01-15', '10:00', 20);
select public._t_reject('Release a future booking (must cancel instead)', $$select public._release_core('2030-01-15 09:30:00+03', (select v from t_ids where k='u44'), (select id from public.bookings where room_id=(select v from t_ids where k='roomU')))$$);
select public._t_reject('u45 releases u44 active booking (not owner)', $$select public._release_core('2030-01-15 10:05:00+03', (select v from t_ids where k='u45'), (select id from public.bookings where room_id=(select v from t_ids where k='roomU')))$$);
select public._t_ok('u44 releases own active booking at 10:05', $$select public._release_core('2030-01-15 10:05:00+03', (select v from t_ids where k='u44'), (select id from public.bookings where room_id=(select v from t_ids where k='roomU')))$$);
select public._t_book('Room free after release: u46 Book Now at 10:05 starts 10:05', true, '2030-01-15 10:05:00+03', 'u46', 'roomU', 'quick', null, null, 3);

-- ---- 11. Registration: duplicate names ----------------------------------------
select public._t_ok('Register "  Zz   Test   Name  "', $$select public.register_user('  zz   Test   Name  ', gen_random_uuid(), repeat('a', 64))$$);
select public._t_reject('Register "zz test name" (duplicate, different case)', $$select public.register_user('zz test name', gen_random_uuid(), repeat('b', 64))$$);

-- ---- 12. Identity check on the public RPC ---------------------------------------
select public._t_reject('create_booking with a wrong device secret', $$select public.create_booking((select v from t_ids where k='u01'), gen_random_uuid(), 'wrong-secret-wrong-secret-wrong-secret', (select v from t_ids where k='roomA'), current_date, '12:00', 10)$$);

-- ---- results and cleanup ---------------------------------------------------------
select msg as result from t_results order by n;

delete from public.bookings where room_id in (select id from public.rooms where name like 'zz-test room %');
delete from public.rooms where name like 'zz-test room %';
delete from public.users where normalized_name like 'zz%';
drop function if exists public._t_reject(text, text);
drop function if exists public._t_ok(text, text);
drop function if exists public._t_book(text, boolean, text, text, text, text, date, time, integer);
