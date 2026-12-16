import { useMemo, useState } from 'react';
import type { Booking, DisplayStatus } from '../types';
import { deriveStatus } from '../utils/availability';
import { formatDayLabel, formatTime } from '../utils/time';
import { StatusBadge } from './StatusBadge';

type Filter = 'all' | 'completed' | 'cancelled' | 'released';
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'completed', label: 'Completed' },
  { key: 'cancelled', label: 'Cancelled' },
  { key: 'released', label: 'Released' },
];

interface Props {
  /** Bookings from the last 10 Saudi days (today included). */
  bookings: Booking[];
  now: Date;
}

/** History table (newest first) with status filters, plus a 10-day summary. */
export function HistoryPanel({ bookings, now }: Props) {
  const [filter, setFilter] = useState<Filter>('all');

  const rows = useMemo(
    () =>
      [...bookings]
        .sort((a, b) =>
          a.booking_date === b.booking_date
            ? b.scheduled_start_at.localeCompare(a.scheduled_start_at)
            : b.booking_date.localeCompare(a.booking_date),
        )
        .map((b) => ({ b, status: deriveStatus(b, now) })),
    [bookings, now],
  );

  const visible = rows.filter(({ status }) => {
    if (filter === 'all') return true;
    return filter === 'completed' ? status === 'completed' : status === filter;
  });

  const summary = {
    total: bookings.length,
    minutes: bookings
      .filter((b) => b.status !== 'cancelled')
      .reduce((sum, b) => sum + b.duration_minutes, 0),
    cancelled: bookings.filter((b) => b.status === 'cancelled').length,
    releasedEarly: bookings.filter((b) => b.status === 'released').length,
  };

  return (
    <div>
      <div className="summary-grid">
        <Stat label="Total bookings" value={summary.total} />
        <Stat label="Scheduled minutes" value={summary.minutes} />
        <Stat label="Cancelled" value={summary.cancelled} />
        <Stat label="Released early" value={summary.releasedEarly} />
      </div>

      <div className="filters" role="group" aria-label="History filter">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            className={`chip ${filter === f.key ? 'chip-on' : ''}`}
            onClick={() => setFilter(f.key)}
          >
            {f.label}
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <div className="empty">No bookings match this filter in the last 10 days.</div>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Employee</th>
                <th>Start</th>
                <th>End</th>
                <th>Status</th>
                <th>Released at</th>
              </tr>
            </thead>
            <tbody>
              {visible.map(({ b, status }) => (
                <HistoryRow key={b.id} booking={b} status={status} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function HistoryRow({ booking: b, status }: { booking: Booking; status: DisplayStatus }) {
  const muted = status === 'cancelled';
  return (
    <tr className={muted ? 'row-muted' : ''}>
      <td>{formatDayLabel(b.booking_date)}</td>
      <td className={muted ? 'struck' : ''}>{b.display_name_snapshot}</td>
      <td>{formatTime(b.scheduled_start_at)}</td>
      <td>{formatTime(b.scheduled_end_at)}</td>
      <td>
        <StatusBadge status={status} />
      </td>
      <td>{b.released_at ? formatTime(b.released_at) : '—'}</td>
    </tr>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="stat">
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
    </div>
  );
}
