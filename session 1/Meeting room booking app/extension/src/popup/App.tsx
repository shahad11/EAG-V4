import { BookingControls } from '../components/BookingControls';
import { Banner } from '../components/Banner';
import { BookingList } from '../components/BookingList';
import { IdentityGate } from '../components/IdentityGate';
import { LiveIndicator } from '../components/LiveIndicator';
import { RoomStatusCard } from '../components/RoomStatusCard';
import { LoadingLine } from '../components/Banner';
import { ROOM_NAME } from '../config';
import { useBookingActions } from '../hooks/useBookingActions';
import { useNow } from '../hooks/useNow';
import { useRoomData } from '../hooks/useRoomData';
import type { Identity } from '../types';
import { bookingsOnDate } from '../utils/availability';
import { formatClock, saudiDate } from '../utils/time';

export function App() {
  return <IdentityGate>{(identity) => <PopupScreen identity={identity} />}</IdentityGate>;
}

function PopupScreen({ identity }: { identity: Identity }) {
  const { bookings, loading, error, live, refresh } = useRoomData(); // refetch on open
  const now = useNow();
  const actions = useBookingActions(identity, refresh);

  const today = saudiDate(now);
  const todays = bookingsOnDate(bookings, today);

  return (
    <div className="popup">
      <header className="popup-header">
        <div>
          <div className="app-title">{ROOM_NAME}</div>
          <div className="muted small">Today — Saudi Time · {formatClock(now)}</div>
        </div>
        <LiveIndicator state={live} />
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

      {loading ? <LoadingLine /> : <RoomStatusCard todayBookings={todays} now={now} />}

      <BookingControls
        identity={identity}
        allBookings={bookings}
        todayBookings={todays}
        now={now}
        actions={actions}
      />

      <section className="section">
        <div className="section-label">Today&apos;s bookings</div>
        {loading ? (
          <LoadingLine />
        ) : (
          <BookingList
            bookings={todays}
            now={now}
            identity={identity}
            actions={actions}
            mode="popup"
            emptyText="No active or upcoming bookings today."
          />
        )}
      </section>

      <button
        type="button"
        className="btn btn-link"
        onClick={() => void chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') })}
      >
        Open Full Dashboard
      </button>
    </div>
  );
}
