import {
  CLOSE_MINUTE,
  MIN_USABLE_GAP_MIN,
  OPEN_MINUTE,
  QUICK_DURATION_MIN,
  QUICK_WAIT_MIN,
  SAME_USER_COOLDOWN_MIN,
} from '../config';
import type { Booking, DisplayStatus } from '../types';
import { formatClock, minutesToHhmm, saudiDate, saudiInstant, saudiMinuteOfDay } from './time';

/*
 * Client-side helpers. They make the UI explain itself and disable buttons early.
 * The database RPC functions (migration 005) re-check every rule and have the final word.
 */

const MS_PER_MIN = 60_000;

/** Derived display status. Only booked / cancelled / released exist in the database. */
export function deriveStatus(b: Booking, now: Date): DisplayStatus {
  if (b.status === 'cancelled') return 'cancelled';
  if (b.status === 'released') return 'released';
  const start = new Date(b.scheduled_start_at).getTime();
  const end = new Date(b.scheduled_end_at).getTime();
  const t = now.getTime();
  if (t >= end) return 'completed';
  if (t >= start) return 'active';
  return 'upcoming';
}

/** Bookings for one Saudi calendar date, in chronological order. */
export function bookingsOnDate(all: Booking[], ymd: string): Booking[] {
  return all
    .filter((b) => b.booking_date === ymd)
    .sort((a, b) => a.scheduled_start_at.localeCompare(b.scheduled_start_at));
}

/** Live bookings only (cancelled and released ones never block the room). */
function liveBookings(bookings: Booking[]): Booking[] {
  return bookings.filter((b) => b.status === 'booked');
}

export interface RoomStatus {
  occupied: boolean;
  current: Booking | null;
  next: Booking | null;
}

export function roomStatus(todayBookings: Booking[], now: Date): RoomStatus {
  const live = liveBookings(todayBookings);
  const current = live.find((b) => deriveStatus(b, now) === 'active') ?? null;
  const next =
    live
      .filter((b) => deriveStatus(b, now) === 'upcoming')
      .sort((a, b) => a.scheduled_start_at.localeCompare(b.scheduled_start_at))[0] ?? null;
  return { occupied: current !== null, current, next };
}

export type BoundaryProblem = 'overlap' | 'short-gap-before' | 'short-gap-after';

/**
 * Checks a new booking [start, end) against the live bookings of the day.
 *  - 'overlap': it collides with a live booking.
 *  - 'short-gap-before': free time between the previous booking and this one is 1-2 minutes.
 *  - 'short-gap-after': free time between this one and the next booking is 1-2 minutes.
 * Back-to-back (0 minutes) and 3+ minutes are fine.
 */
export function findBoundaryProblem(todayBookings: Booking[], start: Date, end: Date): BoundaryProblem | null {
  const minGap = MIN_USABLE_GAP_MIN * MS_PER_MIN;
  const s = start.getTime();
  const e = end.getTime();
  const live = liveBookings(todayBookings).map((b) => ({
    s: new Date(b.scheduled_start_at).getTime(),
    e: new Date(b.scheduled_end_at).getTime(),
  }));

  if (live.some((b) => s < b.e && b.s < e)) return 'overlap';

  let prevEnd: number | null = null;
  let nextStart: number | null = null;
  for (const b of live) {
    if (b.e <= s && (prevEnd === null || b.e > prevEnd)) prevEnd = b.e;
    if (b.s >= e && (nextStart === null || b.s < nextStart)) nextStart = b.s;
  }

  if (prevEnd !== null && s > prevEnd && s - prevEnd < minGap) return 'short-gap-before';
  if (nextStart !== null && nextStart > e && nextStart - e < minGap) return 'short-gap-after';
  return null;
}

/**
 * End of the back-to-back chain of live bookings that is running now, or null if the room is free.
 * A chain continues while the next booking starts exactly when the previous one ends.
 */
export function currentChainEnd(todayBookings: Booking[], now: Date): number | null {
  const live = liveBookings(todayBookings);
  const active = live.find((b) => deriveStatus(b, now) === 'active');
  if (!active) return null;

  let end = new Date(active.scheduled_end_at).getTime();
  for (;;) {
    const next = live.find((b) => new Date(b.scheduled_start_at).getTime() === end);
    if (!next) return end;
    end = new Date(next.scheduled_end_at).getTime();
  }
}

/**
 * Cooldown for the most recent user only. The most recent user is the live booking (booked or released)
 * that started last, at or before now. That user cannot start a new booking until 20 minutes after their
 * scheduled end. Everyone else can book right away. Returns the blocking booking, or null.
 */
export function findCooldownConflict(
  todayBookings: Booking[],
  userId: string,
  start: Date,
  now: Date,
): Booking | null {
  const nowMs = now.getTime();
  let last: Booking | null = null;
  let lastStart = -Infinity;
  for (const b of todayBookings) {
    if (b.status !== 'booked' && b.status !== 'released') continue;
    const bs = new Date(b.scheduled_start_at).getTime();
    if (bs <= nowMs && bs > lastStart) {
      last = b;
      lastStart = bs;
    }
  }
  if (!last || last.user_id !== userId) return null;

  const cd = SAME_USER_COOLDOWN_MIN * MS_PER_MIN;
  const cooldownEnd = new Date(last.scheduled_end_at).getTime() + cd;
  return start.getTime() < cooldownEnd ? last : null;
}

/** The message shown when the cooldown blocks a booking. */
export function cooldownMessage(last: Booking): string {
  const until = new Date(new Date(last.scheduled_end_at).getTime() + SAME_USER_COOLDOWN_MIN * MS_PER_MIN);
  return `You were the last person in the room. You can book again at ${formatClock(until)} (20 minutes after your meeting ends).`;
}

export interface Availability {
  enabled: boolean;
  reason: string | null;
  /** True when a meeting is running and Book Now will start after it. */
  occupied: boolean;
  /** Planned Book Now window (only set when enabled). */
  startAt: Date | null;
  endAt: Date | null;
}

/** Can the "Book Now" button be used right now, and when would it run? */
export function quickBookAvailability(allBookings: Booking[], userId: string, now: Date): Availability {
  const today = saudiDate(now);
  const todays = allBookings.filter((b) => b.booking_date === today);
  const disabled = (reason: string, occupied = false): Availability => ({
    enabled: false,
    reason,
    occupied,
    startAt: null,
    endAt: null,
  });

  const chainEnd = currentChainEnd(todays, now);
  const occupied = chainEnd !== null;

  // Free room: start at the current minute. Occupied: start 5 minutes after the running chain ends.
  const startMs =
    chainEnd === null
      ? Math.floor(now.getTime() / MS_PER_MIN) * MS_PER_MIN
      : chainEnd + QUICK_WAIT_MIN * MS_PER_MIN;
  const start = new Date(startMs);
  const end = new Date(startMs + QUICK_DURATION_MIN * MS_PER_MIN);

  const startMinute = saudiMinuteOfDay(start);
  if (startMinute < OPEN_MINUTE) {
    return disabled('The meeting room opens at 8:00 AM.', occupied);
  }
  if (startMinute + QUICK_DURATION_MIN > CLOSE_MINUTE) {
    return disabled(
      occupied
        ? `After the current meeting, a ${QUICK_DURATION_MIN}-minute Book Now would run past the 7:00 PM closing time.`
        : `The meeting room closes at 7:00 PM. A ${QUICK_DURATION_MIN}-minute booking would run past closing.`,
      occupied,
    );
  }

  const problem = findBoundaryProblem(todays, start, end);
  if (problem === 'overlap') {
    return disabled('The room is not free for a booking at that time.', occupied);
  }
  if (problem) {
    return disabled(
      `Book Now needs at least ${MIN_USABLE_GAP_MIN} free minutes before and after it. The next booking leaves less than that.`,
      occupied,
    );
  }

  const cooldown = findCooldownConflict(todays, userId, start, now);
  if (cooldown) {
    return disabled(cooldownMessage(cooldown), occupied);
  }

  return { enabled: true, reason: null, occupied, startAt: start, endAt: end };
}

/** Preliminary checks for the scheduled-booking form. The server repeats them all. */
export function validateScheduleInput(
  todayBookings: Booking[],
  userId: string,
  startMinute: number,
  durationMin: number,
  now: Date,
): string | null {
  const today = saudiDate(now);
  if (!Number.isFinite(startMinute)) return 'Please choose a start time.';
  if (![5, 10, 15, 20].includes(durationMin)) return 'Duration must be 5, 10, 15 or 20 minutes.';
  if (startMinute < OPEN_MINUTE) return 'Bookings cannot start before 8:00 AM.';
  if (startMinute + durationMin > CLOSE_MINUTE) return 'Bookings must finish by 7:00 PM.';

  const nowMinute = saudiMinuteOfDay(now);
  if (startMinute < nowMinute) return 'That start time has already passed.';

  const start = saudiInstant(today, minutesToHhmm(startMinute));
  const end = new Date(start.getTime() + durationMin * MS_PER_MIN);

  switch (findBoundaryProblem(todayBookings, start, end)) {
    case 'overlap':
      return 'This slot is unavailable.';
    case 'short-gap-before':
      return `This start time would leave less than ${MIN_USABLE_GAP_MIN} minutes after the previous booking. Gaps between bookings must be 0 or at least ${MIN_USABLE_GAP_MIN} minutes.`;
    case 'short-gap-after':
      return `This booking would leave less than ${MIN_USABLE_GAP_MIN} minutes before the next booking. Gaps between bookings must be 0 or at least ${MIN_USABLE_GAP_MIN} minutes.`;
    default:
      break;
  }

  const cooldown = findCooldownConflict(todayBookings, userId, start, now);
  if (cooldown) {
    return cooldownMessage(cooldown);
  }
  return null;
}
