import type { Booking } from '../types';
import { deriveStatus } from '../utils/availability';
import { formatTime, saudiMinuteOfDay } from '../utils/time';

const START = 8 * 60; // 08:00
const END = 19 * 60; // 19:00
const SPAN = END - START;

interface Props {
  bookings: Booking[]; // today, any order
  now: Date;
}

/** Read-only visual timeline, 08:00–19:00 Saudi time. Not draggable or editable. */
export function Timeline({ bookings, now }: Props) {
  const nowMin = saudiMinuteOfDay(now);
  const pct = (m: number) => ((Math.min(Math.max(m, START), END) - START) / SPAN) * 100;
  const hours = Array.from({ length: END / 60 - START / 60 + 1 }, (_, i) => START / 60 + i);

  return (
    <div className="timeline" aria-label="Today's booking timeline">
      <div className="timeline-track">
        {bookings.map((b) => {
          const status = deriveStatus(b, now);
          const s = saudiMinuteOfDay(new Date(b.scheduled_start_at));
          const e = saudiMinuteOfDay(new Date(b.scheduled_end_at));
          const left = pct(s);
          const width = Math.max(pct(e) - left, 0.6); // keep very short bookings visible
          return (
            <div
              key={b.id}
              className={`tl-bar tl-${status}`}
              style={{ left: `${left}%`, width: `${width}%` }}
              title={`${formatTime(b.scheduled_start_at)} – ${formatTime(b.scheduled_end_at)} · ${b.display_name_snapshot} · ${status}`}
            >
              <span className="tl-label">{b.display_name_snapshot}</span>
            </div>
          );
        })}
        {nowMin >= START && nowMin <= END && (
          <div className="tl-now" style={{ left: `${pct(nowMin)}%` }} title="Now" />
        )}
      </div>
      <div className="tl-axis">
        {hours.map((h) => (
          <span key={h} style={{ left: `${pct(h * 60)}%` }}>
            {h % 12 === 0 ? 12 : h % 12}
            {h < 12 ? 'AM' : 'PM'}
          </span>
        ))}
      </div>
      <div className="tl-legend small">
        <span className="tl-chip tl-active" /> Active
        <span className="tl-chip tl-upcoming" /> Upcoming
        <span className="tl-chip tl-completed" /> Completed
        <span className="tl-chip tl-cancelled" /> Cancelled
        <span className="tl-chip tl-released" /> Released early
      </div>
    </div>
  );
}
