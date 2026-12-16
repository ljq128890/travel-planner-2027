import assert from 'node:assert/strict';
import { exampleQuery, parsePlanRequest } from '@trip/contracts';
import { createDemoProvider } from './provider.js';

const query = parsePlanRequest(exampleQuery);
const provider = createDemoProvider();
const [origin] = await provider.searchPlaces({ keyword: query.origin.name });
const [destination] = await provider.searchPlaces({ keyword: query.destination.name });
assert.deepEqual(origin, query.origin);
assert.deepEqual(destination, query.destination);
const [from] = await provider.findHubs(origin);
const [to] = await provider.findHubs(destination);
const [flight] = await provider.getSchedules({
  originId: from.placeId,
  destinationId: to.placeId,
  departureFrom: query.departure,
  departureTo: '2027-05-02T00:00:00+08:00',
});
assert.ok(flight, '未找到示例航班');
const results = await provider.getConnections([
  {
    queryId: 'out', originId: origin.placeId, destinationId: from.placeId,
    arriveBy: new Date(Date.parse(flight.departure) - 60 * 60000).toISOString(),
  },
  {
    queryId: 'in', originId: to.placeId, destinationId: destination.placeId,
    departAfter: new Date(Date.parse(flight.arrival) + 30 * 60000).toISOString(),
  },
]);
const out = results.find((r) => r.queryId === 'out')?.routes[0];
const back = results.find((r) => r.queryId === 'in')?.routes[0];
assert.ok(out && back, '缺少机场接驳');
const segments = [...out.segments, flight, ...back.segments];
const travelers = query.bagsByTraveler.map((checkedBags) => ({ checkedBags }));
const quote = provider.quoteRoute({ segments }, travelers);
assert.deepEqual(quote, {
  ticketCostFen: 90000,
  baggageCostFen: 10000,
  connectionCostFen: 24000,
  totalCostFen: 124000,
  perPersonCostFen: 41333,
  complete: true,
});
console.log('模拟班次与整单报价校验通过（单位为分）', quote);
