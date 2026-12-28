import assert from 'node:assert/strict';
import test from 'node:test';
import { exampleQuery, exampleResponse, parsePlanResponse, type PlanRequest } from '@trip/contracts';
import { buildPlanner, createRulePlanner, type PlannerSnapshot, type RulePlannerOptions } from '../src/api.js';
import type { Flexible, Scheduled } from '../src/services.js';

const time = (hm: string) => '2027-05-01T' + hm + '+08:00';
const now = () => Date.parse('2027-04-28T12:00:00Z');
const validUntil = '2027-04-29T12:00:00Z';
const start = exampleQuery.origin.placeId, end = exampleQuery.destination.placeId;
const single: PlanRequest = {
  ...exampleQuery, travelers: 1, bagsByTraveler: [0],
  constraints: { maxTotalCostFen: null, maxTransfers: null, latestArrival: null },
};

function ride(id: string, originId: string, destinationId: string, departure: string, arrival: string,
  fields: Partial<Scheduled> = {}): Scheduled {
  return {
    id, runId: id, productId: 'standard', source: 'test', mode: 'rail', originId, destinationId,
    departure: time(departure), arrival: time(arrival), boardingCutoff: time(departure),
    entrySec: 0, exitSec: 0, fareFen: 1000, fareUnit: 'person', feeKind: 'ticket', validUntil, ...fields,
  };
}

function link(id: string, originId: string, destinationId: string, durationSec: number,
  fields: Partial<Flexible> = {}): Flexible {
  return {
    id, originId, destinationId, durationSec, mode: 'walk', source: 'test', validUntil,
    openAt: time('08:00:00'), closeAt: time('23:59:59'),
    feeKind: 'connection', fareFen: 0, fareUnit: 'person', ...fields,
  };
}

async function plan(services: PlannerSnapshot['services'], query = single, options: RulePlannerOptions = {}) {
  const run = createRulePlanner({ status: 'ok', services }, { now, ...options });
  return parsePlanResponse(await run(query));
}

test('规则模式通过原有 HTTP 接口返回三人行程，逐人行李、整车费用、整单预算和截止时间一致', async t => {
  const expected = exampleResponse.routes[0];
  const [bus, flight, taxi] = expected.segments;
  const services = [
    ride('bus', start, bus.destinationId, '08:00:00', '09:30:00', {
      mode: bus.mode, source: bus.source, fareFen: 5000, feeKind: 'connection',
    }),
    ride('flight', flight.originId, flight.destinationId, '10:30:00', '12:30:00', {
      mode: flight.mode, source: flight.source, fareFen: 30000,
      includedBags: 0, extraBagFen: 10000, entrySec: 3600, exitSec: 1800,
    }),
    link('taxi', taxi.originId, end, 1800, {
      mode: taxi.mode, source: taxi.source, capacity: 4, fareUnit: 'vehicle', fareFen: 9000,
    }),
  ];
  const places = expected.segments.map(s => ({ name: s.to, placeId: s.destinationId }));
  const run = createRulePlanner({ status: 'ok', services, places }, { now });
  const api = await buildPlanner(run);
  t.after(() => api.close());
  const query = { ...exampleQuery,
    constraints: { maxTotalCostFen: 124000, maxTransfers: 2, latestArrival: '2027-05-01T05:30:00Z' } };
  const reply = await api.inject({ method: 'POST', url: '/api/v1/plans', payload: query });
  assert.equal(reply.statusCode, 200, reply.body);
  const result = parsePlanResponse(reply.json());
  assert.equal(result.status, 'ok');
  const [route] = result.routes;
  assert.deepEqual(route.quote, expected.quote);
  assert.equal(route.durationMin, 330);
  assert.equal(route.transfers, 2);
  const instants = (s: typeof bus) => ({ ...s, departure: Date.parse(s.departure), arrival: Date.parse(s.arrival) });
  assert.deepEqual(route.segments.map(instants), expected.segments.map(instants));
  assert.deepEqual(route.warnings.map(w => w.type), ['tight_transfer', 'taxi_availability']);
  assert.ok(route.warnings.some(w => w.type === 'tight_transfer' && w.marginMin === 0));
  for (const change of [{ maxTotalCostFen: 123999 }, { maxTransfers: 1 }, { latestArrival: time('13:29:59') }]) {
    assert.equal((await run({ ...query, constraints: { ...query.constraints, ...change } })).status, 'no_route');
  }
});

test('出站、跨站和进站手续只扣一次，零秒余量可行，错过一秒不可行', async () => {
  const train = ride('train', start, 'x', '08:00:00', '09:00:00', { exitSec: 600 });
  const flight = ride('plane', 'y', end, '10:20:00', '11:00:00', {
    mode: 'flight', boardingCutoff: time('09:40:00'), entrySec: 600, lastService: true,
  });
  const walk = link('transfer', 'x', 'y', 1200);
  const result = await plan([walk, flight, train]);
  assert.equal(result.status, 'ok');
  const [route] = result.routes;
  assert.equal(route.durationMin, 180);
  assert.equal(route.transfers, 1);
  assert.equal(Date.parse(route.segments[1].departure), Date.parse(time('09:10:00')));
  assert.ok(route.warnings.some(w => w.type === 'tight_transfer' && w.marginMin === 0));
  assert.ok(route.warnings.some(w => w.type === 'last_service'));
  assert.equal((await plan([train, flight])).status, 'no_route');
  assert.equal((await plan([{ ...train, arrival: time('09:00:01') }, walk, flight])).status, 'no_route');
  assert.equal((await plan([train, walk, { ...flight, entrySec: 601 }])).status, 'no_route');
});

test('同车票种按权益分别搜索，联票只能核销一次，不能把经停区间拼成低价直达票', async () => {
  const seat = ride('train', start, 'x', '08:00:00', '09:00:00', { fareFen: 3000 });
  const bundle = { ...seat, productId: 'combined', fareFen: 4000, grant: 'bus' };
  const bus = ride('bus', 'x', end, '09:00:00', '10:00:00', { mode: 'bus', fareFen: 2500 });
  const free = { ...bus, productId: 'included', fareFen: 0, redeem: 'bus' };
  const result = await plan([seat, bundle, free, bus]);
  assert.equal(result.routes[0].totalCostFen, 4000);
  assert.deepEqual(result.routes[0].segments.map(s => s.costFen), [4000, 0]);
  assert.equal((await plan([seat, free, bus])).routes[0].totalCostFen, 5500);
  const again = { ...free, id: 'next', runId: 'next', originId: 'y',
    departure: time('10:00:00'), boardingCutoff: time('10:00:00'), arrival: time('11:00:00') };
  assert.equal((await plan([bundle, { ...free, destinationId: 'y' }, again])).status, 'no_route');
  const through = { ...seat, destinationId: end, fareFen: 6500, arrival: time('10:00:00') };
  const split = { ...bus, runId: seat.runId, mode: seat.mode };
  const train = (await plan([seat, through, split])).routes[0];
  assert.equal(train.totalCostFen, 6500);
  assert.equal(train.transfers, 0);
  assert.equal(train.segments.length, 1);
});

test('第三城公交衔接普速列车和长途大巴，首段出发窗口不截断次日中转', async () => {
  const night = ride('hard-seat', start, 'x', '08:05:00', '23:50:00',
    { productId: 'hard-seat', exitSec: 600, fareFen: 3000 });
  const nextDay = (hm: string) => time(hm).replace('05-01', '05-02');
  const bus = ride('city', 'x', 'y', '00:00:00', '00:20:00', {
    mode: 'bus', feeKind: 'connection', fareFen: 200, departure: nextDay('00:00:00'),
    arrival: nextDay('00:20:00'), boardingCutoff: nextDay('00:00:00'),
  });
  const coach = ride('coach', 'y', end, '08:30:00', '10:00:00', {
    mode: 'bus', fareFen: 800, departure: nextDay('08:30:00'),
    arrival: nextDay('10:00:00'), boardingCutoff: nextDay('08:30:00'),
  });
  const express = ride('direct', start, end, '09:00:00', '15:00:00', { fareFen: 7000 });
  const services = [express, night, bus, coach];
  const [route] = (await plan(services, single, { searchHours: 1 })).routes;
  assert.equal(route.totalCostFen, 4000);
  assert.equal(route.transfers, 2);
  assert.equal(route.durationMin, 1555);
  assert.deepEqual(route.segments.map(s => s.mode), ['rail', 'bus', 'bus']);
  assert.equal((await plan([night, coach])).status, 'no_route');
  const tight = { ...single, constraints: { ...single.constraints, maxTransfers: 1 } };
  assert.equal((await plan(services, tight)).routes[0].totalCostFen, 7000);
});

test('灵活接驳连续分窗，按实际停检时刻反推出门时间，包含开窗和关窗边界', async () => {
  const walk = link('walk', start, 'x', 600, { closeAt: time('09:10:00') });
  const taxi = link('taxi', 'x', 'y', 1200, {
    mode: 'taxi', openAt: time('09:30:00'), closeAt: time('09:30:00'), fareFen: 500,
  });
  const rail = ride('rail', 'y', end, '10:10:00', '11:00:00', {
    boardingCutoff: time('10:00:00'), entrySec: 600,
  });
  const [route] = (await plan([walk, taxi, rail])).routes;
  assert.equal(Date.parse(route.departure), Date.parse(time('09:10:00')));
  assert.equal(Date.parse(route.segments[1].departure), Date.parse(time('09:30:00')));
  assert.equal(route.durationMin, 110);
  assert.equal((await plan([walk, taxi, { ...rail, entrySec: 601 }])).status, 'no_route');
  const [flex] = (await plan([{ ...walk, closeAt: time('11:00:00') }, { ...taxi, destinationId: end }])).routes;
  assert.equal(Date.parse(flex.departure), Date.parse(time('09:20:00')));
  assert.equal(flex.durationMin, 30);
  assert.equal(flex.transfers, 0);
});

test('按车向上取整，行李免费额度不跨乘客共用，人均在汇总后取整', async () => {
  const rail = ride('train', start, 'x', '08:00:00', '09:00:00', { includedBags: 1, extraBagFen: 101 });
  const taxi = link('car', 'x', end, 600, { mode: 'taxi', fareUnit: 'vehicle', capacity: 2, fareFen: 202 });
  const query = { ...exampleQuery, bagsByTraveler: [3, 0, 0] };
  const [route] = (await plan([rail, taxi], query)).routes;
  assert.deepEqual(route.quote, {
    ticketCostFen: 3000, connectionCostFen: 404, baggageCostFen: 202,
    totalCostFen: 3606, perPersonCostFen: 1202, complete: true,
  });
  assert.deepEqual(route.segments.map(s => s.costFen), [3202, 404]);
  assert.equal((await plan([{ ...rail, availableSeats: 2 }, taxi], query)).status, 'no_route');
  assert.equal((await plan([{ ...rail, availableSeats: null }, taxi], query)).status, 'partial');
  assert.equal((await plan([{ ...rail, extraBagFen: null }, taxi], query)).status, 'partial');
  assert.equal((await plan([{ ...rail, extraBagFen: null }, taxi], exampleQuery)).status, 'ok');
});

test('免费和待核价分开，未知金额不参与最低价或预算达标判断，纯时间偏好可选缺价快车', async () => {
  const free = ride('free', start, end, '08:00:00', '10:00:00', { fareFen: 0 });
  const fast = ride('fast', start, end, '08:00:00', '09:00:00', { fareFen: null });
  const budget = { ...single, constraints: { ...single.constraints, maxTotalCostFen: 0 } };
  const speed = { ...single, preferences: { cost: 0, duration: 1, transfers: 0 } };
  const limited = await plan([fast, free], budget);
  assert.equal(limited.status, 'partial');
  assert.deepEqual(limited.routes.map(r => r.totalCostFen), [0]);
  assert.deepEqual((await plan([fast, free])).routes.map(r => r.totalCostFen), [0, null]);
  assert.deepEqual((await plan([fast, free], speed)).routes.map(r => r.totalCostFen), [null, 0]);
  const unconfirmed = await plan([{ ...free, requiresQuote: true }], budget);
  assert.equal(unconfirmed.status, 'partial');
  assert.equal(unconfirmed.routes.length, 0);
  assert.match(unconfirmed.reason!, /预算/);
  for (const fields of [
    { fareFen: null }, { capacity: null, fareUnit: 'vehicle' as const }, { requiresQuote: true },
  ]) {
    const [route] = (await plan([{ ...free, ...fields }])).routes;
    assert.equal(route.totalCostFen, null);
    assert.equal(route.perPersonCostFen, null);
    assert.equal(route.quote?.complete, false);
  }
});

test('期限按查询采集时点判断，缺时长、记录冲突、覆盖不全均不能宣布无路线', async () => {
  const direct = ride('direct', start, end, '08:00:00', '09:00:00');
  const stale = await plan([direct], single, { now: () => Date.parse(validUntil) });
  assert.equal(stale.status, 'partial');
  assert.equal(stale.routes.length, 0);
  const conflict = { ...direct, fareFen: 20 };
  const soldOut = { ...direct, availableSeats: 0 }, available = { ...direct, availableSeats: 3 };
  for (const services of [[direct, conflict], [conflict, direct], [{ ...direct, entrySec: null }],
    [soldOut, available], [available, soldOut],
    [{ ...direct, boardingCutoff: null }], [link('path', start, end, 30, { durationSec: null })]]) {
    const result = await plan(services);
    assert.equal(result.status, 'partial');
    assert.deepEqual(result.routes, []);
  }
  const one = await plan([{ ...direct }, direct]);
  assert.equal(one.status, 'ok');
  assert.equal(one.routes.length, 1);
  assert.equal((await plan([direct], single, { maxExpansions: 0 })).status, 'partial');
  for (const status of ['partial', 'unavailable', 'no_route'] as const) {
    const run = createRulePlanner({ status, services: [] }, { now });
    assert.equal((await run(single)).status, status);
  }
  const empty = createRulePlanner({ status: 'no_route', services: [direct] }, { now });
  assert.deepEqual((await empty(single)).routes, []);
});

test('只在当前前缀确实没有其他可行接驳时提示叫车，保留未入选的公交作为反例', async () => {
  const rail = ride('train', start, 'x', '08:00:00', '09:00:00', { exitSec: 600 });
  const taxi = link('cab', 'x', end, 600, { mode: 'taxi', fareFen: 500 });
  const bus = ride('bus', 'x', end, '09:10:00', '10:00:00', { mode: 'bus', fareFen: 600 });
  const hasTaxiWarning = (result: Awaited<ReturnType<typeof plan>>) =>
    result.routes[0].warnings.some(w => w.type === 'taxi_availability');
  const services = [rail, taxi, bus];
  const result = await plan(services);
  assert.equal(result.routes.length, 1);
  assert.equal(hasTaxiWarning(result), false);
  const limited = await plan(services, { ...single, constraints: { ...single.constraints, maxTotalCostFen: 1500 } });
  assert.equal(hasTaxiWarning(limited), true);
  assert.equal(hasTaxiWarning(await plan([rail, taxi, { ...bus, boardingCutoff: time('09:09:59') }])), true);
  const partial = createRulePlanner({ status: 'partial', services: [rail, taxi] }, { now });
  assert.equal(hasTaxiWarning(await partial(single)), false);
});

test('先按最晚就绪时刻处理班次，不能用后来到站的低价路线淘汰已赶上的早班', async () => {
  const first = ride('early', start, 'x', '08:00:00', '08:30:00', { fareFen: 500 });
  const second = ride('late', start, 'x', '08:15:00', '08:40:00', { fareFen: 300 });
  const flight = ride('plane', 'x', end, '09:30:00', '10:00:00', {
    mode: 'flight', boardingCutoff: time('08:50:00'), entrySec: 1200,
  });
  const coach = ride('coach', 'x', end, '08:45:00', '12:00:00', { mode: 'bus' });
  const services = [second, first, coach, flight];
  const result = await plan(services);
  assert.deepEqual(result, await plan(services.toReversed()));
  assert.deepEqual(result.routes.map(r => r.totalCostFen).sort(), [1300, 1500]);
  const quickest = await plan(services, { ...single, preferences: { duration: 1, transfers: 0, cost: 0 } });
  assert.equal(quickest.routes[0].segments[1].mode, 'flight');
  assert.equal(quickest.routes[0].durationMin, 120);
});

test('后续可能触发整单重计时，不能用单买价提前断言全程超预算', async () => {
  const first = ride('first', start, 'x', '08:00:00', '09:00:00', { fareFen: 6000 });
  const walk = link('walk', 'x', 'y', 600);
  const last = ride('last', 'y', end, '09:10:00', '10:00:00', { requiresQuote: true });
  const budget = { ...single, constraints: { ...single.constraints, maxTotalCostFen: 5000 } };
  const pending = await plan([first, walk, last], budget);
  assert.equal(pending.status, 'partial');
  assert.equal(pending.routes.length, 0);
  assert.match(pending.reason!, /无法确认是否符合预算/);
  assert.equal((await plan([first, walk, { ...last, requiresQuote: false }], budget)).status, 'no_route');
});

test('同一快照连续查询时，人数、偏好与硬预算独立决定首选，不复用上次的整单金额', async () => {
  const coach = ride('coach', start, end, '08:00:00', '10:00:00', { mode: 'bus', fareFen: 5000 });
  const taxi = link('car', start, end, 5400, { mode: 'taxi', fareUnit: 'vehicle', capacity: 4, fareFen: 12000 });
  const run = createRulePlanner({ status: 'ok', services: [coach, taxi] }, { now });
  const cheap = { ...single, preferences: { cost: 1, duration: 0, transfers: 0 } };
  const fast = { ...single, preferences: { cost: 0, duration: 1, transfers: 0 } };
  const results = await Promise.all([
    run(cheap), run({ ...cheap, travelers: 3, bagsByTraveler: [0, 0, 0] }), run(fast),
    run({ ...fast, constraints: { ...single.constraints, maxTotalCostFen: 5000 } }),
  ]);
  assert.deepEqual(results.map(r => r.routes[0].totalCostFen), [5000, 12000, 12000, 5000]);
  assert.deepEqual(results.map(r => r.routes[0].segments[0].mode), ['bus', 'taxi', 'taxi', 'bus']);
  assert.equal(results[1].routes[0].routeId, results[2].routes[0].routeId);
  assert.equal(results[1].routes[0].perPersonCostFen, 4000);
});

test('逐站搜索在汇合处只读一次，不限制次日中转，不把画像和用户预算传入站点读取', async () => {
  const train = ride('through', 'x', end, '08:00:00', '10:00:00', { fareFen: 500 });
  const tomorrow = (t: string) => t.replace('05-01', '05-02');
  const services = [
    ride('direct-x', start, 'x', '08:10:00', '11:00:00', { fareFen: 2000 }),
    link('walk', start, 'y', 120), ride('link', 'y', 'x', '08:30:00', '10:00:00', { fareFen: 500 }),
    link('return', 'x', 'y', 150), { ...train, boardingCutoff: tomorrow(train.boardingCutoff!),
      departure: tomorrow(train.departure), arrival: tomorrow(train.arrival) },
  ];
  const seen: string[] = [];
  const run = createRulePlanner(async request => {
    const { placeId, asOf, departureTo } = request;
    seen.push(placeId);
    assert.deepEqual(Object.keys(request).sort(), ['asOf', 'departureFrom', 'departureTo', 'placeId', 'signal']);
    assert.equal(Date.parse(asOf), now());
    assert.equal(departureTo, placeId === start ? new Date(time('09:00:00')).toISOString() : null);
    return { status: 'ok', services: services.filter(s => s.originId === placeId) };
  }, { now, searchHours: 1 });
  const result = parsePlanResponse(await run({ ...single, preferences: { cost: 1, duration: 0, transfers: 0 } }));
  assert.equal(result.status, 'ok', result.reason);
  assert.equal(result.routes[0].totalCostFen, 1000);
  assert.deepEqual(result.routes[0].segments.map(s => s.destinationId), ['y', 'x', end]);
  assert.deepEqual(seen, [start, 'x', 'y']);
});

test('局部超时、缺项、截断和接口异常均不否定其他方向，重新查询不复用上次的站点', async () => {
  const direct = ride('direct', start, end, '08:10:00', '09:50:00');
  const first = link('first', start, 'x', 600);
  let active = true, cancelled = false;
  const run = createRulePlanner(async ({ placeId, signal }) => {
    if (!active) return { status: 'no_route', services: [] };
    if (placeId === start) return { status: 'ok', services: [direct, first] };
    return new Promise(() => signal.addEventListener('abort', () => { cancelled = true; }));
  }, { now, timeoutMs: 60 });
  const result = await run(single);
  assert.equal(result.status, 'partial');
  assert.equal(result.routes[0].totalCostFen, 1000);
  assert.equal(cancelled, true);
  active = false;
  assert.equal((await run(single)).status, 'no_route');
  for (const options of [{ maxStops: 1 }, { maxServices: 1 }]) {
    const limited = createRulePlanner(async () => ({ status: 'ok', services: [direct, first] }), { now, ...options });
    const subset = await limited(single);
    assert.equal(subset.status, 'partial');
    assert.equal(subset.routes.length, 1);
  }
  const failed = createRulePlanner(async () => { throw new Error('PRIVATE'); }, { now });
  const unavailable = await failed(single);
  assert.equal(unavailable.status, 'unavailable');
  assert.doesNotMatch(unavailable.reason!, /PRIVATE/);
});

test('特殊整单价保留原本更贵的来路，只替换覆盖费用，核价后再核查总预算', async () => {
  const seat = ride('first', start, 'x', '08:00:00', '09:00:00', {
    fareFen: 3000, includedBags: 0, extraBagFen: 100,
  });
  const pass = { ...seat, productId: 'pass', fareFen: 6000 };
  const second = ride('second', 'x', 'y', '09:10:00', '10:00:00', { requiresQuote: true });
  const bus = link('bus', 'y', end, 300, { mode: 'bus', fareFen: 200 });
  const prices = new Set<string>();
  const run = createRulePlanner({ status: 'ok', services: [seat, pass, second, bus] }, {
    now, lookupQuote(tickets, bags) {
      assert.deepEqual(bags, [1]);
      assert.deepEqual(tickets.map(t => t.id), ['first', 'second', 'bus']);
      prices.add(tickets[0].productId!);
      return [{
        source: 'supplier', start: 0, end: 2, component: 'ticketCostFen',
        amountFen: tickets[0].productId === 'pass' ? 4000 : 5500, validUntil,
      }];
    },
  });
  const query = { ...single, bagsByTraveler: [1], constraints: { ...single.constraints, maxTotalCostFen: 4300 } };
  const result = parsePlanResponse(await run(query));
  assert.equal(result.status, 'ok');
  assert.deepEqual(prices, new Set(['standard', 'pass']));
  const [route] = result.routes;
  assert.deepEqual(route.quote, {
    complete: true, ticketCostFen: 4000, baggageCostFen: 100, connectionCostFen: 200,
    totalCostFen: 4300, perPersonCostFen: 4300,
  });
  assert.deepEqual(route.segments.map(s => s.costFen), [null, null, 200]);
  assert.equal((await run({ ...query, constraints: { ...query.constraints, maxTotalCostFen: 4299 } })).status, 'no_route');
});

test('报价按费用项目查重，失效、缺失、重叠、越界和异常的报价均不冒充确定金额', async () => {
  const late = ride('flex', start, end, '08:30:00', '09:00:00', {
    requiresQuote: true, fareFen: 5, includedBags: 0, extraBagFen: null,
  });
  const base = { source: 'supplier', start: 0, end: 1, validUntil };
  const ticket = { ...base, component: 'ticketCostFen' as const, amountFen: 2300 };
  const bag = { ...base, component: 'baggageCostFen' as const, amountFen: 350 };
  const source: PlannerSnapshot = { status: 'ok', services: [late] };
  const query = { ...single, bagsByTraveler: [2] };
  const run = createRulePlanner(source, { now, lookupQuote: () => [ticket, bag] });
  assert.equal((await run(query)).routes[0].segments[0].costFen, 2650);
  for (const parts of [null, [], [bag], [ticket], [ticket, ticket, bag],
    [{ ...ticket, validUntil: new Date(now()).toISOString() }, bag], [{ ...ticket, end: 2 }, bag],
    [{ ...ticket, amountFen: -1 }, bag], [{ ...ticket, amountFen: null }, bag]]) {
    const incomplete = createRulePlanner(source, { now, lookupQuote: () => parts });
    const response = parsePlanResponse(await incomplete(query));
    assert.equal(response.status, 'partial');
    assert.equal(response.routes[0].totalCostFen, null);
    const capped = await incomplete({ ...query, constraints: { ...query.constraints, maxTotalCostFen: 5000 } });
    assert.equal(capped.status, 'partial');
    assert.equal(capped.routes.length, 0);
  }
  const broken = createRulePlanner(source, { now, lookupQuote() { throw new Error('PRIVATE'); } });
  assert.equal((await broken(query)).status, 'partial');
  let calls = 0;
  const plain = createRulePlanner({ status: 'ok', services: [{ ...late, requiresQuote: false }] },
    { now, lookupQuote() { calls++; return null; } });
  assert.equal((await plain(single)).routes[0].totalCostFen, 5);
  assert.equal(calls, 0);
});

test('过密的候选触及计算上限后保留已核实结果，也不会把未完整搜索的路线说成仅能打车', async () => {
  const initial = ride('early', start, end, '08:00:00', '08:05:00', { mode: 'taxi' });
  const services = [initial];
  for (let i = 0; i < 100; i++) {
    const depart = new Date(Date.parse(time('08:10:00')) + i * 1000).toISOString();
    services.push(ride(String(i), start, 'x', '08:10:00', '08:30:00', {
      departure: depart, boardingCutoff: depart, fareFen: i,
    }));
  }
  services.push(ride('transfer', 'x', end, '08:45:00', '09:00:00'));
  const result = await plan(services, single, { maxExpansions: 120 });
  assert.equal(result.status, 'partial');
  assert.match(result.reason!, /组合过多/);
  assert.equal(result.routes[0].durationMin, 5);
  assert.deepEqual(result.routes[0].warnings, []);
  const complete = await plan(services);
  assert.equal(complete.status, 'ok');
  assert.deepEqual(complete.routes[0].warnings, []);
});
