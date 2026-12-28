import { quoteRoute } from './quote.js';
export { quoteRoute } from './quote.js';
export * from './rail.js';
import type {
  ConnectionQuery, ConnectionResult, Hub, Place,
  TransportProvider, Trip,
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
export * from './gateway.js';
export * from './sources.js';
export * from './ugc.js';
