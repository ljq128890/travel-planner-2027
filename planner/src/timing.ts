import type { Mode, TransferWarning, Trip } from '@trip/contracts';

export const minute = 60_000;

export interface TimingOptions {
  // 有明确停止检票时间时，只扣除到达检票口之前的必要时间。
  beforeCutoffMin?: (trip: Trip) => number;
  // 缺少检票时间时，自发车时刻回推的总预留时间。
  beforeDepartureMin?: (trip: Trip) => number;
  afterArrivalMin?: (trip: Trip) => number;
  tightMarginMin?: number;
}

const before: Partial<Record<Mode, number>> = { flight: 60, rail: 15 };
const after: Partial<Record<Mode, number>> = { flight: 30, rail: 10 };

function milliseconds(minutes: number) {
  if (!Number.isSafeInteger(minutes) || minutes < 0) throw new RangeError('预留分钟数应为非负整数');
  return minutes * minute;
}

export function transferWarnings(
  from: string, margin: number | undefined, tight: number, lastService?: boolean,
): TransferWarning[] {
  const results: TransferWarning[] = [];
  if (margin !== undefined && margin <= tight) {
    const marginMin = Math.floor(margin / minute);
    results.push({ type: 'tight_transfer', marginMin,
      message: `${from}换乘时间紧张，扣除必要用时后剩余 ${marginMin} 分钟。` });
  }
  if (lastService) results.push({ type: 'last_service',
    message: `从${from}出发的是末班车，请预留时间，避免错过。` });
  return results;
}

export function taxiWarning(): TransferWarning {
  return { type: 'taxi_availability', message: '末段仅查到打车接驳，当地可能叫不到车，请提前确认。' };
}

export function createTiming(options: TimingOptions = {}) {
  const tight = milliseconds(options.tightMarginMin ?? 15);
  function arriveBy(trip: Trip) {
    if (trip.boardingCutoff) {
      return Date.parse(trip.boardingCutoff) - milliseconds(options.beforeCutoffMin?.(trip) ?? 0);
    }
    return Date.parse(trip.departure) - milliseconds(
      options.beforeDepartureMin?.(trip) ?? before[trip.mode] ?? 0);
  }

  function departAfter(trip: Trip) {
    return Date.parse(trip.arrival) + milliseconds(
      options.afterArrivalMin?.(trip) ?? after[trip.mode] ?? 0);
  }

  function warnings(trips: Trip[], name: (id: string) => string): TransferWarning[] {
    const results: TransferWarning[] = [];
    for (const [i, trip] of trips.entries()) {
      const scheduled = trip.boardingCutoff || ['rail', 'bus', 'flight', 'metro'].includes(trip.mode);
      const margin = i > 0 && scheduled ? arriveBy(trip) - departAfter(trips[i - 1]) : undefined;
      results.push(...transferWarnings(name(trip.originId), margin, tight, trip.lastService));
    }
    return results;
  }
  return { arriveBy, departAfter, warnings };
}

export type Timing = ReturnType<typeof createTiming>;
