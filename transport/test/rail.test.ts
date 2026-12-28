import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Value } from '@sinclair/typebox/value';
import { TripSchema } from '@trip/contracts';
import { createRailProvider, tripmatchSeats } from '../src/provider.js';
import { at, corridor, now } from './corridor.js';

const provider = createRailProvider(corridor, { travelers: 3, now });
const asOf = new Date(now()).toISOString();
const request = { placeId: 'sz', departureFrom: at('06:06'), departureTo: null,
  signal: new AbortController().signal, asOf };
const pair = { originId: 'sz', destinationId: 'gz', departureFrom: at('06:06'), departureTo: at('06:30') };

test('到达索引跨日、等价时区、右端排除、方向独立', () => {
  const q = { placeId: 'sh', direction: 'incoming' as const, from: at('00:00', '02'),
    to: '2027-05-02T03:02:00Z', asOf };
  assert.equal(provider.listLinks(q).services.length, 0);
  const next = { ...q, from: q.to, to: at('11:03', '02') };
  assert.equal(provider.listLinks(next).services[0].departure, at('20:04'));
  assert.deepEqual(provider.listLinks({ ...next, direction: 'outgoing' }), { status: 'partial', services: [] });
  assert.throws(() => provider.listLinks({ ...next, from: '2027-02-30T00:00:00Z' }));
});

test('按站读取保留票种库存，支持无上界、过期、取消与结果隔离', async () => {
  const snapshot = await provider.readOutgoing(request);
  assert.deepEqual(snapshot.services.map(s => s.availableSeats), [3, 2]);
  snapshot.services[0].fareFen = 0;
  assert.equal((await provider.readOutgoing({ ...request, departureTo: at('06:30') })).services[0].fareFen, 7450);
  assert.equal((await provider.readOutgoing({ ...request, asOf: at('00:00', '03') })).services.length, 0);
  await assert.rejects(provider.readOutgoing({ ...request, signal: AbortSignal.abort() }), { name: 'AbortError' });
});

test('v1 只返回满足本次人数的区间，保留合法 Trip 结构', async () => {
  const [first] = await provider.getSchedules(pair);
  assert.ok(Value.Check(TripSchema, first));
  assert.equal(first.boardingCutoff, corridor.offers[0].boardingCutoff);
  assert.equal(provider.timing.beforeCutoffMin(first), 10);
  assert.equal(provider.timing.afterArrivalMin(first), 10);
  const direct = { ...pair, destinationId: 'cs', departureTo: at('07:00') };
  assert.equal((await provider.getSchedules(direct)).length, 0);
  assert.equal((await createRailProvider(corridor, { travelers: 2, now }).getSchedules(direct)).length, 1);
  assert.equal((await provider.getConnections([{ ...pair, queryId: 'q', arriveBy: at('06:37') }]))[0].status, 'partial');
});

test('区间库存未知不当作可售，零库存与未知分开', async () => {
  assert.deepEqual([99, '99', null, -1, 0, 5].map(tripmatchSeats), [null, null, null, null, 0, 5]);
  const data = structuredClone(corridor);
  data.offers[0].availableSeats = tripmatchSeats(99);
  const p = createRailProvider(data, { travelers: 1, now });
  assert.equal((await p.readOutgoing(request)).services[0].availableSeats, null);
  assert.deepEqual(await p.getSchedules(pair), []);
});

test('拒绝重复票种、未知站点与异常时序', () => {
  const row = corridor.offers[0];
  for (const bad of [row, { ...row, destinationId: '?' }, { ...row, arrival: row.departure }]) {
    assert.throws(() => createRailProvider({ ...corridor, offers: [row, bad] }, { travelers: 3 }));
  }
});

test('三人按区间计费，缺失票价不能按免费处理', () => {
  const [a, , b] = corridor.offers;
  const group = Array.from({ length: 3 }, () => ({ checkedBags: 0 }));
  const quote = provider.quoteRoute({ segments: [a, b] }, group);
  assert.equal(quote.totalCostFen, 112950);
  assert.equal(quote.perPersonCostFen, 37650);
  assert.equal(provider.quoteRoute({ segments: [a, { ...b, fareFen: null }] }, group).totalCostFen, null);
});
