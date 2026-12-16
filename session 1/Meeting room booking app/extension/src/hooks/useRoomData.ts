import { useCallback, useEffect, useRef, useState } from 'react';
import { ROOM_ID, HISTORY_DAYS } from '../config';
import { fetchBookingsBetween } from '../services/bookings';
import { getSupabase } from '../services/supabase';
import { errorText } from '../services/errors';
import type { Booking } from '../types';
import { addDays, saudiDate } from '../utils/time';

export type LiveState = 'connecting' | 'live' | 'offline';

/**
 * Loads the last 10 Saudi days of bookings (today included) and keeps them fresh.
 * Refetch triggers: mount (popup/dashboard opened), window focus, realtime INSERT/UPDATE,
 * and after any action (the action hook calls refresh). Realtime only speeds things up;
 * a refetch always gives the correct answer.
 */
export function useRoomData() {
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState<LiveState>('connecting');
  const requestSeq = useRef(0);

  const refresh = useCallback(async () => {
    const seq = ++requestSeq.current;
    const to = saudiDate();
    const from = addDays(to, -(HISTORY_DAYS - 1));
    try {
      const rows = await fetchBookingsBetween(from, to);
      if (seq !== requestSeq.current) return; // a newer request already answered
      setBookings(rows);
      setError(null);
    } catch (err) {
      if (seq !== requestSeq.current) return;
      setError(errorText(err));
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, []);

  // Initial load and refetch on focus / tab visibility.
  useEffect(() => {
    void refresh();
    const onFocus = () => void refresh();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refresh]);

  // Realtime: any new or updated booking in this room triggers a refetch.
  useEffect(() => {
    let client;
    try {
      client = getSupabase();
    } catch {
      setLive('offline');
      return;
    }

    const channel = client
      .channel(`room-bookings-${ROOM_ID}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'bookings', filter: `room_id=eq.${ROOM_ID}` },
        () => void refresh(),
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'bookings', filter: `room_id=eq.${ROOM_ID}` },
        () => void refresh(),
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') setLive('live');
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') setLive('offline');
        else setLive('connecting');
      });

    return () => {
      void client.removeChannel(channel);
    };
  }, [refresh]);

  return { bookings, loading, error, live, refresh };
}
