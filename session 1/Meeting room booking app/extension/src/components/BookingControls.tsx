import type { FormEvent } from 'react';
import { useState } from 'react';
import { QUICK_DURATION_MIN, QUICK_WAIT_MIN, SCHEDULE_DURATIONS } from '../config';
import type { Booking, Identity } from '../types';
import type { useBookingActions } from '../hooks/useBookingActions';
import { quickBookAvailability, validateScheduleInput } from '../utils/availability';
import { formatClock, hhmmToMinutes, minutesToHhmm, saudiMinuteOfDay } from '../utils/time';

type Actions = ReturnType<typeof useBookingActions>;

interface Props {
  identity: Identity;
  allBookings: Booking[];
  todayBookings: Booking[];
  now: Date;
  actions: Actions;
}

/** Quick Book button + scheduled booking form. The same controls appear in the popup and the dashboard. */
export function BookingControls({ identity, allBookings, todayBookings, now, actions }: Props) {
  const quick = quickBookAvailability(allBookings, identity.userId, now);

  // Default the start time to the next minute in Saudi time.
  const [startValue, setStartValue] = useState(() =>
    minutesToHhmm(Math.min(saudiMinuteOfDay(now) + 1, 23 * 60 + 59)),
  );
  const [duration, setDuration] = useState<number>(10);
  const [formError, setFormError] = useState<string | null>(null);

  const onSchedule = (e: FormEvent) => {
    e.preventDefault();
    if (actions.busy) return;
    if (!startValue) {
      setFormError('Please choose a start time.');
      return;
    }
    const startMinute = hhmmToMinutes(startValue);
    const problem = validateScheduleInput(todayBookings, identity.userId, startMinute, duration, now);
    if (problem) {
      setFormError(problem);
      return;
    }
    setFormError(null);
    void actions.bookScheduled(startMinute, duration);
  };

  return (
    <div className="controls">
      <button
        type="button"
        className="btn btn-quick"
        disabled={!quick.enabled || actions.busy}
        onClick={() => void actions.bookQuick()}
      >
        {actions.busy ? 'Working…' : `Book Now – ${QUICK_DURATION_MIN} Min`}
      </button>
      {quick.enabled && quick.occupied && quick.startAt && quick.endAt && (
        <div className="hint">
          The room is in use. Book Now will run from {formatClock(quick.startAt)} to{' '}
          {formatClock(quick.endAt)}, {QUICK_WAIT_MIN} minutes after the current meeting ends.
        </div>
      )}
      {!quick.enabled && quick.reason && <div className="hint">{quick.reason}</div>}

      <form className="schedule-form" onSubmit={onSchedule}>
        <div className="section-label">Schedule a booking (today)</div>
        <div className="row">
          <label className="field">
            <span>Start time</span>
            <input
              type="time"
              step={60}
              value={startValue}
              onChange={(e) => setStartValue(e.target.value)}
              disabled={actions.busy}
            />
          </label>
          <label className="field">
            <span>Duration</span>
            <select
              value={duration}
              onChange={(e) => setDuration(Number(e.target.value))}
              disabled={actions.busy}
            >
              {SCHEDULE_DURATIONS.map((d) => (
                <option key={d} value={d}>
                  {d} Min
                </option>
              ))}
            </select>
          </label>
        </div>
        {formError && <div className="field-error">{formError}</div>}
        <button type="submit" className="btn btn-primary" disabled={actions.busy}>
          {actions.busy ? 'Working…' : 'Book Meeting Room'}
        </button>
      </form>
    </div>
  );
}
