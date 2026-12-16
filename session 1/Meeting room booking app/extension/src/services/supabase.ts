import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL, isConfigured } from '../config';

// One client per page. Uses the publishable key only; no user session is kept,
// because employee identity is the device secret stored in chrome.storage.local.
let client: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient {
  if (!isConfigured()) {
    throw new Error(
      'The extension is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY to extension/.env and rebuild.',
    );
  }
  if (!client) {
    client = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
  }
  return client;
}
