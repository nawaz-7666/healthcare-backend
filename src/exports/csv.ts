/**
 * CSV that opens cleanly in Excel: UTF-8 with a byte-order mark (so ₹ and Indian names display),
 * CRLF line endings, quoted cells, and protection against spreadsheet formula injection.
 */
export type Cell = string | number | boolean | null | undefined | Date;

function cell(value: Cell): string {
  if (value == null) return '';
  let s = value instanceof Date ? value.toISOString() : String(value);
  // A cell starting with = + - @ (or tab/CR) could run as a formula in Excel: prefix it with a quote.
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: Cell[][]): string {
  return '﻿' + [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

/** Paise → rupees as a number Excel can add up (kept numeric so negative amounts are not mistaken for formulas). */
export const rupees = (paise: number | null | undefined) => (paise == null ? null : Math.round(paise) / 100);

/** A moment as "28-11-2026 21:04" in India time. */
export function istDateTime(d: Date | null | undefined): string | null {
  if (!d) return null;
  const ist = new Date(d.getTime() + 5.5 * 3600 * 1000).toISOString();
  return `${ist.slice(8, 10)}-${ist.slice(5, 7)}-${ist.slice(0, 4)} ${ist.slice(11, 16)}`;
}

/** A @db.Date value as "28-11-2026". */
export const dateOnly = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10).split('-').reverse().join('-') : null);
