import { IDENTITY_STORAGE_KEY } from '../config';
import type { Identity } from '../types';
import { normalizeDisplayName } from '../utils/names';
import { getSupabase } from './supabase';
import { AppError, toAppError } from './errors';

export type IdentityState =
  | { status: 'none' }
  | { status: 'ok'; identity: Identity }
  | { status: 'corrupt'; reason: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX_RE = /^[0-9a-f]{64}$/i;

/** RFC 4122 version-4 UUID built from crypto.getRandomValues(). */
export function randomUuid(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** 32 random bytes from crypto.getRandomValues(), as 64 hex characters. */
export function randomSecret(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (x) =>
    x.toString(16).padStart(2, '0'),
  ).join('');
}

function storage(): chrome.storage.LocalStorageArea {
  return chrome.storage.local;
}

export async function loadIdentity(): Promise<IdentityState> {
  let raw: unknown;
  try {
    const got = await storage().get(IDENTITY_STORAGE_KEY);
    raw = got[IDENTITY_STORAGE_KEY];
  } catch (err) {
    return { status: 'corrupt', reason: `Could not read local storage: ${(err as Error).message}` };
  }

  if (raw === undefined || raw === null) return { status: 'none' };

  const v = raw as Partial<Identity>;
  const valid =
    typeof v === 'object' &&
    typeof v.userId === 'string' && UUID_RE.test(v.userId) &&
    typeof v.deviceId === 'string' && UUID_RE.test(v.deviceId) &&
    typeof v.deviceSecret === 'string' && HEX_RE.test(v.deviceSecret) &&
    typeof v.displayName === 'string' && v.displayName.length > 0;

  if (!valid) {
    return { status: 'corrupt', reason: 'The saved device identity is damaged.' };
  }
  return { status: 'ok', identity: v as Identity };
}

export async function clearIdentity(): Promise<void> {
  await storage().remove(IDENTITY_STORAGE_KEY);
}

/**
 * First-run registration. The server stores only a hash of the secret.
 * The identity is saved locally after the server confirms the name.
 */
export async function registerEmployee(rawName: string): Promise<Identity> {
  const displayName = normalizeDisplayName(rawName);
  if (displayName.length < 2) {
    throw new AppError('Please enter at least 2 characters for your name.');
  }

  const deviceId = randomUuid();
  const deviceSecret = randomSecret();

  let data: { user_id: string; display_name: string } | null;
  try {
    const res = await getSupabase().rpc('register_user', {
      p_display_name: displayName,
      p_device_id: deviceId,
      p_device_secret: deviceSecret,
    });
    if (res.error) throw res.error;
    data = res.data as { user_id: string; display_name: string };
  } catch (err) {
    throw toAppError(err);
  }

  const identity: Identity = {
    userId: data.user_id,
    displayName: data.display_name,
    deviceId,
    deviceSecret,
  };
  await storage().set({ [IDENTITY_STORAGE_KEY]: identity });
  return identity;
}
