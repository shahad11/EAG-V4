import { BookingControls } from '../components/BookingControls';
import { Banner } from '../components/Banner';
import { BookingList } from '../components/BookingList';
import { HistoryPanel } from '../components/HistoryPanel';
import { IdentityGate } from '../components/IdentityGate';
import { LiveIndicator } from '../components/LiveIndicator';
import { RoomStatusCard } from '../components/RoomStatusCard';
import { Timeline } from '../components/Timeline';
import { LoadingLine } from '../components/Banner';
import { ROOM_NAME } from '../config';
import { useBookingActions } from '../hooks/useBookingActions';
import { useNow } from '../hooks/useNow';
import { useRoomData } from '../hooks/useRoomData';
import type { Identity } from '../types';
import { bookingsOnDate } from '../utils/availability';
import { formatClockWithSeconds, saudiDate } from '../utils/time';

export function App() {
  return <IdentityGate>{(identity) => <Dashboard identity={identity} />}</IdentityGate>;
}

function Dashboard({ identity }: { identity: Identity }) {
  const { bookings, loading, error, live, refresh } = useRoomData();
  const now = useNow();
  const actions = useBookingActions(identity, refresh);

  const today = saudiDate(now);
  const todays = bookingsOnDate(bookings, today);

  return (
    <div className="dash">
      <header className="dash-header">
        <div>
          <h1>Meeting Room Tracker</h1>
          <div className="muted">
            {ROOM_NAME} · {today} · {formatClockWithSeconds(now)} Saudi time
          </div>
        </div>
        <div className="dash-who">
          <LiveIndicator state={live} />
          <div>
            Signed in as <strong>{identity.displayName}</strong>
          </div>
        </div>
      </header>

      <Banner message={actions.message} />
      {error && (
        <div className="banner banner-error">
          {error}{' '}
          <button type="button" className="link" onClick={() => void refresh()}>
            Retry
          </button>
        </div>
      )}

      <div className="dash-grid">
        <section className="card">
          <h2>Current room status</h2>
          {loading ? <LoadingLine /> : <RoomStatusCard todayBookings={todays} now={now} size="large" />}
        </section>

        <section className="card">
          <h2>Book the room</h2>
          <BookingControls
            identity={identity}
            allBookings={bookings}
            todayBookings={todays}
            now={now}
            actions={actions}
          />
        </section>
      </div>

      <section className="card">
        <h2>Today&apos;s visual timeline</h2>
        {loading ? <LoadingLine /> : <Timeline bookings={todays} now={now} />}
      </section>

      <section className="card">
        <h2>Today&apos;s schedule</h2>
        {loading ? (
          <LoadingLine />
        ) : (
          <BookingList
            bookings={todays}
            now={now}
            identity={identity}
            actions={actions}
            mode="full"
            emptyText="No bookings yet today."
          />
        )}
      </section>

      <section className="card">
        <h2>Booking history (last 10 days)</h2>
        {loading ? <LoadingLine /> : <HistoryPanel bookings={bookings} now={now} />}
      </section>
    </div>
  );
}
