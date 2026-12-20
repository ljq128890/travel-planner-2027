import assert from 'node:assert/strict';
import test from 'node:test';
import {
  exampleQuery, parsePlanResponse, type Hub, type PlanRequest, type TransportProvider, type Trip,
} from '@trip/contracts';
import { createPlanner as withProvider, type PlannerOptions } from '../src/api.js';

const evening = (time: string) => `2027-05-01T${time}+08:00`;
const morning = (time: string) => `2027-05-02T${time}+08:00`;
const query: PlanRequest = { ...exampleQuery, departure: evening('21:30:00') };
const { placeId: start } = query.origin;
const { placeId: end } = query.destination;
function createPlanner(source: TransportProvider, options: PlannerOptions = {}) {
  return withProvider(source, { coverage: 'complete', now: () => Date.parse(query.departure), ...options });
}

function trip(mode: Trip['mode'], originId: string, destinationId: string, departure: string, arrival: string): Trip {
  return {
    id: [originId, destinationId, departure, arrival].join('/'), mode, originId, destinationId,
    departure, arrival, source: 'test', validUntil: '2027-06-01T00:00:00Z', fareFen: 100, fareUnit: 'person',
  };
}

function provider(from: Hub[], to: Hub[], schedules: Trip[], connections: Trip[]): TransportProvider {
  return {
    async searchPlaces({ keyword }) {
      return [{ placeId: 'wrong', name: keyword }, query.origin, query.destination].filter(p => p.name === keyword);
    },
    async findHubs({ placeId }) {
      return placeId === start ? from : placeId === end ? to : [];
    },
    async getSchedules(q) {
      return schedules.filter(t => t.originId === q.originId && t.destinationId === q.destinationId
        && Date.parse(t.departure) >= Date.parse(q.departureFrom) && Date.parse(t.departure) < Date.parse(q.departureTo));
    },
    async getConnections(queries) {
      return queries.toReversed().map(q => {
        const routes = connections.filter(t => t.originId === q.originId && t.destinationId === q.destinationId)
          .filter(t => q.arriveBy !== undefined
            ? Date.parse(t.arrival) <= Date.parse(q.arriveBy)
            : Date.parse(t.departure) >= Date.parse(q.departAfter))
          .map(t => ({ segments: [t] }));
        return { queryId: q.queryId, status: routes.length ? 'ok' : 'no_route', routes };
      });
    },
    quoteRoute({ segments }, travelers) {
      const perPersonCostFen = segments.length * 100;
      const totalCostFen = perPersonCostFen * travelers.length;
      return { totalCostFen, perPersonCostFen, ticketCostFen: totalCostFen,
        connectionCostFen: 0, baggageCostFen: 0, complete: true };
    },
  };
}

test('同名地点按 ID 匹配，查到两端第二座机场，倒序接驳按 queryId 拼接，跨日只计一次等待', async () => {
  const airport = (placeId: string): Hub => ({ placeId, name: '机场', kind: 'airport' });
  const plan = createPlanner(provider(
    [airport('a1'), airport('a2')], [airport('b1'), airport('b2')],
    [{ ...trip('flight', 'a2', 'b2', evening('23:10:00'), '2027-05-01T17:00:00Z'),
      boardingCutoff: evening('22:50:00') }],
    [
      trip('bus', start, 'a2', evening('22:10:00'), evening('22:50:00')),
      trip('taxi', 'b2', end, morning('01:29:59'), morning('01:45:00')),
      trip('taxi', 'b2', end, morning('01:30:00'), morning('01:45:01')),
    ],
  ));
  const result = parsePlanResponse(await plan(query));
  assert.equal(result.status, 'ok');
  assert.equal(result.routes.length, 1);
  const [route] = result.routes;
  assert.deepEqual(route.segments.map(t => t.destinationId), ['a2', 'b2', end]);
  assert.equal(route.durationMin, 216);
  assert.equal(route.transfers, 2);
  assert.ok(route.warnings.some(w => w.type === 'tight_transfer' && w.marginMin === 0));
  assert.ok(route.warnings.some(w => w.type === 'taxi_availability'));
});

test('高铁出站预留十分钟，同站末班车与跨站航班均保留零余量，差一秒则排除', async () => {
  const plan = createPlanner(provider([
    { placeId: 'x', name: '火车站', kind: 'rail_station' },
    { placeId: 'y', name: '机场', kind: 'airport' },
  ], [], [
    trip('rail', start, 'x', evening('22:00:00'), evening('23:50:00')),
    { ...trip('bus', 'x', end, morning('00:05:00'), morning('03:00:00')), boardingCutoff: evening('23:59:59') },
    { ...trip('bus', 'x', end, morning('00:10:00'), morning('03:05:00')),
      boardingCutoff: morning('00:00:00'), lastService: true },
    trip('flight', 'y', end, morning('01:15:00'), morning('02:30:00')),
  ], [
    trip('metro', 'x', 'y', evening('23:59:59'), morning('00:14:59')),
    trip('metro', 'x', 'y', morning('00:00:00'), morning('00:15:00')),
    trip('metro', 'x', 'y', morning('00:00:01'), morning('00:15:01')),
  ]));
  const result = parsePlanResponse(await plan(query));
  assert.equal(result.status, 'ok');
  assert.equal(result.routes.length, 2);
  const bus = result.routes.find(r => r.segments.at(-1)?.mode === 'bus');
  const flight = result.routes.find(r => r.segments.at(-1)?.mode === 'flight');
  assert.ok(bus && flight);
  assert.equal(bus.arrival, morning('03:05:00'));
  assert.ok(bus.warnings.some(w => w.type === 'last_service'));
  assert.deepEqual(flight.segments.map(t => t.mode), ['rail', 'metro', 'flight']);
  assert.equal(flight.segments[1].departure, morning('00:00:00'));
  assert.equal(flight.durationMin, 270);
  for (const route of [bus, flight]) {
    assert.ok(route.warnings.some(w => w.type === 'tight_transfer' && w.marginMin === 0));
  }
});

test('同一时刻到站，飞机出站后赶不上地铁，不能借用大巴的末班接驳消除叫车风险', async () => {
  const hub: Hub = { placeId: 'h', name: '枢纽', kind: 'airport' };
  const plan = createPlanner(provider([], [hub], [
    trip('flight', start, 'h', evening('23:00:00'), morning('01:00:00')),
    trip('bus', start, 'h', evening('22:00:00'), morning('01:00:00')),
  ], [
    { ...trip('metro', 'h', end, morning('01:00:00'), morning('02:00:00')), lastService: true },
    trip('taxi', 'h', end, morning('01:30:00'), morning('02:00:00')),
  ]));
  const { routes } = parsePlanResponse(await plan(query));
  assert.equal(routes.length, 3);
  const warned = routes.filter(r => r.warnings.some(w => w.type === 'taxi_availability'));
  assert.deepEqual(warned.map(r => r.segments[0].mode), ['flight']);
  const metro = routes.find(r => r.segments.at(-1)?.mode === 'metro')!;
  assert.ok(metro.warnings.some(w => w.type === 'last_service'));
  assert.ok(metro.warnings.some(w => w.type === 'tight_transfer' && w.marginMin === 0));
});

test('显式截止前仍可配置进站安检时间，零余量保留，过期或早一秒截止的班次排除', async () => {
  const base = trip('rail', 'x', end, evening('23:00:00'), morning('01:00:00'));
  const source = provider([{ placeId: 'x', name: '北站', kind: 'rail_station' }], [], [
    { ...base, boardingCutoff: evening('22:45:00') },
    { ...base, id: 'early', boardingCutoff: evening('22:44:59') },
    { ...base, id: 'expired', validUntil: evening('22:59:00') },
  ], [trip('bus', start, 'x', evening('22:00:00'), evening('22:35:00'))]);
  const plan = createPlanner(source, { now: () => Date.parse(evening('22:59:00')),
    timing: { beforeCutoffMin: t => t.originId === 'x' ? 10 : 0 } });
  const result = await plan(query);
  assert.equal(result.routes.length, 1);
  assert.ok(result.routes[0].warnings.some(w => w.type === 'tight_transfer' && w.marginMin === 0));
});

test('换乘索引跳过已停止检票的班次，大量过早的班次不耗尽搜索额度', async () => {
  const schedules: Trip[] = [trip('bus', 'x', end, evening('23:30:00'), morning('02:00:00'))];
  for (let i = 0; i < 225; i++) {
    schedules.push(
      { ...trip('bus', start, 'x', evening('21:45:00'), evening('23:20:00')), id: 'in-' + i },
      { ...trip('bus', 'x', end, evening('23:40:00'), morning('02:10:00')), id: 'out-' + i,
        boardingCutoff: evening('23:19:59') },
    );
  }
  const plan = createPlanner(provider([{ placeId: 'x', name: '客运站', kind: 'bus_station' }], [], schedules, []));
  const result = await plan(query);
  assert.equal(result.status, 'ok');
  assert.equal(result.routes.length, 225);
});

test('从车站直接出发可选准点直达班次，无须虚构两端接驳，已截止检票的车次除外', async () => {
  const rail = trip('rail', start, end, query.departure, evening('23:10:00'));
  const source = provider([], [], [
    rail, { ...rail, id: 'closed', boardingCutoff: evening('21:29:59') },
  ], []);
  const requests: string[] = [];
  source.getConnections = async batch => batch.map(q => {
    requests.push(q.originId + '-' + q.destinationId);
    return { queryId: q.queryId, status: 'no_route', routes: [] };
  });
  const plan = createPlanner(source);
  const result = await plan({ ...query, constraints: { ...query.constraints, maxTransfers: 0 } });
  assert.equal(result.status, 'ok');
  assert.equal(result.routes.length, 1);
  assert.equal(result.routes[0].transfers, 0);
  assert.equal(result.routes[0].durationMin, 100);
  assert.deepEqual(requests, [start + '-' + end]);
});

test('没有跨城班次时也能走完全程接驳，同一行程由两种查询返回时只报一次整单', async () => {
  const walk = trip('walk', start, 'x', evening('21:30:00'), evening('21:40:00'));
  const metro = trip('metro', 'x', end, evening('21:40:00'), evening('22:00:00'));
  const source = provider([], [], [], []);
  source.getConnections = async batch => batch.map(({ queryId }) => ({
    queryId, status: 'ok', routes: [{ segments: [walk, metro] }],
  }));
  const result = parsePlanResponse(await createPlanner(source)(query));
  assert.equal(result.status, 'ok');
  assert.equal(result.routes[0].transfers, 0);
  assert.equal(result.routes[0].durationMin, 30);
  const direct = trip('bus', start, end, evening('21:45:00'), evening('22:00:00'));
  const both = provider([], [], [direct], [direct]);
  let quotes = 0;
  const run = createPlanner({ ...both, quoteRoute(route, group) {
    quotes++;
    return both.quoteRoute(route, group);
  } });
  assert.equal((await run(query)).routes.length, 1);
  assert.equal(quotes, 1);
});

test('旧数据未说明覆盖程度、接驳漏项或编号重复时，不把空结果标为确定无车', async () => {
  const source = provider([], [], [], []);
  assert.equal((await withProvider(source)(query)).status, 'partial');
  assert.equal((await createPlanner(source)(query)).status, 'no_route');
  assert.equal((await createPlanner({ ...source, getConnections: async () => [] })(query)).status, 'partial');
  const duplicate = createPlanner({ ...source, async getConnections(batch) {
    const rows = await source.getConnections(batch);
    return [...rows, ...rows];
  } });
  assert.equal((await duplicate(query)).status, 'partial');
});

test('在报价有效期内可查未来出发的班次，过期不展示，冲突的同行报价不能任选其一', async () => {
  const direct = { ...trip('bus', start, end, evening('22:00:00'), evening('23:00:00')),
    validUntil: evening('21:45:00') };
  const source = provider([], [], [direct], []);
  assert.equal((await createPlanner(source)(query)).status, 'ok');
  const expired = await createPlanner(source, { now: () => Date.parse(direct.validUntil) })(query);
  assert.equal(expired.status, 'partial');
  assert.deepEqual(expired.routes, []);
  const conflict = provider([], [], [direct, { ...direct, fareFen: 999 }], []);
  const inconsistent = await createPlanner(conflict)(query);
  assert.equal(inconsistent.status, 'partial');
  assert.deepEqual(inconsistent.routes, []);
});

test('旧模式只认整单报价，分段无法分摊时清空明细，人数和行李原样传入', async () => {
  const legs = [trip('bus', start, 'x', evening('21:40:00'), evening('22:00:00')),
    trip('bus', 'x', end, evening('22:15:00'), evening('23:30:00'))];
  const source = provider([{ placeId: 'x', name: '枢纽', kind: 'bus_station' }], [], legs, []);
  const run = createPlanner({ ...source, quoteRoute(candidate, travelers) {
    assert.deepEqual(travelers.map(t => t.checkedBags), query.bagsByTraveler);
    if (candidate.segments.length === 1) return source.quoteRoute(candidate, travelers);
    return { totalCostFen: 550, perPersonCostFen: 183, ticketCostFen: 500,
      baggageCostFen: 50, connectionCostFen: 0, complete: true };
  } });
  const result = await run({ ...query, constraints: { ...query.constraints, maxTotalCostFen: 550 } });
  assert.equal(result.status, 'partial');
  assert.equal(result.routes[0].totalCostFen, 550);
  assert.deepEqual(result.routes[0].segments.map(s => s.costFen), [null, null]);
  assert.equal((await run({ ...query, constraints: { ...query.constraints, maxTotalCostFen: 549 } })).status, 'no_route');
});

test('旧模式拒绝不一致的总价和人均金额，报价不完整时无法判定预算', async () => {
  const bus = trip('bus', start, end, evening('21:40:00'), evening('22:00:00'));
  const source = provider([], [], [bus], []);
  for (const change of [{ totalCostFen: 0 }, { perPersonCostFen: 1 }]) {
    const run = createPlanner({ ...source, quoteRoute: (c, g) => ({ ...source.quoteRoute(c, g), ...change }) });
    assert.equal((await run(query)).status, 'unavailable');
  }
  const unknown = createPlanner({ ...source, quoteRoute: (c, g) => ({ ...source.quoteRoute(c, g), complete: false }) });
  assert.equal((await unknown(query)).status, 'partial');
  assert.equal((await unknown(query)).routes.length, 0);
  const open = await unknown({ ...query, constraints: { ...query.constraints, maxTotalCostFen: null } });
  assert.equal(open.routes[0].totalCostFen, null);
});

test('旧模式超时、查询次数和路径扩展次数分别受限，异常不泄露给用户', async () => {
  const source = provider([], [], [trip('bus', start, end, evening('21:40:00'), evening('22:00:00'))], []);
  const timedOut = createPlanner({ ...source, getSchedules: () => new Promise(() => {}) }, { timeoutMs: 30 });
  assert.equal((await timedOut(query)).status, 'unavailable');
  assert.equal((await createPlanner(source, { maxQueries: 4 })(query)).status, 'partial');
  assert.equal((await createPlanner(source, { maxExpansions: 1 })(query)).status, 'partial');
  const partial = createPlanner({ ...source, async getConnections() { throw new Error('PRIVATE'); } });
  const result = await partial(query);
  assert.equal(result.status, 'partial');
  assert.equal(result.routes.length, 1);
  assert.doesNotMatch(result.reason!, /PRIVATE/);
});
