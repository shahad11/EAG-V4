import type { FormEvent } from 'react';
import { useState } from 'react';
import { registerEmployee } from '../services/identity';
import { errorText } from '../services/errors';
import type { Identity } from '../types';

interface Props {
  onRegistered: (identity: Identity) => void;
}

/** First run: the employee enters their name once. */
export function RegisterScreen({ onRegistered }: Props) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const identity = await registerEmployee(name);
      onRegistered(identity);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <div className="register">
      <h1>Welcome to Meeting Room Tracker</h1>
      <p className="muted">Enter your name to continue</p>
      <form onSubmit={submit}>
        <label className="field">
          <span>Employee Name</span>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Ahamed S"
            maxLength={40}
            autoFocus
            disabled={busy}
          />
        </label>
        {error && <div className="field-error">{error}</div>}
        <button type="submit" className="btn btn-primary" disabled={busy || name.trim().length < 2}>
          {busy ? 'Saving…' : 'Continue'}
        </button>
      </form>
      <p className="hint">Names must be unique. If yours is taken, add your surname or an initial.</p>
    </div>
  );
}
