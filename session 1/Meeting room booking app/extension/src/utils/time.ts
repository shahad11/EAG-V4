import { TIMEZONE } from '../config';

// All display and calendar math is in Saudi Arabia time (Asia/Riyadh),
// no matter what timezone the employee's computer uses.

const dateFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const hmFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIMEZONE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const clockFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TIMEZONE,
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});

const clockWithSecondsFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TIMEZONE,
  hour: 'numeric',
  minute: '2-digit',
  second: '2-digit',
  hour12: true,
});

const dayFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TIMEZONE,
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});

/** Saudi calendar date as YYYY-MM-DD. */
export function saudiDate(d: Date = new Date()): string {
  return dateFmt.format(d);
}

/** Minutes since midnight in Saudi time (0..1439). */
export function saudiMinuteOfDay(d: Date): number {
  const [h, m] = hmFmt.format(d).split(':').map(Number);
  return h * 60 + m;
}

/** "10:07 AM" */
export function formatClock(d: Date): string {
  return clockFmt.format(d);
}

/** "10:07:33 AM" */
export function formatClockWithSeconds(d: Date): string {
  return clockWithSecondsFmt.format(d);
}

/** "10:07 AM" from an ISO timestamp. */
export function formatTime(iso: string): string {
  return clockFmt.format(new Date(iso));
}

/** "10:07 AM – 10:17 AM" */
export function formatRange(startIso: string, endIso: string): string {
  return `${formatTime(startIso)} – ${formatTime(endIso)}`;
}

/** "Thu, 15 Dec" style label for a YYYY-MM-DD string. */
export function formatDayLabel(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return dayFmt.format(new Date(Date.UTC(y, m - 1, d, 12)));
}

/** Adds n calendar days to a YYYY-MM-DD string. */
export function addDays(ymd: string, n: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

/** Minutes since midnight from "HH:MM" (the value of an <input type="time">). */
export function hhmmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/** Minutes since midnight to "HH:MM" for an <input type="time">. */
export function minutesToHhmm(total: number): string {
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Minutes since midnight to "10:07 AM". */
export function minutesToClock(total: number): string {
  const h24 = Math.floor(total / 60) % 24;
  const m = total % 60;
  const suffix = h24 < 12 ? 'AM' : 'PM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

/** Absolute instant for a Saudi date + "HH:MM" (Saudi is UTC+3 with no DST). */
export function saudiInstant(ymd: string, hhmm: string): Date {
  return new Date(`${ymd}T${hhmm}:00+03:00`);
}
