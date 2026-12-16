import { useCallback, useRef, useState } from 'react';
import { cancelBooking, createScheduledBooking, quickBook, releaseBooking } from '../services/bookings';
import { errorText } from '../services/errors';
import { requestAlarmSync } from '../services/messaging';
import type { Identity, UiMessage } from '../types';
import { formatRange, minutesToHhmm, saudiDate } from '../utils/time';

/**
 * Booking actions shared by the popup and the dashboard.
 * - `busy` blocks duplicate clicks while a request is in flight.
 * - Every action refetches (via `onDone`) and tells the background worker to re-sync reminders.
 * - The server re-checks everything; any rejection is shown as its own message.
 */
export function useBookingActions(identity: Identity, onDone: () => Promise<void> | void) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<UiMessage | null>(null);
  const inFlight = useRef(false);

  const run = useCallback(
    async (work: () => Promise<string>) => {
      if (inFlight.current) return; // duplicate click guard
      inFlight.current = true;
      setBusy(true);
      setMessage(null);
      try {
        const text = await work();
        setMessage({ kind: 'success', text });
        requestAlarmSync();
      } catch (err) {
        setMessage({ kind: 'error', text: errorText(err) });
      } finally {
        try {
          await onDone();
        } finally {
          inFlight.current = false;
          setBusy(false);
        }
      }
    },
    [onDone],
  );

  const bookQuick = useCallback(
    () =>
      run(async () => {
        const b = await quickBook(identity);
        return `Booking confirmed: ${formatRange(b.scheduled_start_at, b.scheduled_end_at)}`;
      }),
    [identity, run],
  );

  const bookScheduled = useCallback(
    (startMinute: number, durationMin: number) =>
      run(async () => {
        const b = await createScheduledBooking(
          identity,
          saudiDate(),
          minutesToHhmm(startMinute),
          durationMin,
        );
        return `Booking confirmed: ${formatRange(b.scheduled_start_at, b.scheduled_end_at)}`;
      }),
    [identity, run],
  );

  const cancel = useCallback(
    (bookingId: string) =>
      run(async () => {
        await cancelBooking(identity, bookingId);
        return 'Booking cancelled. The slot is now free.';
      }),
    [identity, run],
  );

  const release = useCallback(
    (bookingId: string) =>
      run(async () => {
        await releaseBooking(identity, bookingId);
        return 'Meeting ended. The room is available now.';
      }),
    [identity, run],
  );

  return { busy, message, setMessage, bookQuick, bookScheduled, cancel, release };
}
