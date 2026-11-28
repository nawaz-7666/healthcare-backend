/**
 * Date/time helpers. The hospital runs on India Standard Time (UTC+05:30, no daylight saving).
 * Calendar dates travel as "YYYY-MM-DD" strings and are stored in @db.Date columns as UTC midnight.
 * Times of day travel and are stored as "HH:mm".
 */
import { z } from 'zod';

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export const dateOnlySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD')
  .refine((value) => !Number.isNaN(parseDateOnly(value).getTime()) && formatDateOnly(parseDateOnly(value)) === value, 'Invalid date');

export const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use the format HH:mm (24-hour)');

/** "2026-11-28" → Date at 2026-11-28T00:00:00Z (for @db.Date columns). */
export function parseDateOnly(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

/** Date from a @db.Date column → "2026-11-28". */
export function formatDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Today's calendar date in India, optionally shifted by whole days. */
export function istToday(offsetDays = 0): string {
  const nowIst = new Date(Date.now() + IST_OFFSET_MS);
  nowIst.setUTCDate(nowIst.getUTCDate() + offsetDays);
  return nowIst.toISOString().slice(0, 10);
}

/** Minutes since midnight, India time, right now. */
export function istNowMinutes(): number {
  const nowIst = new Date(Date.now() + IST_OFFSET_MS);
  return nowIst.getUTCHours() * 60 + nowIst.getUTCMinutes();
}

export function istYear(): number {
  return Number(istToday().slice(0, 4));
}

/** 0 = Sunday ... 6 = Saturday */
export function dayOfWeek(dateOnly: string): number {
  return parseDateOnly(dateOnly).getUTCDay();
}

export function timeToMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

export function minutesToTime(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}
