import type { ResultFlag } from '../generated/prisma/enums.js';

/** Flags a numeric result against its reference range; non-numeric values are left NORMAL for the technician to judge. */
export function autoFlag(value: string, refLow: number | null, refHigh: number | null): ResultFlag {
  const n = Number(value.replace(/,/g, ''));
  if (value.trim() === '' || Number.isNaN(n)) return 'NORMAL';
  if (refLow != null && n < refLow) return 'LOW';
  if (refHigh != null && n > refHigh) return 'HIGH';
  return 'NORMAL';
}

/** Printable range, e.g. "12 - 17", "< 200", "> 40", or the free-text reference. */
export function formatRange(p: { refLow: number | null; refHigh: number | null; referenceText: string | null }): string | null {
  if (p.referenceText) return p.referenceText;
  if (p.refLow != null && p.refHigh != null) return `${p.refLow} - ${p.refHigh}`;
  if (p.refHigh != null) return `< ${p.refHigh}`;
  if (p.refLow != null) return `> ${p.refLow}`;
  return null;
}

type ItemStatus = 'ORDERED' | 'SAMPLE_COLLECTED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';

/** The order's status follows its tests: the least-advanced active test decides, unless all are done or cancelled. */
export function orderStatusFrom(items: ItemStatus[]): ItemStatus {
  const active = items.filter((s) => s !== 'CANCELLED');
  if (active.length === 0) return 'CANCELLED';
  if (active.every((s) => s === 'COMPLETED')) return 'COMPLETED';
  if (active.some((s) => s === 'COMPLETED' || s === 'IN_PROGRESS')) return 'IN_PROGRESS';
  if (active.every((s) => s === 'SAMPLE_COLLECTED')) return 'SAMPLE_COLLECTED';
  if (active.some((s) => s === 'SAMPLE_COLLECTED')) return 'IN_PROGRESS';
  return 'ORDERED';
}
