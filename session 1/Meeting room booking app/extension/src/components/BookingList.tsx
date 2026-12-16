import type { Booking, Identity } from '../types';
import type { useBookingActions } from '../hooks/useBookingActions';
import { deriveStatus } from '../utils/availability';
import { formatTime } from '../utils/time';
import { StatusBadge } from './StatusBadge';

type Actions = ReturnType<typeof useBookingActions>;

interface Props {
  bookings: Booking[]; // chronological
  now: Date;
  identity: Identity;
  actions: Actions;
  /** Popup shows only active and upcoming; the dashboard shows everything. */
  mode: 'popup' | 'full';
  emptyText?: string;
}

export function BookingList({ bookings, now, identity, actions, mode, emptyText }: Props) {
  const rows = bookings
    .map((b) => ({ b, status: deriveStatus(b, now) }))
    .filter(({ status }) => mode === 'full' || status === 'active' || status === 'upcoming');

  if (rows.length === 0) {
    return <div className="empty">{emptyText ?? 'No bookings today.'}</div>;
  }

  return (
    <ul className="booking-list">
      {rows.map(({ b, status }) => {
        const mine = b.user_id === identity.userId;
        const muted = status === 'cancelled' || status === 'released';
        return (
          <li key={b.id} className={`booking-row ${status} ${mine ? 'mine' : ''}`}>
            <div className="booking-main">
              <div className={`booking-time ${status === 'cancelled' ? 'struck' : ''}`}>
                {formatTime(b.scheduled_start_at)} – {formatTime(b.scheduled_end_at)}
              </div>
              <div className={`booking-name ${muted ? 'muted' : ''}`}>
                {b.display_name_snapshot}
                {mine && <span className="you"> (you)</span>}
              </div>
              {status === 'released' && b.released_at && (
                <div className="small muted">Ended at {formatTime(b.released_at)}</div>
              )}
            </div>
            <div className="booking-side">
              <StatusBadge status={status} />
              {mine && status === 'upcoming' && (
                <button
                  type="button"
                  className="btn btn-ghost btn-small"
                  disabled={actions.busy}
                  onClick={() => void actions.cancel(b.id)}
                >
                  Cancel
                </button>
              )}
              {mine && status === 'active' && (
                <button
                  type="button"
                  className="btn btn-danger btn-small"
                  disabled={actions.busy}
                  onClick={() => void actions.release(b.id)}
                >
                  End / Release
                </button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
