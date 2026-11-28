import { computeBillTotals, computeLine, computeRoomCharges, istDateOf, type BedStay } from './charges.js';

/** A moment given in India time, e.g. ist('2026-11-25 09:00'). */
const ist = (s: string) => new Date(`${s.replace(' ', 'T')}:00+05:30`);

describe('computeLine', () => {
  it('multiplies quantity by unit price', () => {
    expect(computeLine({ quantity: 3, unitPrice: 250_000 })).toEqual({ gross: 750_000, discountAmount: 0, taxAmount: 0, amount: 750_000 });
  });

  it('applies discount before GST and rounds to the paisa', () => {
    // 10 tablets × ₹8.33 = ₹83.30, ₹3.30 off, 12% GST on ₹80 = ₹9.60
    expect(computeLine({ quantity: 10, unitPrice: 833, discountAmount: 330, taxRatePercent: 12 })).toEqual({
      gross: 8330,
      discountAmount: 330,
      taxAmount: 960,
      amount: 8960,
    });
  });

  it('never discounts more than the line value', () => {
    expect(computeLine({ quantity: 1, unitPrice: 10_000, discountAmount: 50_000 }).amount).toBe(0);
  });
});

describe('computeBillTotals', () => {
  it('sums lines', () => {
    expect(
      computeBillTotals([
        { quantity: 1, unitPrice: 40_000 },
        { quantity: 2, unitPrice: 10_000, discountAmount: 5_000, taxRatePercent: 12 },
      ]),
    ).toEqual({ subtotal: 60_000, discountAmount: 5_000, taxAmount: 1_800, totalAmount: 56_800 });
  });
});

describe('computeRoomCharges', () => {
  const general: BedStay = { id: 'a', label: 'General G-101-A', assignedAt: ist('2026-11-25 09:00'), releasedAt: null, dailyCharge: 150_000, nursingChargePerDay: 30_000 };

  it('counts the admission and discharge days (3 calendar days)', () => {
    const stay = { ...general, releasedAt: ist('2026-11-27 11:00') };
    const lines = computeRoomCharges([stay], stay.assignedAt, stay.releasedAt);
    expect(lines).toEqual([expect.objectContaining({ fromDate: '2026-11-25', toDate: '2026-11-27', days: 3 })]);
  });

  it('charges one day for a same-day admission and discharge', () => {
    const stay = { ...general, releasedAt: ist('2026-11-25 18:00') };
    expect(computeRoomCharges([stay], stay.assignedAt, stay.releasedAt)[0].days).toBe(1);
  });

  it('uses the bed occupied at the end of each day after a transfer', () => {
    const transferAt = ist('2026-11-26 15:00');
    const stays: BedStay[] = [
      { ...general, releasedAt: transferAt },
      { id: 'b', label: 'Private P-301', assignedAt: transferAt, releasedAt: ist('2026-11-28 10:00'), dailyCharge: 400_000, nursingChargePerDay: 50_000 },
    ];
    const lines = computeRoomCharges(stays, general.assignedAt, ist('2026-11-28 10:00'));
    expect(lines.map((l) => [l.label, l.days])).toEqual([
      ['General G-101-A', 1], // 25th
      ['Private P-301', 3], // 26th (moved before midnight), 27th, 28th
    ]);
  });

  it('handles the IST date boundary (late-night admission)', () => {
    expect(istDateOf(ist('2026-11-25 23:30'))).toBe('2026-11-25');
    expect(istDateOf(ist('2026-11-26 00:30'))).toBe('2026-11-26');
  });
});
