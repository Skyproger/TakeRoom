import {
  MAX_ADVANCE_DAYS,
  MINUTES_STEP,
  WORK_END_MINUTES,
  WORK_START_MINUTES,
  addDays,
  formatHm,
  isoDateFromParts,
  minutesFromParts,
  nowInZone,
  partsFromIsoDate,
  partsFromMinutes,
  zonedToUtc,
} from './datetime';

export interface FilterSlot {
  isoDate: string;
  startTime: string;
  durationMinutes: number;
}

export const DEFAULT_DURATION_OPTIONS = [15, 30, 45, 60, 75, 90, 105, 120];
export const CAPACITY_OPTIONS = [2, 4, 6, 8, 10, 12];

export function buildDefaultSlot(timezone: string): FilterSlot {
  const now = nowInZone(timezone);
  const todayIso = isoDateFromParts({
    year: now.year,
    month: now.month,
    day: now.day,
  });

  // Начало строго позже текущего времени, в том числе ровно на границе шага.
  let alignedMinutes = (Math.floor(minutesFromParts(now) / MINUTES_STEP) + 1) * MINUTES_STEP;
  let isoDate = todayIso;

  if (alignedMinutes > WORK_END_MINUTES - MINUTES_STEP) {
    const next = addDays({ year: now.year, month: now.month, day: now.day }, 1);
    isoDate = isoDateFromParts(next);
    alignedMinutes = WORK_START_MINUTES;
  }

  if (alignedMinutes < WORK_START_MINUTES) alignedMinutes = WORK_START_MINUTES;

  const startTime = formatHm(partsFromMinutes(alignedMinutes));
  return {
    isoDate,
    startTime,
    durationMinutes: Math.min(60, maxDurationForStart(startTime)),
  };
}

export function clampSlotDuration(slot: FilterSlot): FilterSlot {
  return {
    ...slot,
    durationMinutes: Math.min(slot.durationMinutes, maxDurationForStart(slot.startTime)),
  };
}

export function slotFromSearchParams(params: URLSearchParams): FilterSlot | null {
  const isoDate = params.get('date') ?? '';
  const startTime = params.get('start') ?? '';
  const durationMinutes = Number(params.get('duration'));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate) || !/^\d{2}:\d{2}$/.test(startTime)) {
    return null;
  }

  const date = partsFromIsoDate(isoDate);
  const actualDate = new Date(Date.UTC(date.year, date.month - 1, date.day));
  if (
    actualDate.getUTCFullYear() !== date.year ||
    actualDate.getUTCMonth() + 1 !== date.month ||
    actualDate.getUTCDate() !== date.day
  ) return null;

  const [hour, minute] = startTime.split(':').map(Number);
  const startMinutes = hour * 60 + minute;
  if (
    minute >= 60 || minute % MINUTES_STEP !== 0 ||
    startMinutes < WORK_START_MINUTES || startMinutes > WORK_END_MINUTES - MINUTES_STEP ||
    !DEFAULT_DURATION_OPTIONS.includes(durationMinutes) ||
    durationMinutes > maxDurationForStart(startTime)
  ) return null;

  return { isoDate, startTime, durationMinutes };
}

export function computeMinIsoDate(timezone: string): string {
  const now = nowInZone(timezone);
  return isoDateFromParts({ year: now.year, month: now.month, day: now.day });
}

export function computeMaxIsoDate(timezone: string): string {
  const now = nowInZone(timezone);
  const maxParts = addDays(
    { year: now.year, month: now.month, day: now.day },
    MAX_ADVANCE_DAYS,
  );
  return isoDateFromParts(maxParts);
}

export function slotToInterval(
  slot: FilterSlot,
  timezone: string,
): { startsAt: Date; endsAt: Date } {
  const dateParts = partsFromIsoDate(slot.isoDate);
  const [hour, minute] = slot.startTime.split(':').map(Number);
  const startsAt = zonedToUtc(
    { ...dateParts, hour, minute },
    timezone,
  );
  const endsAt = new Date(startsAt.getTime() + slot.durationMinutes * 60_000);
  return { startsAt, endsAt };
}

export function endMinutesFor(slot: FilterSlot): number {
  const [hour, minute] = slot.startTime.split(':').map(Number);
  return hour * 60 + minute + slot.durationMinutes;
}

export function maxDurationForStart(startTime: string): number {
  const [hour, minute] = startTime.split(':').map(Number);
  return Math.max(MINUTES_STEP, WORK_END_MINUTES - (hour * 60 + minute));
}

export function isSlotInFuture(slot: FilterSlot, timezone: string): boolean {
  const { startsAt } = slotToInterval(slot, timezone);
  return startsAt.getTime() > Date.now();
}

export function isSlotWithinAdvanceLimit(
  slot: FilterSlot,
  timezone: string,
): boolean {
  const { startsAt } = slotToInterval(slot, timezone);
  return startsAt.getTime() - Date.now() <= MAX_ADVANCE_DAYS * 24 * 60 * 60 * 1000;
}
