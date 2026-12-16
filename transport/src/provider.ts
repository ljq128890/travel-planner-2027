import type {
  ConnectionQuery, ConnectionResult, Hub, Place, RouteCandidate, RouteQuote,
  TransportProvider, Traveler, Trip,
} from '@trip/contracts';

// 固定模拟班次。票价是单人或单车价格，独立于前端样例的整单结果。
const origin: Place = { placeId: 'school', name: '学校' };
const destination: Place = { placeId: 'destination', name: '目的地' };
const near: Hub = { placeId: 'near-airport', name: '邻市机场', kind: 'airport' };
const arrival: Hub = { placeId: 'arrival-airport', name: '到达机场', kind: 'airport' };
const places: Place[] = [origin, near, arrival, destination];
const demo = { source: 'demo', validUntil: '2027-06-01T00:00:00+08:00' };
const bus: Trip = {
  ...demo, id: 'demo-bus', mode: 'bus', originId: origin.placeId, destinationId: near.placeId,
  departure: '2027-05-01T08:00:00+08:00', arrival: '2027-05-01T09:30:00+08:00',
  fareFen: 5000, fareUnit: 'person',
};
const flight: Trip = {
  ...demo, id: 'demo-flight', mode: 'flight', originId: near.placeId, destinationId: arrival.placeId,
  departure: '2027-05-01T10:30:00+08:00', arrival: '2027-05-01T12:30:00+08:00',
  fareFen: 30000, fareUnit: 'person', includedBags: 0, extraBagFen: 10000,
};
const taxi: Trip = {
  ...demo, id: 'demo-taxi', mode: 'taxi', originId: arrival.placeId, destinationId: destination.placeId,
  departure: '2027-05-01T13:00:00+08:00', arrival: '2027-05-01T13:30:00+08:00',
  fareFen: 9000, fareUnit: 'vehicle', capacity: 4,
};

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
  const extra = travelers.reduce((sum, t) => sum + Math.max(0, t.checkedBags - allowance), 0);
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

function connection(query: ConnectionQuery): ConnectionResult {
  const routes = [bus, taxi]
    .filter((trip) => trip.originId === query.originId && trip.destinationId === query.destinationId)
    .filter((trip) => query.arriveBy !== undefined
      ? Date.parse(trip.arrival) <= Date.parse(query.arriveBy)
      : Date.parse(trip.departure) >= Date.parse(query.departAfter))
    .map((trip) => ({ segments: [{ ...trip }] }));
  return { queryId: query.queryId, status: routes.length ? 'ok' : 'no_route', routes };
}

export function createDemoProvider(): TransportProvider {
  return {
    async searchPlaces({ keyword }) {
      return places.filter((p) => p.name.includes(keyword.trim()))
        .map(({ name, placeId }) => ({ name, placeId }));
    },
    async findHubs({ placeId }) {
      if (placeId === origin.placeId || placeId === near.placeId) return [{ ...near }];
      if (placeId === destination.placeId || placeId === arrival.placeId) return [{ ...arrival }];
      return [];
    },
    async getSchedules({ originId, destinationId, departureFrom, departureTo }) {
      return [bus, flight].filter((trip) =>
        trip.originId === originId && trip.destinationId === destinationId &&
        Date.parse(trip.departure) >= Date.parse(departureFrom) &&
        Date.parse(trip.departure) < Date.parse(departureTo)
      ).map((trip) => ({ ...trip }));
    },
    async getConnections(queries) {
      return queries.map(connection);
    },
    quoteRoute,
  };
}
