import { ROOM_ID } from '../config';
import type { Booking, Identity } from '../types';
import { getSupabase } from './supabase';
import { toAppError } from './errors';

const BOOKING_COLUMNS =
  'id, room_id, user_id, display_name_snapshot, booking_date, scheduled_start_at, scheduled_end_at, duration_minutes, booking_type, status, actual_end_at, cancelled_at, released_at, created_at, updated_at';

/** Bookings for the room between two Saudi dates (inclusive). Anyone may read these. */
export async function fetchBookingsBetween(fromDate: string, toDate: string): Promise<Booking[]> {
  const { data, error } = await getSupabase()
    .from('bookings')
    .select(BOOKING_COLUMNS)
    .eq('room_id', ROOM_ID)
    .gte('booking_date', fromDate)
    .lte('booking_date', toDate)
    .order('scheduled_start_at', { ascending: true });
  if (error) throw toAppError(error);
  return (data ?? []) as Booking[];
}

/** Read one booking by id (used by the background worker before it shows a reminder). */
export async function fetchBookingById(id: string): Promise<Booking | null> {
  const { data, error } = await getSupabase()
    .from('bookings')
    .select(BOOKING_COLUMNS)
    .eq('id', id)
    .maybeSingle();
  if (error) throw toAppError(error);
  return (data as Booking | null) ?? null;
}

/** The current user's booked (not cancelled or released) bookings for one Saudi date. */
export async function fetchMyBookedOn(identity: Identity, ymd: string): Promise<Booking[]> {
  const { data, error } = await getSupabase()
    .from('bookings')
    .select(BOOKING_COLUMNS)
    .eq('room_id', ROOM_ID)
    .eq('user_id', identity.userId)
    .eq('booking_date', ymd)
    .eq('status', 'booked')
    .order('scheduled_start_at', { ascending: true });
  if (error) throw toAppError(error);
  return (data ?? []) as Booking[];
}

function baseParams(identity: Identity) {
  return {
    p_user_id: identity.userId,
    p_device_id: identity.deviceId,
    p_device_secret: identity.deviceSecret,
  };
}

/** Scheduled booking for today. startHHMM is Saudi time, e.g. "10:07". */
export async function createScheduledBooking(
  identity: Identity,
  bookingDate: string,
  startHHMM: string,
  durationMin: number,
): Promise<Booking> {
  const { data, error } = await getSupabase().rpc('create_booking', {
    ...baseParams(identity),
    p_room_id: ROOM_ID,
    p_booking_date: bookingDate,
    p_start_time: startHHMM,
    p_duration_minutes: durationMin,
  });
  if (error) throw toAppError(error);
  return data as Booking;
}

/** "Book Now – 3 Min": the server picks the start time and length. */
export async function quickBook(identity: Identity): Promise<Booking> {
  const { data, error } = await getSupabase().rpc('quick_book', {
    ...baseParams(identity),
    p_room_id: ROOM_ID,
  });
  if (error) throw toAppError(error);
  return data as Booking;
}

export async function cancelBooking(identity: Identity, bookingId: string): Promise<Booking> {
  const { data, error } = await getSupabase().rpc('cancel_booking', {
    ...baseParams(identity),
    p_booking_id: bookingId,
  });
  if (error) throw toAppError(error);
  return data as Booking;
}

export async function releaseBooking(identity: Identity, bookingId: string): Promise<Booking> {
  const { data, error } = await getSupabase().rpc('release_booking', {
    ...baseParams(identity),
    p_booking_id: bookingId,
  });
  if (error) throw toAppError(error);
  return data as Booking;
}
