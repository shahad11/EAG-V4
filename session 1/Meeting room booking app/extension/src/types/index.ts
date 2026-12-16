export type BookingType = 'normal' | 'quick';
export type BookingStatus = 'booked' | 'cancelled' | 'released';

// Statuses shown in the UI. Active and Completed are derived from the clock.
export type DisplayStatus = 'upcoming' | 'active' | 'completed' | 'cancelled' | 'released';

export interface Booking {
  id: string;
  room_id: string;
  user_id: string;
  display_name_snapshot: string;
  booking_date: string; // YYYY-MM-DD (Saudi calendar date)
  scheduled_start_at: string; // timestamptz (ISO)
  scheduled_end_at: string;
  duration_minutes: number;
  booking_type: BookingType;
  status: BookingStatus;
  actual_end_at: string | null;
  cancelled_at: string | null;
  released_at: string | null;
  created_at: string;
  updated_at: string;
}

// Stored in chrome.storage.local. The secret never leaves this device except inside RPC calls.
export interface Identity {
  userId: string;
  displayName: string;
  deviceId: string;
  deviceSecret: string;
}

export interface UiMessage {
  kind: 'success' | 'error';
  text: string;
}
