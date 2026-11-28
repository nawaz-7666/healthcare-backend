import { istToday } from '../common/dates.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { SlotsService } from './slots.service.js';

function fakeDb(options: { onLeave?: boolean; booked?: string[]; sessions?: { startTime: string; endTime: string }[]; duration?: number }) {
  return {
    doctor: {
      findFirst: vi.fn(async () => ({
        slotDurationMinutes: options.duration ?? 15,
        schedules: options.sessions ?? [{ startTime: '10:00', endTime: '11:00' }],
        leaves: options.onLeave ? [{ id: 'l1' }] : [],
      })),
    },
    appointment: { findMany: vi.fn(async () => (options.booked ?? []).map((startTime) => ({ startTime }))) },
  } as unknown as PrismaService;
}

describe('SlotsService', () => {
  const tomorrow = istToday(1);

  it('splits each session into slots of the doctor duration', async () => {
    const service = new SlotsService(fakeDb({ sessions: [{ startTime: '10:00', endTime: '11:00' }, { startTime: '17:00', endTime: '17:30' }] }));
    const day = await service.forDay('d1', tomorrow);
    expect(day.slots.map((s) => s.startTime)).toEqual(['10:00', '10:15', '10:30', '10:45', '17:00', '17:15']);
    expect(day.slots[0]).toEqual({ startTime: '10:00', endTime: '10:15', available: true });
  });

  it('drops a partial slot at the end of a session', async () => {
    const service = new SlotsService(fakeDb({ sessions: [{ startTime: '10:00', endTime: '10:50' }], duration: 20 }));
    const day = await service.forDay('d1', tomorrow);
    expect(day.slots.map((s) => s.startTime)).toEqual(['10:00', '10:20']);
  });

  it('marks booked slots unavailable', async () => {
    const service = new SlotsService(fakeDb({ booked: ['10:15'] }));
    const day = await service.forDay('d1', tomorrow);
    expect(day.slots.find((s) => s.startTime === '10:15')?.available).toBe(false);
    expect(await service.findFreeSlot('d1', tomorrow, '10:15')).toBeNull();
    expect(await service.findFreeSlot('d1', tomorrow, '10:30')).not.toBeNull();
  });

  it('returns no slots on a leave day', async () => {
    const service = new SlotsService(fakeDb({ onLeave: true }));
    await expect(service.forDay('d1', tomorrow)).resolves.toMatchObject({ onLeave: true, slots: [] });
  });

  it('only allows booking from today up to 30 days ahead', () => {
    const service = new SlotsService(fakeDb({}));
    expect(service.isWithinBookingWindow(istToday())).toBe(true);
    expect(service.isWithinBookingWindow(istToday(30))).toBe(true);
    expect(service.isWithinBookingWindow(istToday(31))).toBe(false);
    expect(service.isWithinBookingWindow(istToday(-1))).toBe(false);
  });
});
