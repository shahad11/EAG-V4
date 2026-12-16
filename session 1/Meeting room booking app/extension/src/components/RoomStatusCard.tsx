import type { Booking } from '../types';
import { formatTime } from '../utils/time';
import { roomStatus } from '../utils/availability';
import { ROOM_NAME } from '../config';

interface Props {
  todayBookings: Booking[];
  now: Date;
  size?: 'compact' | 'large';
}

/** Shows "Vacant" or "Occupied by NAME until TIME". Meeting titles are never shown. */
export function RoomStatusCard({ todayBookings, now, size = 'compact' }: Props) {
  const { occupied, current, next } = roomStatus(todayBookings, now);

  if (occupied && current) {
    return (
      <div className={`status-card occupied ${size}`}>
        <div className="status-title">● Occupied</div>
        <div className="status-detail">
          by {current.display_name_snapshot} until {formatTime(current.scheduled_end_at)}
        </div>
        {next && <NextLine name={next.display_name_snapshot} startIso={next.scheduled_start_at} />}
      </div>
    );
  }

  return (
    <div className={`status-card vacant ${size}`}>
      <div className="status-title">✓ {ROOM_NAME} — Vacant</div>
      {next ? (
        <NextLine name={next.display_name_snapshot} startIso={next.scheduled_start_at} />
      ) : (
        <div className="status-detail">No more bookings today.</div>
      )}
    </div>
  );
}

function NextLine({ name, startIso }: { name: string; startIso: string }) {
  return <div className="status-next">Next booking: {name} at {formatTime(startIso)}</div>;
}
