import { fetchBookingById, fetchMyBookedOn } from '../services/bookings';
import { loadIdentity } from '../services/identity';
import { saudiDate } from '../utils/time';
import { showNotification } from './notifications';

/*
 * Reminder rules (Asia/Riyadh times come from the database; alarms use epoch ms):
 *  - Scheduled (normal) booking: "starts in 5 minutes" at start-5 min,
 *    unless the booking was created less than 5 minutes before its start.
 *  - Every booking: "ends in 2 minutes" at end-2 min.
 *  - Quick Book: no start reminder.
 *  - Reminder times already in the past are ignored.
 *
 * Alarm names: booking:<booking_id>:start and booking:<booking_id>:end
 */

export const ALARM_PREFIX = 'booking:';
const START_LEAD_MS = 5 * 60_000;
const END_LEAD_MS = 2 * 60_000;
const ALARM_NAME_RE = /^booking:([0-9a-f-]{36}):(start|end)$/i;

/**
 * Rebuilds every reminder alarm for the signed-in employee, from the server's view of today's bookings.
 * If the network request fails, existing alarms are left alone (nothing is cleared).
 */
export async function syncBookingAlarms(): Promise<void> {
  const state = await loadIdentity();
  const now = Date.now();

  const bookings =
    state.status === 'ok' ? await fetchMyBookedOn(state.identity, saudiDate(new Date(now))) : [];

  await clearBookingAlarms();
  if (state.status !== 'ok') return;

  for (const b of bookings) {
    const start = Date.parse(b.scheduled_start_at);
    const end = Date.parse(b.scheduled_end_at);
    const created = Date.parse(b.created_at);

    if (b.booking_type === 'normal' && start - created >= START_LEAD_MS) {
      const when = start - START_LEAD_MS;
      if (when > now) await chrome.alarms.create(`${ALARM_PREFIX}${b.id}:start`, { when });
    }

    const endWhen = end - END_LEAD_MS;
    if (endWhen > now) await chrome.alarms.create(`${ALARM_PREFIX}${b.id}:end`, { when: endWhen });
  }
}

/** Removes every booking alarm (used when bookings change or the identity is reset). */
export async function clearBookingAlarms(): Promise<void> {
  const all = await chrome.alarms.getAll();
  await Promise.all(
    all.filter((a) => a.name.startsWith(ALARM_PREFIX)).map((a) => chrome.alarms.clear(a.name)),
  );
}

/** Called when an alarm fires. Re-checks the booking first, so a cancelled meeting never gets a reminder. */
export async function handleBookingAlarm(alarmName: string): Promise<void> {
  const match = ALARM_NAME_RE.exec(alarmName);
  if (!match) return;
  const [, bookingId, kind] = match;

  let booking;
  try {
    booking = await fetchBookingById(bookingId);
  } catch (err) {
    console.warn('[MRT] could not verify booking before reminder', err);
    return;
  }
  if (!booking || booking.status !== 'booked') return;

  const now = Date.now();
  if (kind === 'end' && now >= Date.parse(booking.scheduled_end_at)) return;
  if (kind === 'start' && now >= Date.parse(booking.scheduled_start_at)) return;

  const text =
    kind === 'start' ? 'Your meeting starts in 5 minutes' : 'Your booking ends in 2 minutes';
  await showNotification(`${bookingId}-${kind}`, text);
}
