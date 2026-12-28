import type { RouteCandidate, RouteQuote, Traveler, Trip } from '@trip/contracts';

type Price = number | null;

function checkedFen(price: number): number {
  if (!Number.isSafeInteger(price) || price < 0) throw new RangeError('金额应为非负安全整数分');
  return price;
}

function add(a: Price, b: Price): Price {
  return a === null || b === null ? null : checkedFen(a + b);
}

function fare(trip: Trip, count: number): Price {
  if (trip.fareFen === null || trip.fareFen === 0) return trip.fareFen;
  const price = checkedFen(trip.fareFen);
  if (trip.fareUnit === 'person') return checkedFen(price * count);
  if (!trip.capacity || trip.capacity < 1 || !Number.isSafeInteger(trip.capacity)) return null;
  return checkedFen(price * Math.ceil(count / trip.capacity));
}

function baggage(trip: Trip, travelers: Traveler[]): Price {
  const allowance = trip.includedBags;
  if (allowance === undefined) {
    // 没有托运行李时可以确定费用为零。有行李但缺少航班额度时不能猜测。
    return trip.mode === 'flight' && travelers.some((t) => t.checkedBags > 0) ? null : 0;
  }
  if (!Number.isSafeInteger(allowance) || allowance < 0) throw new RangeError('行李额度无效');
  const extra = travelers.reduce((sum, t) => sum + Math.max(0, t.checkedBags - allowance), 0);
  if (!Number.isSafeInteger(extra)) throw new RangeError('行李数量溢出');
  if (extra === 0) return 0;
  return trip.extraBagFen == null ? null : checkedFen(extra * checkedFen(trip.extraBagFen));
}

export function quoteRoute(route: RouteCandidate, travelers: Traveler[]): RouteQuote {
  if (!route.segments.length || !travelers.length) throw new RangeError('路线和旅客不能为空');
  if (travelers.some((t) => !Number.isSafeInteger(t.checkedBags) || t.checkedBags < 0)) {
    throw new RangeError('每人托运行李件数应为非负整数');
  }
  let ticketCostFen: Price = 0;
  let connectionCostFen: Price = 0;
  let baggageCostFen: Price = 0;
  for (const trip of route.segments) {
    const amount = fare(trip, travelers.length);
    // 模拟数据中机场大巴和出租车属于接驳。
    if (trip.mode === 'flight' || trip.mode === 'rail') ticketCostFen = add(ticketCostFen, amount);
    else connectionCostFen = add(connectionCostFen, amount);
    baggageCostFen = add(baggageCostFen, baggage(trip, travelers));
  }
  const totalCostFen = add(add(ticketCostFen, connectionCostFen), baggageCostFen);
  return {
    ticketCostFen, connectionCostFen, baggageCostFen, totalCostFen,
    perPersonCostFen: totalCostFen === null ? null : Math.round(totalCostFen / travelers.length),
    complete: totalCostFen !== null,
  };
}
