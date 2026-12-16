import { useEffect, useState, type ReactNode } from 'react';
import { isConfigured } from '../config';
import { clearIdentity, loadIdentity, type IdentityState } from '../services/identity';
import type { Identity } from '../types';
import { LoadingLine } from './Banner';
import { RegisterScreen } from './RegisterScreen';

interface Props {
  compact?: boolean;
  children: (identity: Identity) => ReactNode;
}

/**
 * Decides what to show before the booking screen:
 * - not configured -> setup message
 * - no identity -> first-run registration
 * - damaged identity -> explain and offer a reset
 * - identity ok -> children(identity)
 */
export function IdentityGate({ children }: Props) {
  const [state, setState] = useState<IdentityState | null>(null);

  useEffect(() => {
    void loadIdentity().then(setState);
  }, []);

  if (!isConfigured()) {
    return (
      <div className="panel-msg">
        <h2>Setup needed</h2>
        <p>
          This extension is not connected to Supabase yet. Add <code>VITE_SUPABASE_URL</code> and{' '}
          <code>VITE_SUPABASE_PUBLISHABLE_KEY</code> to <code>extension/.env</code>, then run{' '}
          <code>npm run build</code> again.
        </p>
      </div>
    );
  }

  if (!state) return <LoadingLine />;

  if (state.status === 'none') {
    return <RegisterScreen onRegistered={(identity) => setState({ status: 'ok', identity })} />;
  }

  if (state.status === 'corrupt') {
    return (
      <div className="panel-msg">
        <h2>Local identity problem</h2>
        <p className="muted">{state.reason}</p>
        <p>
          Reset this device to register again. Your past bookings stay in the schedule under your old
          name.
        </p>
        <button
          type="button"
          className="btn btn-primary"
          onClick={async () => {
            await clearIdentity();
            setState({ status: 'none' });
          }}
        >
          Reset and register again
        </button>
      </div>
    );
  }

  return <>{children(state.identity)}</>;
}
