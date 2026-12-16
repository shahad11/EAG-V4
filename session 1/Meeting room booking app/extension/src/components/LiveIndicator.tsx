import type { LiveState } from '../hooks/useRoomData';

const TEXT: Record<LiveState, string> = {
  live: 'Live',
  connecting: 'Connecting…',
  offline: 'Reconnecting… (data still refreshes on focus)',
};

/** Small status dot for the realtime connection. Correctness never depends on it. */
export function LiveIndicator({ state }: { state: LiveState }) {
  return (
    <span className={`live live-${state}`} title={TEXT[state]}>
      <span className="live-dot" /> {state === 'live' ? 'Live' : state === 'connecting' ? 'Connecting' : 'Offline'}
    </span>
  );
}
