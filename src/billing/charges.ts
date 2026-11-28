/**
 * Pure billing calculations (no database) so they can be unit-tested.
 * All money is integer paise. Rounding is to the nearest paisa.
 */

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export interface LineInput {
  quantity: number; // e.g. 3 (days), 1, 10 (tablets); up to 2 decimals
  unitPrice: number; // paise
  discountAmount?: number; // paise, on this line, before tax
  taxRatePercent?: number; // e.g. 0, 5, 12, 18
}

export interface LineTotals {
  gross: number; // quantity × unit price
  discountAmount: number;
  taxAmount: number;
  amount: number; // gross − discount + tax
}

export function computeLine({ quantity, unitPrice, discountAmount = 0, taxRatePercent = 0 }: LineInput): LineTotals {
  const gross = Math.round(quantity * unitPrice);
  const discount = Math.min(Math.max(0, discountAmount), gross);
  const taxable = gross - discount;
  const taxAmount = Math.round((taxable * taxRatePercent) / 100);
  return { gross, discountAmount: discount, taxAmount, amount: taxable + taxAmount };
}

export interface BillTotals {
  subtotal: number;
  discountAmount: number;
  taxAmount: number;
  totalAmount: number;
}

export function computeBillTotals(lines: LineInput[]): BillTotals {
  return lines.map(computeLine).reduce<BillTotals>(
    (t, l) => ({
      subtotal: t.subtotal + l.gross,
      discountAmount: t.discountAmount + l.discountAmount,
      taxAmount: t.taxAmount + l.taxAmount,
      totalAmount: t.totalAmount + l.amount,
    }),
    { subtotal: 0, discountAmount: 0, taxAmount: 0, totalAmount: 0 },
  );
}

/** "YYYY-MM-DD" of a moment, in India time. */
export function istDateOf(moment: Date): string {
  return new Date(moment.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Last millisecond of an Indian calendar day. */
function istEndOfDay(dateOnly: string): Date {
  return new Date(new Date(`${dateOnly}T23:59:59.999Z`).getTime() - IST_OFFSET_MS);
}

function nextDate(dateOnly: string): string {
  const d = new Date(`${dateOnly}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export interface BedStay {
  id: string;
  label: string; // e.g. "Semi-private bed S-201-A"
  assignedAt: Date;
  releasedAt: Date | null;
  dailyCharge: number;
  nursingChargePerDay: number;
}

export interface RoomChargeLine {
  stayId: string;
  label: string;
  fromDate: string;
  toDate: string;
  days: number;
  dailyCharge: number;
  nursingChargePerDay: number;
}

/**
 * Room-day rule: every Indian calendar day the patient is admitted counts as one day — including the
 * admission day and the discharge day — and is charged at the bed occupied at the end of that day
 * (or at discharge, on the last day). A same-day admission and discharge is one day.
 */
export function computeRoomCharges(stays: BedStay[], admittedAt: Date, endAt: Date): RoomChargeLine[] {
  const lines: RoomChargeLine[] = [];
  const lastDate = istDateOf(endAt);
  for (let date = istDateOf(admittedAt); date <= lastDate; date = nextDate(date)) {
    const eod = istEndOfDay(date);
    const moment = eod < endAt ? eod : endAt;
    const stay = stays.find((s) => s.assignedAt <= moment && (s.releasedAt === null || s.releasedAt >= moment));
    if (!stay) continue;
    const last = lines.at(-1);
    if (last && last.stayId === stay.id && nextDate(last.toDate) === date) {
      last.toDate = date;
      last.days++;
    } else {
      lines.push({
        stayId: stay.id,
        label: stay.label,
        fromDate: date,
        toDate: date,
        days: 1,
        dailyCharge: stay.dailyCharge,
        nursingChargePerDay: stay.nursingChargePerDay,
      });
    }
  }
  return lines;
}
