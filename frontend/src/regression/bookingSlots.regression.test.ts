import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildDefaultSlot, isSlotWithinAdvanceLimit, slotToInterval } from '../lib/bookingSlots';
import { toZonedParts } from '../lib/datetime';

const timezone = 'Europe/Moscow';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('FE-03: автоматически предложенный слот пригоден для бронирования', () => {
  it.each([
    ['до открытия офиса', '2026-11-20T05:00:00.000Z'],
    ['между четвертями часа', '2026-11-20T06:07:00.000Z'],
    ['ровно на четверти часа', '2026-11-20T06:15:00.000Z'],
    ['через 30 секунд после четверти часа', '2026-11-20T06:15:30.000Z'],
    ['в 19:00', '2026-11-20T16:00:00.000Z'],
    ['в 19:30', '2026-11-20T16:30:00.000Z'],
    ['в 19:45', '2026-11-20T16:45:00.000Z'],
    ['после закрытия офиса', '2026-11-20T17:05:00.000Z'],
  ])('%s: начало строго в будущем, конец не позже 20:00 того же дня', (_label, now) => {
    vi.setSystemTime(new Date(now));
    const interval = slotToInterval(buildDefaultSlot(timezone), timezone);
    const start = toZonedParts(interval.startsAt, timezone);
    const end = toZonedParts(interval.endsAt, timezone);

    expect.soft(interval.startsAt.getTime()).toBeGreaterThan(Date.now());
    expect.soft(start.hour * 60 + start.minute).toBeGreaterThanOrEqual(9 * 60);
    expect.soft(end.hour * 60 + end.minute).toBeLessThanOrEqual(20 * 60);
    expect.soft([end.year, end.month, end.day]).toEqual([start.year, start.month, start.day]);
  });
});

describe('FE-04: лимит совпадает с серверным правилом 30 × 24 часа', () => {
  beforeEach(() => { vi.setSystemTime(new Date('2026-11-20T07:00:00.000Z')); });

  it.each([
    ['за 15 минут до границы', '09:45', true],
    ['ровно на границе', '10:00', true],
    ['через 15 минут после границы', '10:15', false],
    ['вечером последнего календарного дня', '19:00', false],
  ])('%s', (_label, startTime, expected) => {
    expect(isSlotWithinAdvanceLimit({
      isoDate: '2026-12-20', startTime, durationMinutes: 15,
    }, timezone)).toBe(expected);
  });
});
