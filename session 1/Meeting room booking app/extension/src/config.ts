// Central configuration. Values come from extension/.env at build time.

export const SUPABASE_URL: string = import.meta.env.VITE_SUPABASE_URL ?? '';
export const SUPABASE_PUBLISHABLE_KEY: string = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '';
export const ROOM_ID: string =
  import.meta.env.VITE_ROOM_ID || '6f1c0a52-8d7e-4b1e-9a3c-2f5d7e9b0001';

export const ROOM_NAME = 'Meeting Room';
export const TIMEZONE = 'Asia/Riyadh';

// Display helpers only. The database (rooms table + RPC functions) is the authority.
export const SCHEDULE_DURATIONS = [5, 10, 15, 20] as const;
export const QUICK_DURATION_MIN = 3;   // Book Now length
export const QUICK_WAIT_MIN = 5;       // Book Now waits this long after a running meeting
export const MIN_USABLE_GAP_MIN = 3;   // free time between bookings must be 0 or at least this
export const SAME_USER_COOLDOWN_MIN = 20;
export const OPEN_MINUTE = 8 * 60;   // 08:00
export const CLOSE_MINUTE = 19 * 60; // 19:00
export const HISTORY_DAYS = 10;

export const IDENTITY_STORAGE_KEY = 'mrt_identity';

export function isConfigured(): boolean {
  return Boolean(SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY);
}
